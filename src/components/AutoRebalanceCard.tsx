"use client";
// Auto-rebalance: a revocable, Jupiter-only Privy session signer lets the server rebalance
// an enrolled basket from the user's embedded wallet. AutoRebalanceCard sits on a basket;
// AutoRebalanceOverview on the portfolio, with the kill switch.
import Link from "next/link";
import { ArrowUpRight, ChevronDown, Loader2, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useFolioAuth } from "./Wallet";
import { usePositions } from "@/lib/positions";
import { usd } from "@/lib/format";
import { REBALANCE_INTERVALS, type RebalanceInterval } from "@/lib/rebalance-types";
import { defaultDriftPct, defaultInterval, errText } from "@/lib/rebalance-plan";
import {
  REBALANCE_CHANGED,
  enrollAutoRebalance,
  fetchRebalanceStatus,
  notifyRebalanceChanged,
  runAutoRebalanceNow,
  unenrollAutoRebalance,
  type AutoEnrollment,
  type EnrollInput,
  type RebalanceRunResult,
  type RebalanceStatusResponse,
} from "@/lib/auto-rebalance-client";
import s from "./AutoRebalanceCard.module.css";

const SETUP_DOC = "docs/privy-setup.md";

/** What the server needs to rebalance a basket: the holdings it owns in the wallet. */
export type AutoPosition = Pick<EnrollInput, "amounts" | "meta" | "invested" | "month">;
type Kind = "fundamental" | "strategy";
type History = AutoEnrollment["history"][number];
type Swap = History["swaps"][number];

const optionsFor = (kind: Kind) =>
  kind === "fundamental"
    ? REBALANCE_INTERVALS.filter((i) => i.id === "daily" || i.id === "weekly" || i.id === "monthly")
    : REBALANCE_INTERVALS;
const intervalLabel = (id: RebalanceInterval) => REBALANCE_INTERVALS.find((i) => i.id === id)?.label ?? id;
const cadenceOf = (kind: Kind, interval?: RebalanceInterval, drift?: number) => {
  const iv = interval ?? defaultInterval(kind);
  const d = drift ?? defaultDriftPct(kind);
  if (kind === "fundamental" && iv === "monthly") return "Monthly on 1st";
  return `${intervalLabel(iv)} · ≥${d}% drift`;
};
function ago(iso?: string) {
  if (!iso) return "—";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (!isFinite(m)) return "—";
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
}
const STATUS_LABEL: Record<History["status"], string> = { ok: "Rebalanced", partial: "Partial", skipped: "No drift", error: "Failed" };

// ---------------------------------------------------------------- shared status store

type StatusState = { data: RebalanceStatusResponse | null; error: string | null; loading: boolean };
const EMPTY: StatusState = { data: null, error: null, loading: false };
const store = {
  key: "",
  state: EMPTY,
  getToken: null as null | (() => Promise<string | null>),
  pending: null as Promise<void> | null,
  again: false,
  listeners: new Set<() => void>(),
  bound: false,
};
const setStatus = (next: Partial<StatusState>) => {
  store.state = { ...store.state, ...next };
  store.listeners.forEach((l) => l());
};
const subscribe = (cb: () => void) => {
  store.listeners.add(cb);
  return () => store.listeners.delete(cb);
};
function refreshStatus(): Promise<void> {
  if (store.pending) {
    store.again = true; // a change landed mid-fetch: fetch once more after
    return store.pending;
  }
  const key = store.key;
  const getToken = store.getToken;
  if (!key || !getToken) return Promise.resolve();
  setStatus({ loading: true });
  store.pending = (async () => {
    try {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      const data = await fetchRebalanceStatus(token);
      if (store.key === key) setStatus({ data, error: null, loading: false });
    } catch (e) {
      if (store.key === key) setStatus({ error: errText(e), loading: false });
    } finally {
      store.pending = null;
      if (store.again) {
        store.again = false;
        void refreshStatus();
      }
    }
  })();
  return store.pending;
}

/**
 * Server-side auto-rebalance status for the signed-in embedded wallet, shared by every
 * view. Also folds swaps the server made back into this device's position book, once per rebalance.
 */
export function useRebalanceStatus() {
  const { privyConfigured, authenticated, embeddedWallet, getAccessToken } = useFolioAuth();
  const key = privyConfigured && authenticated && embeddedWallet ? embeddedWallet.address : "";
  const state = useSyncExternalStore(subscribe, () => store.state, () => EMPTY);

  useEffect(() => {
    store.getToken = getAccessToken;
    if (store.key !== key) {
      store.key = key;
      setStatus(EMPTY);
      if (key) void refreshStatus();
    }
    if (!store.bound) {
      store.bound = true;
      window.addEventListener(REBALANCE_CHANGED, () => void refreshStatus());
    }
  }, [key, getAccessToken]);

  const { update } = usePositions(key || null);
  const enrollments = key ? state.data?.enrollments : undefined;
  useEffect(() => {
    if (!key || !enrollments) return;
    for (const e of enrollments) {
      if (!e.lastRebalancedAt || e.walletAddress !== key) continue;
      const mark = `folio:v1:auto-adopted:${key}:${e.basketId}`;
      try {
        if (localStorage.getItem(mark) === e.lastRebalancedAt) continue;
        localStorage.setItem(mark, e.lastRebalancedAt);
      } catch {
        continue; // no storage: positions can't persist either
      }
      update(e.basketId, (p) => ({ month: e.lastMonth || p?.month || "", amounts: { ...e.amounts }, invested: e.invested, meta: { ...(p?.meta ?? {}), ...e.meta } }), key);
    }
  }, [key, enrollments, update]);

  const reload = useCallback(() => refreshStatus(), []);
  return { ...(key ? state : EMPTY), reload };
}

/** Best-effort push of a basket's latest holdings after a trade, so the rebalancer works from the truth. */
export async function syncAutoPosition(getToken: () => Promise<string | null>, basketId: string, position: AutoPosition | null) {
  try {
    const token = await getToken();
    if (!token) return;
    if (!position || !Object.values(position.amounts ?? {}).some((a) => BigInt(a) > 0n)) await unenrollAutoRebalance(token, basketId);
    else await enrollAutoRebalance(token, { basketId, enabled: true, ...position });
    notifyRebalanceChanged();
  } catch {
    // non-blocking: the next status check or trade retries
  }
}

// ---------------------------------------------------------------- pieces

function Head({ on, busy, toggle, disabled, label }: { on?: boolean; busy?: boolean; toggle?: () => void; disabled?: boolean; label?: string }) {
  return (
    <div className={s.head}>
      <b className={s.title}>Auto-rebalance</b>
      {toggle && (
        <button
          type="button"
          role="switch"
          aria-checked={!!on}
          aria-label={label ?? "Auto-rebalance"}
          className="switch"
          data-busy={!!busy}
          onClick={toggle}
          disabled={disabled || busy}
        >
          <i />
        </button>
      )}
    </div>
  );
}

function Setup() {
  const { privyConfigured } = useFolioAuth();
  return (
    <p className={s.copy}>
      {privyConfigured ? (
        <>
          Add <code>NEXT_PUBLIC_PRIVY_SIGNER_ID</code> to <code>.env.local</code> (see <code>{SETUP_DOC}</code>).
        </>
      ) : (
        <>
          Add Privy keys to <code>.env.local</code> to enable (see <code>{SETUP_DOC}</code>).
        </>
      )}
    </p>
  );
}

function SignIn() {
  const { authenticated, embeddedWallet, login, createEmbeddedWallet } = useFolioAuth();
  const needsWallet = authenticated && !embeddedWallet;
  return (
    <>
      <p className={s.copy}>Rebalance automatically via a revocable Jupiter-only signer.</p>
      <button type="button" className="btn sm wide" onClick={() => (needsWallet ? void createEmbeddedWallet() : login())}>
        {needsWallet ? "Set up account" : "Sign in to enable"}
      </button>
    </>
  );
}

function SwapList({ swaps }: { swaps: Swap[] }) {
  if (swaps.length === 0) return null;
  return (
    <ul className={s.swaps}>
      {swaps.map((w, i) => (
        <li key={`${w.label}-${i}`}>
          <span className={s.swapSt} data-ok={w.ok} aria-label={w.ok ? "landed" : "failed"} />
          {w.ok && w.signature ? (
            <a href={`https://solscan.io/tx/${w.signature}`} target="_blank" rel="noreferrer" className={s.tx}>
              {w.label} <ArrowUpRight size={11} aria-hidden />
            </a>
          ) : (
            <span className={s.swapLabel} title={w.error}>
              {w.label}
            </span>
          )}
          <span className={`num ${s.swapV}`}>{usd(w.usd)}</span>
        </li>
      ))}
    </ul>
  );
}

function runToast(results: RebalanceRunResult[]) {
  const swaps = results.flatMap((r) => r.swaps ?? []);
  const landed = swaps.filter((w) => w.ok);
  const failed = swaps.length - landed.length;
  const moved = landed.reduce((a, w) => a + w.usd, 0);
  if (swaps.length === 0) toast.success("On target", { description: results[0]?.summary });
  else if (failed === 0) toast.success(`Rebalanced ${usd(moved)}`, { description: `${landed.length} swap${landed.length === 1 ? "" : "s"} landed` });
  else toast.error(`${failed} of ${swaps.length} swaps failed`, { description: landed.length ? `${usd(moved)} landed.` : undefined });
}

function IntervalPicker({
  kind,
  value,
  onChange,
  disabled,
}: {
  kind: Kind;
  value: RebalanceInterval;
  onChange: (next: RebalanceInterval) => void;
  disabled?: boolean;
}) {
  const opts = optionsFor(kind);
  return (
    <div className={s.timing}>
      <span className={s.timingLbl}>Frequency</span>
      <div className={s.timingRow} role="radiogroup" aria-label="Rebalance frequency">
        {opts.map((opt) => (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={value === opt.id}
            className={s.timingBtn}
            data-on={value === opt.id}
            disabled={disabled}
            onClick={() => onChange(opt.id)}
          >
            {opt.shortLabel}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- basket card

export function AutoRebalanceCard({
  basketId,
  kind,
  position,
  preBuy,
}: {
  basketId: string;
  kind: Kind;
  position: AutoPosition | null;
  preBuy?: { enabled: boolean; onToggle: (next: boolean) => void; interval: RebalanceInterval; onInterval: (next: RebalanceInterval) => void };
}) {
  const auth = useFolioAuth();
  const { data, error, loading } = useRebalanceStatus();
  const [busy, setBusy] = useState<"toggle" | "interval" | "run" | "revoke" | null>(null);
  const [lastRun, setLastRun] = useState<RebalanceRunResult | null>(null);
  const [localInterval, setLocalInterval] = useState<RebalanceInterval>(defaultInterval(kind));
  const pickedInterval = preBuy?.interval ?? localInterval;
  const setPickedInterval = preBuy?.onInterval ?? setLocalInterval;

  if (!auth.signerConfigured || data?.configured === false || data?.signerConfigured === false) {
    return (
      <section className={`card ${s.card}`} aria-label="Auto-rebalance" data-muted>
        <Head />
        <Setup />
      </section>
    );
  }

  const owned = !!position && Object.values(position.amounts ?? {}).some((a) => BigInt(a) > 0n);

  // Before owning this basket, let the user arm/configure auto-rebalance so Invest starts it automatically.
  if (!owned && preBuy) {
    return (
      <section className={`card ${s.card}`} aria-label="Auto-rebalance">
        <Head
          on={preBuy.enabled}
          toggle={() => preBuy.onToggle(!preBuy.enabled)}
          label="Auto-rebalance when you invest"
        />
        {preBuy.enabled ? (
          <>
            <IntervalPicker kind={kind} value={preBuy.interval} onChange={preBuy.onInterval} />
            <p className={s.copy}>Starts automatically when you invest · {cadenceOf(kind, preBuy.interval)}.</p>
          </>
        ) : (
          <p className={s.copy}>Off. Rebalance manually whenever weights shift.</p>
        )}
      </section>
    );
  }

  if (auth.walletKind !== "privy") {
    return (
      <section className={`card ${s.card}`} aria-label="Auto-rebalance">
        <Head />
        <SignIn />
      </section>
    );
  }

  const enrollment = data?.enrollments.find((e) => e.basketId === basketId && e.enabled) ?? null;
  const on = !!enrollment;
  const activeInterval: RebalanceInterval = enrollment?.interval ?? pickedInterval;

  const withToken = async <T,>(fn: (token: string) => Promise<T>) => {
    const token = await auth.getAccessToken();
    if (!token) throw new Error("Your session expired. Sign in again.");
    return fn(token);
  };

  const toggle = async () => {
    setBusy("toggle");
    try {
      if (on) {
        await withToken((t) => unenrollAutoRebalance(t, basketId));
        toast.success("Auto-rebalance off");
      } else {
        if (!position || !(await auth.enableAutoSigner())) return;
        await withToken((t) =>
          enrollAutoRebalance(t, {
            basketId,
            enabled: true,
            interval: pickedInterval,
            driftThresholdPct: defaultDriftPct(kind),
            ...position,
          }),
        );
        toast.success("Auto-rebalance on", { description: cadenceOf(kind, pickedInterval) });
      }
      notifyRebalanceChanged();
    } catch (e) {
      toast.error(on ? "Couldn't disable" : "Couldn't enable", { description: errText(e) });
    } finally {
      setBusy(null);
    }
  };

  const changeInterval = async (next: RebalanceInterval) => {
    setPickedInterval(next);
    if (!on) return;
    setBusy("interval");
    try {
      await withToken((t) => enrollAutoRebalance(t, { basketId, interval: next }));
      toast.success(`Frequency set to ${intervalLabel(next)}`);
      notifyRebalanceChanged();
    } catch (e) {
      toast.error("Couldn't update frequency", { description: errText(e) });
    } finally {
      setBusy(null);
    }
  };

  const runNow = async () => {
    setBusy("run");
    try {
      const { results } = await withToken((t) => runAutoRebalanceNow(t, basketId));
      setLastRun(results.find((r) => r.basketId === basketId) ?? null);
      runToast(results);
      notifyRebalanceChanged();
    } catch (e) {
      toast.error("Rebalance check failed", { description: errText(e) });
    } finally {
      setBusy(null);
    }
  };

  const revoke = async () => {
    setBusy("revoke");
    await auth.revokeAutoSigner();
    setBusy(null);
  };

  const last = enrollment?.history[0];
  return (
    <section className={`card ${s.card}`} aria-label="Auto-rebalance">
      <Head on={on} busy={busy === "toggle"} toggle={toggle} disabled={!on && (!owned || !data)} label="Auto-rebalance this basket" />
      {on && enrollment ? (
        <>
          <div className={s.active}>
            <ShieldCheck size={13} strokeWidth={2.2} aria-hidden />
            Active · Jupiter-only
          </div>
          <IntervalPicker kind={kind} value={activeInterval} onChange={changeInterval} disabled={busy != null} />
          <dl className={s.facts}>
            <div><dt>Schedule</dt><dd>{cadenceOf(kind, activeInterval, enrollment.driftThresholdPct)}</dd></div>
            <div><dt>Checked</dt><dd>{ago(enrollment.lastCheckedAt)}</dd></div>
            <div><dt>Rebalanced</dt><dd>{ago(enrollment.lastRebalancedAt)}</dd></div>
          </dl>
          {lastRun ? (
            <div className={s.result}>
              <span className={s.summary}>{lastRun.summary}</span>
              <SwapList swaps={lastRun.swaps ?? []} />
            </div>
          ) : (
            last && <p className={s.summary}>{last.summary}</p>
          )}
          <div className={s.actions}>
            <button type="button" className="btn sm" onClick={runNow} disabled={busy != null}>
              {busy === "run" && <Loader2 size={14} className={s.spin} aria-hidden />}
              {busy === "run" ? "Checking…" : "Run now"}
            </button>
            <button type="button" className={s.revoke} onClick={revoke} disabled={busy != null}>
              {busy === "revoke" ? "Revoking…" : "Revoke"}
            </button>
          </div>
        </>
      ) : (
        <>
          {owned && <IntervalPicker kind={kind} value={pickedInterval} onChange={setPickedInterval} disabled={busy != null} />}
          <p className={s.copy}>
            {owned
              ? `Jupiter-only signer · ${cadenceOf(kind, pickedInterval)}.`
              : "Invest to start auto-rebalancing."}
            {error && !loading && <span className={s.err}> {error}</span>}
          </p>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- portfolio overview

type BasketRef = { id: string; name: string; kind: Kind };

export function AutoRebalanceOverview({ baskets }: { baskets: BasketRef[] }) {
  const auth = useFolioAuth();
  const { data, error, loading } = useRebalanceStatus();
  const [busy, setBusy] = useState<"run" | "revoke" | "interval" | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const ready = auth.signerConfigured && data?.configured !== false && data?.signerConfigured !== false;
  const enrollments = (data?.enrollments ?? []).filter((e) => e.enabled);
  const active = !!auth.embeddedWallet?.delegated || !!data?.wallet?.delegated;
  const byId = new Map(baskets.map((b) => [b.id, b]));

  const updateTiming = async (basketId: string, next: RebalanceInterval) => {
    setBusy("interval");
    try {
      const token = await auth.getAccessToken();
      if (!token) throw new Error("Your session expired. Sign in again.");
      await enrollAutoRebalance(token, { basketId, interval: next });
      toast.success(`Frequency set to ${intervalLabel(next)}`);
      notifyRebalanceChanged();
    } catch (e) {
      toast.error("Couldn't update frequency", { description: errText(e) });
    } finally {
      setBusy(null);
    }
  };

  const runAll = async () => {
    setBusy("run");
    try {
      const token = await auth.getAccessToken();
      if (!token) throw new Error("Your session expired. Sign in again.");
      runToast((await runAutoRebalanceNow(token)).results);
      notifyRebalanceChanged();
    } catch (e) {
      toast.error("Rebalance check failed", { description: errText(e) });
    } finally {
      setBusy(null);
    }
  };
  const revoke = async () => {
    setBusy("revoke");
    await auth.revokeAutoSigner();
    setBusy(null);
  };

  return (
    <section className={`card ${s.overview}`} aria-labelledby="auto-ov-h">
      <div className={s.ovHead}>
        <h2 id="auto-ov-h" className={s.ovTitle}>Auto-rebalance</h2>
        {ready && auth.walletKind === "privy" && (
          <span className="badge">
            <i className={s.badgeDot} data-on={active} aria-hidden />
            {active ? "Active" : "Inactive"}
          </span>
        )}
      </div>

      {!ready ? (
        <Setup />
      ) : auth.walletKind !== "privy" ? (
        <div className={s.narrow}>
          <SignIn />
        </div>
      ) : (
        <>
          {enrollments.length === 0 ? (
            <p className={s.copy}>
              {loading && !data ? "Loading…" : error ? error : "No baskets enrolled. Enable from any basket page."}
            </p>
          ) : (
            <ul className={s.list}>
              {enrollments.map((e) => {
                const b = byId.get(e.basketId);
                const last = e.history[0];
                const expanded = open === e.basketId;
                return (
                  <li key={e.basketId} className={s.row}>
                    <button type="button" className={s.rowMain} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : e.basketId)}>
                      <span className={s.rowName}>
                        <b>{b?.name ?? e.basketId}</b>
                        <small>{cadenceOf(b?.kind ?? "strategy", e.interval, e.driftThresholdPct)}</small>
                      </span>
                      {last ? (
                        <span className="badge">{STATUS_LABEL[last.status]}</span>
                      ) : (
                        <span className="badge">Waiting</span>
                      )}
                      <span className={`num ${s.rowWhen}`}>{ago(e.lastRebalancedAt ?? e.lastCheckedAt)}</span>
                      <ChevronDown size={15} className={s.chev} data-open={expanded} aria-hidden />
                    </button>
                    {expanded && (
                      <div className={s.log}>
                        <IntervalPicker
                          kind={b?.kind ?? "strategy"}
                          value={e.interval ?? defaultInterval(b?.kind ?? "strategy")}
                          onChange={(next) => void updateTiming(e.basketId, next)}
                          disabled={busy != null}
                        />
                        {e.history.length === 0 ? (
                          <p className={s.copy}>No runs yet.</p>
                        ) : (
                          e.history.slice(0, 5).map((h) => (
                            <div key={h.at} className={s.logItem}>
                              <div className={s.logHead}>
                                <span className="num">{new Date(h.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                                <span className="dim">{h.trigger === "cron" ? "Scheduled" : "Manual"}</span>
                                <span className="badge">{STATUS_LABEL[h.status]}</span>
                              </div>
                              <p className={s.summary}>{h.summary}</p>
                              <SwapList swaps={h.swaps} />
                            </div>
                          ))
                        )}
                        <Link href={`/b/${e.basketId}`} className={s.tx}>
                          Open basket <ArrowUpRight size={11} aria-hidden />
                        </Link>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <div className={s.actions}>
            {enrollments.length > 0 && (
              <button type="button" className="btn sm" onClick={runAll} disabled={busy != null}>
                {busy === "run" && <Loader2 size={14} className={s.spin} aria-hidden />}
                {busy === "run" ? "Checking…" : "Run all"}
              </button>
            )}
            {(active || enrollments.length > 0) && (
              <button type="button" className={`btn sm ${s.kill}`} onClick={revoke} disabled={busy != null}>
                {busy === "revoke" ? "Revoking…" : "Revoke signer"}
              </button>
            )}
          </div>
          <p className={s.fine}>Jupiter swaps only. Revoking disables auto-rebalance for all baskets.</p>
        </>
      )}
    </section>
  );
}
