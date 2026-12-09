"use client";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Check } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { BasketView } from "@/server/live";
import type { TokenMeta } from "@/data/schema";
import { BasketChart } from "./BasketChart";
import { TokenAvatar } from "./TokenAvatar";
import { useEnsureWallet, useFolioAuth, type Signer } from "./Wallet";
import { AutoRebalanceCard, syncAutoPosition, useRebalanceStatus, type AutoPosition } from "./AutoRebalanceCard";
import { pct, usd, weightPct, monthName, shortDate } from "@/lib/format";
import { addRaw, subRaw, useLastWallet, usePositions, type Position } from "@/lib/positions";
import {
  LAMPORTS,
  NEW_ACCOUNT_LAMPORTS,
  SOL_MINT,
  SOL_RESERVE_LAMPORTS,
  TX_LAMPORTS,
  USDC_MINT,
  buildMintIndex,
  planRebalance,
  valueHoldings,
  type HeldLine,
} from "@/lib/rebalance-plan";
import { balances, order, runLegs, type Balances, type Leg, type LegResult } from "@/lib/swaps";
import s from "./BasketDetail.module.css";

type Meta = Record<string, TokenMeta>;
type Props = { view: BasketView; solPrice: number; meta: Meta };
type LegState = "idle" | "signing" | "sending" | LegResult;
type Run = {
  kind: "buy" | "update" | "sell";
  legs: (Leg & { label: string; usd: number })[];
  state: Record<string, LegState>;
  total: number;
  /** Non-swapped SOL kept in wallet on a SOL-funded buy when view.sol > 0. */
  keepSol?: { raw: bigint; usd: number };
  /** Non-swapped holding already in the payout currency released on sell. */
  release?: { mint: string; raw: bigint; usd: number };
};

const AMOUNTS = [25, 50, 100, 250, 500];
const ALLOC_COLORS = ["#2355FF", "#0B0D12", "#1E7B52", "#6366F1", "#0EA5E9", "#64748B", "#CBD5E1"];

/** $1.42, $0.0042, $0.00001234: enough significant digits for sub-cent tokens. */
const price = (p: number | null | undefined) => {
  if (p == null || !isFinite(p) || p <= 0) return "—";
  if (p >= 1) return usd(p);
  const digits = Math.min(10, Math.max(2, 1 - Math.floor(Math.log10(p)) + 1));
  return `$${p.toFixed(digits)}`;
};

export function BasketScreen({ view, solPrice, meta }: Props) {
  const { activeAddress, embeddedWallet, getAccessToken } = useFolioAuth();
  const results = useRef<Record<string, LegResult>>({});
  const ensure = useEnsureWallet();
  const stored = useLastWallet();
  const wallet = activeAddress ?? stored;
  const { book, update } = usePositions(wallet);
  const pos = book[view.id];

  const [pay, setPay] = useState<"SOL" | "USDC">("SOL");
  const [amount, setAmount] = useState(50);
  const [draft, setDraft] = useState("50");
  const [mode, setMode] = useState<"invest" | "sell">("invest");
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [balState, setBalState] = useState<{ owner: string; data: Balances } | null>(null);
  const bal = balState && wallet && balState.owner === wallet ? balState.data : null;
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [later, setLater] = useState(false);

  const posMeta = pos?.meta;
  const byMint = useMemo(
    () => buildMintIndex({ saved: posMeta ? [posMeta] : [], tokens: meta, rows: view.rows }),
    [meta, view.rows, posMeta],
  );
  const rowPrices = useMemo(() => Object.fromEntries(view.rows.map((r) => [r.mint, r.price])), [view.rows]);

  // Wallet balances and prices for what this basket holds; refetched after every action.
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  const priceIds = useMemo(() => {
    const ids = new Set(["solana", ...view.rows.map((r) => r.id)]);
    for (const mint of Object.keys(pos?.amounts ?? {})) if (byMint[mint]) ids.add(byMint[mint].id);
    return [...ids].sort().join(",");
  }, [view.rows, pos?.amounts, byMint]);
  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/prices?ids=${priceIds}`, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((p) => setPrices(p))
      .catch(() => {});
    return () => ac.abort();
  }, [priceIds, tick]);
  useEffect(() => {
    if (!wallet) return;
    const ac = new AbortController();
    balances(wallet, ac.signal).then((data) => setBalState({ owner: wallet, data })).catch(() => {});
    return () => ac.abort();
  }, [wallet, tick]);

  // ---- Valuation of what this basket holds in the wallet ----
  const { lines, value, owned, priceOf, decimalsOf } = useMemo(
    () => valueHoldings({ amounts: pos?.amounts, byMint, prices, solPrice, bal, fallbackPrices: rowPrices }),
    [pos?.amounts, byMint, prices, solPrice, bal, rowPrices],
  );
  const heldUsd = (mint: string) => lines.find((l) => l.mint === mint)?.value ?? 0;

  // ---- Update plan: unified drift detection & greedy direct swap legs ----
  const updatePlan = useMemo(() => {
    if (!pos) return null;
    const outByMint: Record<string, string> = {};
    for (const o of view.out) {
      const m = meta[o.id]?.mint;
      if (m) outByMint[m] = o.receipt;
    }
    const plan = planRebalance({
      kind: view.kind,
      basketMonth: view.month,
      positionMonth: pos.month,
      rows: view.rows,
      solWeight: view.sol,
      lines,
      value,
      byMint,
      priceOf,
      decimalsOf,
      outByMint,
      gateFundamentalMonth: true,
    });
    if (!plan.needsRebalance || plan.changes.length === 0) return null;
    return {
      changes: plan.changes,
      swapUsd: plan.swapUsd,
      legs: plan.legs.map((l) => ({ ...l, amount: l.amount.toString() })),
    };
  }, [pos, view, meta, lines, value, byMint, priceOf, decimalsOf]);

  // ---- Auto-rebalance: the holdings the server rebalancer works from ----
  const auto = useRebalanceStatus();
  const autoEnrolled = !!auto.data?.enrollments.some((e) => e.basketId === view.id && e.enabled);
  const toAuto = (p: Position | undefined): AutoPosition | null => {
    if (!p) return null;
    const meta: NonNullable<AutoPosition["meta"]> = {};
    for (const mint of Object.keys(p.amounts)) {
      const m = p.meta?.[mint] ?? byMint[mint];
      if (m) meta[mint] = { id: m.id, symbol: m.symbol, name: m.name, decimals: bal?.tokens[mint]?.decimals ?? m.decimals ?? 6, image: m.image ?? null };
    }
    return { amounts: p.amounts, meta, invested: p.invested, month: p.month };
  };

  // ---- Actions ----
  const onLeg = (key: string, r: LegState) => setRun((cur) => (cur ? { ...cur, state: { ...cur.state, [key]: r } } : cur));

  /** Run all legs of `r`, or only the leg `only` (a retry). */
  const execute = async (r: Run, { owner, signAll }: Signer, only?: string) => {
    if (!signAll) {
      setError("Wallet doesn't support batch signing. Use Phantom, Solflare, or Backpack.");
      toast.error("Wallet can't batch-sign");
      return;
    }
    const legs = only ? r.legs.filter((l) => l.key === only) : r.legs;
    if (only) onLeg(only, "idle");
    else {
      results.current = {};
      setRun(r);
    }
    const landed: Record<string, LegResult> = {};
    let booked: Position | undefined;
    await runLegs(legs, owner, signAll, (key, st) => {
      if (typeof st === "object") landed[key] = results.current[key] = st;
      onLeg(key, st);
    });
    // Book what actually landed under signer.owner (never a stale closed-over wallet).
    const anyLanded = Object.values(landed).some((res) => res.ok);
    const shouldBook = anyLanded || (!only && !!r.release);
    if (shouldBook) {
      update(
        view.id,
        (p) => {
          const next: Position = p
            ? { ...p, amounts: { ...p.amounts }, meta: { ...(p.meta ?? {}) } }
            : { month: view.month, amounts: {}, invested: 0, meta: {} };
          for (const leg of legs) {
            const res = landed[leg.key];
            if (!res?.ok) continue;
            if (r.kind !== "buy") next.amounts[leg.inputMint] = subRaw(next.amounts[leg.inputMint], res.inAmount);
            if (r.kind !== "sell") {
              next.amounts[leg.outputMint] = addRaw(next.amounts[leg.outputMint], res.outAmount);
              const info = byMint[leg.outputMint];
              if (info && next.meta) {
                next.meta[leg.outputMint] = {
                  id: info.id,
                  symbol: info.symbol,
                  name: info.name,
                  decimals: bal?.tokens[leg.outputMint]?.decimals ?? info.decimals ?? 6,
                  image: info.image,
                };
              }
            }
            if (r.kind === "buy") next.invested += leg.usd;
          }
          if (!only && r.kind === "buy" && anyLanded && r.keepSol && r.keepSol.raw > 0n) {
            next.amounts[SOL_MINT] = addRaw(next.amounts[SOL_MINT], r.keepSol.raw);
            next.invested += r.keepSol.usd;
          }
          const allOk = r.legs.every((l) => results.current[l.key]?.ok);
          if (r.kind === "update" && allOk) next.month = view.month;
          if (r.kind === "buy" && !p) next.month = view.month;
          if (r.kind === "sell") {
            let soldUsd = legs.filter((l) => landed[l.key]?.ok).reduce((a, l) => a + l.usd, 0);
            if (!only && r.release && r.release.raw > 0n && (r.legs.length === 0 || anyLanded)) {
              next.amounts[r.release.mint] = subRaw(next.amounts[r.release.mint], r.release.raw);
              soldUsd += r.release.usd;
            }
            next.invested = Math.max(0, next.invested * (1 - (value > 0 ? Math.min(1, soldUsd / value) : 0)));
          }
          booked = next;
          return next;
        },
        owner,
      );
      refresh();
      // Keep the server rebalancer on the same holdings (best-effort, never blocks the UI).
      if (autoEnrolled && owner === embeddedWallet?.address) void syncAutoPosition(getAccessToken, view.id, toAuto(booked));
    }

    const okUsd = r.legs.reduce((a, l) => a + (results.current[l.key]?.ok ? l.usd : 0), 0);
    const failed = r.legs.filter((l) => results.current[l.key] && !results.current[l.key].ok).length;
    const verb = r.kind === "buy" ? "Invested" : r.kind === "sell" ? "Sold" : "Rebalanced";
    if (r.legs.length === 0) return;
    if (failed === 0) toast.success(`${verb} ${usd(okUsd)} · ${view.name}`, { description: `${r.legs.length} swap${r.legs.length === 1 ? "" : "s"} landed` });
    else if (okUsd > 0) toast.error(`${failed} of ${r.legs.length} swaps failed`, { description: `${usd(okUsd)} landed. Retry below.` });
    else toast.error("Swaps failed", { description: "Retry or try again later." });
  };

  const effectiveSolPrice = prices.solana ?? solPrice;

  const buy = async () => {
    setError(null);
    if (pay === "SOL" && !(effectiveSolPrice > 0)) {
      setError("SOL price unavailable. Use USDC or try again.");
      return;
    }
    const signer = await ensure();
    if (!signer) return;
    const b = await balances(signer.owner).catch(() => null);
    if (b) setBalState({ owner: signer.owner, data: b });
    const inputMint = pay === "SOL" ? SOL_MINT : USDC_MINT;
    const unit = pay === "SOL" ? LAMPORTS / effectiveSolPrice : 1e6; // raw units per $1
    const needed = Math.round(amount * unit);
    const includeSolLeg = pay === "USDC" && view.sol > 0.005;
    const totalLegs = view.rows.length + (includeSolLeg ? 1 : 0);
    if (b) {
      const missingAtas = view.rows.filter((r) => !b.tokens[r.mint]).length;
      const minSolLamports = Math.max(SOL_RESERVE_LAMPORTS, missingAtas * NEW_ACCOUNT_LAMPORTS + totalLegs * TX_LAMPORTS + 1_000_000);
      if (b.sol < minSolLamports) {
        setError(`Need at least ${(minSolLamports / LAMPORTS).toFixed(3)} SOL for network fees.`);
        return;
      }
      const have = pay === "SOL" ? b.sol - minSolLamports : Number(b.tokens[USDC_MINT]?.amount ?? 0);
      if (have < needed) {
        const haveUsd = Math.max(0, have / unit);
        setError(`Only ${usd(haveUsd)} ${pay} available. Lower the amount or add ${pay}.`);
        return;
      }
    }
    const legs: Run["legs"] = view.rows.map((r) => ({
      key: r.mint,
      inputMint,
      outputMint: r.mint,
      amount: String(Math.floor(needed * r.weight)),
      label: r.symbol,
      usd: amount * r.weight,
    }));
    if (includeSolLeg) {
      legs.push({ key: SOL_MINT, inputMint, outputMint: SOL_MINT, amount: String(Math.floor(needed * view.sol)), label: "SOL", usd: amount * view.sol });
    }
    const keepSol = pay === "SOL" && view.sol > 0.005 ? { raw: BigInt(Math.floor(needed * view.sol)), usd: amount * view.sol } : undefined;
    await execute({ kind: "buy", legs, state: Object.fromEntries(legs.map((l) => [l.key, "idle"])), total: amount, keepSol }, signer);
  };

  const applyUpdate = async () => {
    const signer = await ensure();
    if (!signer || !updatePlan) return;
    if (updatePlan.legs.length === 0) {
      update(view.id, (p) => (p ? { ...p, month: view.month } : p), signer.owner);
      return;
    }
    await execute({ kind: "update", legs: updatePlan.legs, state: Object.fromEntries(updatePlan.legs.map((l) => [l.key, "idle"])), total: updatePlan.swapUsd }, signer);
  };

  const sell = async (fraction: number, to: "SOL" | "USDC") => {
    const signer = await ensure();
    if (!signer) return;
    const out = to === "SOL" ? SOL_MINT : USDC_MINT;
    const solSpendable = bal ? BigInt(Math.max(0, bal.sol - SOL_RESERVE_LAMPORTS)) : null;
    const partOf = (raw: bigint) => (fraction >= 1 ? raw : (raw * BigInt(Math.round(fraction * 1000))) / 1000n);
    const sameLine = lines.find((l) => l.mint === out && l.raw > 0n);
    const release = sameLine ? { mint: out, raw: partOf(sameLine.raw), usd: sameLine.value * fraction } : undefined;
    const legs: Run["legs"] = lines
      .filter((l) => l.mint !== out && l.raw > 0n)
      .map((l) => {
        let raw = partOf(l.raw);
        if (l.mint === SOL_MINT && solSpendable != null && raw > solSpendable) raw = solSpendable;
        return { key: l.mint, inputMint: l.mint, outputMint: out, amount: raw.toString(), label: l.symbol, usd: l.value * fraction };
      })
      .filter((l) => l.amount !== "0");
    if (legs.length === 0 && release) {
      // Holding is already in the payout token: release it from the basket book without swapping.
      update(
        view.id,
        (p) => {
          if (!p) return p;
          const amounts = { ...p.amounts, [release.mint]: subRaw(p.amounts[release.mint], release.raw) };
          const invested = Math.max(0, p.invested * (1 - (value > 0 ? Math.min(1, release.usd / value) : 0)));
          return { ...p, amounts, invested };
        },
        signer.owner,
      );
      toast.success(`Released ${usd(release.usd)} · ${view.name}`);
      return;
    }
    await execute({ kind: "sell", legs, state: Object.fromEntries(legs.map((l) => [l.key, "idle"])), total: value * fraction, release }, signer);
  };

  const retry = async (key: string) => {
    const signer = await ensure();
    if (run && signer) await execute(run, signer, key);
  };

  // ---- Amount, balance and fees shown before Invest ----
  const setAmt = (n: number) => {
    const v = Math.max(1, Math.floor(n * 100) / 100);
    setAmount(v);
    setDraft(String(v));
    setError(null);
  };
  const newAccounts = view.rows.filter((r) => !bal || !bal.tokens[r.mint]).length;
  const requiredSolLamports = Math.max(SOL_RESERVE_LAMPORTS, newAccounts * NEW_ACCOUNT_LAMPORTS + view.rows.length * TX_LAMPORTS + 1_000_000);
  const availUsd = bal
    ? pay === "SOL"
      ? effectiveSolPrice > 0
        ? (Math.max(0, bal.sol - requiredSolLamports) / LAMPORTS) * effectiveSolPrice
        : 0
      : Number(bal.tokens[USDC_MINT]?.amount ?? 0) / 1e6
    : null;
  const availNative = bal ? (pay === "SOL" ? `${(bal.sol / LAMPORTS).toFixed(3)} SOL` : `${(Number(bal.tokens[USDC_MINT]?.amount ?? 0) / 1e6).toFixed(2)} USDC`) : null;
  const networkFee = ((view.rows.length * TX_LAMPORTS + newAccounts * NEW_ACCOUNT_LAMPORTS) / LAMPORTS) * effectiveSolPrice;
  const firstBuy = Object.keys(book).length === 0;

  const category = view.kind === "fundamental" ? "Fundamentals" : view.group === "sector" ? "Sector" : "Live Signal";
  const cadence = view.kind === "fundamental" ? "Monthly" : view.cadence;
  const alloc = [...view.rows.map((r) => ({ key: r.mint, symbol: r.symbol, weight: r.weight })), ...(view.sol > 0.005 ? [{ key: "sol", symbol: "SOL", weight: view.sol }] : [])];
  const showUpdate = owned && !!updatePlan && !later && updatePlan.changes.length > 0 && !run;

  return (
    <div className={`wrap ${s.page}`}>
      <Link href="/" className={s.back}>
        <ArrowLeft size={15} strokeWidth={2} aria-hidden /> Baskets
      </Link>

      <header className={s.head}>
        <Image className={s.thumb} src={`/covers/${view.id}.jpg`} alt="" width={76} height={48} sizes="76px" priority />
        <div className={s.headText}>
          <h1 className={s.title}>{view.name}</h1>
          <div className={s.badges}>
            <span className="badge outline">{category}</span>
            <span className="badge">
              <i className={s.dot} style={{ background: view.kind === "fundamental" ? "var(--pos)" : "var(--cobalt)" }} aria-hidden />
              {cadence}
            </span>
          </div>
          <p className={s.subtitle}>{view.subtitle}</p>
        </div>
      </header>

      <div className={s.grid}>
        <div className={s.chartArea}>
          <BasketChart series={view.series} liveFrom={view.liveFrom} isLiveStrategy={view.kind === "strategy"} />
        </div>

        <aside className={s.tradeArea} aria-label="Trade">
          <div className={s.tradeStack}>
            <div className={`card ${s.trade}`}>
              {run ? (
                <Running run={run} onRetry={retry} onDone={() => setRun(null)} />
              ) : (
                <>
                  {owned && (
                    <>
                      <div className={s.position}>
                        <span className="lbl">Your position</span>
                        <span className={s.posValue}>{usd(value)}</span>
                        {pos && pos.invested > 0 && (
                          <span className={`mono small ${value >= pos.invested ? "up" : "dn"}`}>
                            {value - pos.invested >= 0 ? "+" : "−"}
                            {usd(Math.abs(value - pos.invested))} · {pct(value / pos.invested - 1)}
                          </span>
                        )}
                      </div>
                      <div className={`seg ${s.full}`} role="tablist" aria-label="Trade mode">
                        {(["invest", "sell"] as const).map((m) => (
                          <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>
                            {m === "invest" ? "Invest" : "Sell"}
                          </button>
                        ))}
                      </div>
                    </>
                  )}

                  {owned && mode === "sell" ? (
                    <SellPanel lines={lines} onSell={sell} />
                  ) : (
                    <>
                      <div className={s.row}>
                        <span className="lbl">Pay</span>
                        <div className="seg" role="radiogroup" aria-label="Pay with">
                          {(["SOL", "USDC"] as const).map((c) => (
                            <button key={c} role="radio" aria-checked={pay === c} className={pay === c ? "on" : ""} onClick={() => { setPay(c); setError(null); }}>
                              {c}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="trade-amount" htmlFor="amt">
                          <span className={s.dollar}>$</span>
                          <input
                            id="amt"
                            inputMode="decimal"
                            autoComplete="off"
                            value={draft}
                            onChange={(e) => {
                              const t = e.target.value.replace(/[^0-9.]/g, "");
                              setDraft(t);
                              const n = parseFloat(t);
                              if (isFinite(n) && n >= 1) setAmount(Math.floor(n * 100) / 100);
                              setError(null);
                            }}
                            onBlur={() => setAmt(parseFloat(draft) || 1)}
                            aria-label="Amount in US dollars"
                          />
                          {availUsd != null && (
                            <button type="button" className={s.max} onClick={() => setAmt(availUsd)} disabled={availUsd < 1}>
                              Max
                            </button>
                          )}
                        </label>
                        {availNative && (
                          <div className={`mono small muted ${s.avail}`}>
                            Available {availNative}
                          </div>
                        )}
                      </div>

                      <div className={s.chips} role="radiogroup" aria-label="Quick amount">
                        {AMOUNTS.map((a) => (
                          <button key={a} role="radio" aria-checked={amount === a} className={amount === a ? s.on : ""} onClick={() => setAmt(a)}>
                            ${a}
                          </button>
                        ))}
                      </div>

                      <div className={s.breakdown}>
                        <span className="lbl">Allocation</span>
                        <ul>
                          {view.rows.map((r) => (
                            <li key={r.mint}>
                              <TokenAvatar src={r.image} symbol={r.symbol} name={r.name} size={18} />
                              <span>{r.symbol}</span>
                              <span className="muted">{weightPct(r.weight)}</span>
                              <span className={s.bdV}>{usd(amount * r.weight)}</span>
                            </li>
                          ))}
                          {view.sol > 0.005 && (
                            <li>
                              <span className={s.bdSpacer} />
                              <span>{pay === "SOL" ? "Stays in SOL" : "SOL (overflow)"}</span>
                              <span className="muted">{weightPct(view.sol)}</span>
                              <span className={s.bdV}>{usd(amount * view.sol)}</span>
                            </li>
                          )}
                        </ul>
                      </div>

                      <div className={s.fees}>
                        <div className="trade-row"><span>Network fee</span><span>~{usd(networkFee)}</span></div>
                        <div className="trade-row"><span>Fee</span><span>0%</span></div>
                        <div className="trade-row"><span>Route</span><span>Jupiter Ultra</span></div>
                      </div>

                      <button className="btn ink lg wide" onClick={buy}>
                        {activeAddress ? `Invest ${usd(amount)}` : "Connect & invest"}
                      </button>
                      {error && <div className={s.alert} role="alert">{error}</div>}
                      <p className="trade-fine">
                        Non-custodial swaps via Jupiter Ultra.
                        {firstBuy && " Crypto is volatile—only invest what you can afford to lose."}
                      </p>
                    </>
                  )}
                </>
              )}
            </div>
            <AutoRebalanceCard basketId={view.id} kind={view.kind} position={owned ? toAuto(pos) : null} />
          </div>
        </aside>

        <div className={s.mainArea}>
          {showUpdate && updatePlan && (
            <section className={`card ${s.update}`} aria-label={view.kind === "strategy" ? "Live rebalance" : "Monthly update"}>
              <div className={s.updateHead}>
                <b>{view.kind === "strategy" ? "Rebalance ready" : `${monthName(view.month)} rebalance`}</b>
                <span className="mono small dim">{shortDate(view.month)}</span>
              </div>
              <ul className={s.updateList}>
                {updatePlan.changes.map((c) => (
                  <li key={c.text}>
                    <span>
                      {c.sign && <b className={c.sign === "+" ? "up" : "dn"}>{c.sign}</b>} {c.text}
                    </span>
                    <span className="mono small dim">{c.why}</span>
                  </li>
                ))}
              </ul>
              <div className={s.updateAct}>
                <button className="btn" onClick={() => setLater(true)}>Later</button>
                <button className="btn pri" onClick={applyUpdate}>Rebalance · {usd(updatePlan.swapUsd)}</button>
              </div>
            </section>
          )}

          <section className={`card ${s.section}`} aria-label="Constituents">
            <div className={s.sectionHead}>
              <h2 className={s.h2}>Constituents</h2>
              <span className="mono small muted">{view.rows.length} assets · 25% cap</span>
            </div>
            <div className="alloc-bar" aria-hidden>
              {alloc.map((a, i) => (
                <span key={a.key} style={{ flex: a.weight, background: ALLOC_COLORS[i % ALLOC_COLORS.length] }} />
              ))}
            </div>
            <div className={s.legend}>
              {alloc.map((a, i) => (
                <span key={a.key}>
                  <i style={{ background: ALLOC_COLORS[i % ALLOC_COLORS.length] }} />
                  {a.symbol} <b>{weightPct(a.weight)}</b>
                </span>
              ))}
            </div>
            <div className={`table-scroll ${s.tableWrap}`}>
              <table className={`ledger-table ${s.table}`}>
                <thead>
                  <tr>
                    <th scope="col">Asset</th>
                    <th scope="col">Signal</th>
                    <th scope="col">Price</th>
                    <th scope="col">Weight</th>
                    {owned && <th scope="col">Held</th>}
                  </tr>
                </thead>
                <tbody>
                  {view.rows.map((r) => (
                    <tr key={r.mint}>
                      <td>
                        <span className="ledger-token">
                          <TokenAvatar src={r.image} symbol={r.symbol} name={r.name} size={28} />
                          <span>
                            <b>{r.name}</b>
                            <small className="mono">{r.symbol}</small>
                          </span>
                        </span>
                      </td>
                      <td className={s.receipt}>{r.receipt}</td>
                      <td>{price(prices[r.id] ?? r.price)}</td>
                      <td>
                        <span className={s.weight}>
                          <b>{weightPct(r.weight)}</b>
                          <span className={s.mini}><i style={{ width: `${Math.min(100, (r.weight / 0.25) * 100)}%` }} /></span>
                        </span>
                      </td>
                      {owned && <td>{usd(heldUsd(r.mint))}</td>}
                    </tr>
                  ))}
                  {view.sol > 0.005 && (
                    <tr>
                      <td>
                        <span className="ledger-token">
                          <TokenAvatar src={byMint[SOL_MINT]?.image ?? meta.solana?.image ?? null} symbol="SOL" name="Solana" size={28} />
                          <span>
                            <b>SOL (overflow)</b>
                            <small className="mono">SOL</small>
                          </span>
                        </span>
                      </td>
                      <td className={s.receipt}>Above 25% weight cap</td>
                      <td>{price(prices.solana ?? solPrice)}</td>
                      <td>
                        <span className={s.weight}>
                          <b>{weightPct(view.sol)}</b>
                          <span className={s.mini}><i style={{ width: `${Math.min(100, (view.sol / 0.25) * 100)}%` }} /></span>
                        </span>
                      </td>
                      {owned && <td>{usd(heldUsd(SOL_MINT))}</td>}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className={`card ${s.section}`} aria-label="Methodology">
            <div className={s.sectionHead}>
              <h2 className={s.h2}>Methodology</h2>
              {view.kind === "fundamental" && <span className="mono small muted">{monthName(view.month)} picks</span>}
            </div>
            <p className={s.sentence}>{view.sentence}</p>
            <div className={s.specs}>
              <span>Cadence <b>{view.cadence}</b></span>
              <span>Cap <b>25%</b></span>
              <span>Fee <b>0%</b></span>
              <span>Router <b>Jupiter Ultra</b></span>
              <span>Source <b>{view.source}</b></span>
            </div>
            {view.kind === "fundamental" ? (
              <Link href={`/proof#${view.id}`} className={s.proofLink}>
                Backtest &amp; method <ArrowUpRight size={14} aria-hidden />
              </Link>
            ) : (
              <p className="trade-fine">Refreshes every 15m with onchain liquidity checks. Not backtested.</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function Running({ run, onRetry, onDone }: { run: Run; onRetry: (k: string) => void; onDone: () => void }) {
  const states = run.legs.map((l) => run.state[l.key]);
  const done = states.filter((st) => typeof st === "object").length;
  const okUsd = run.legs.reduce((a, l) => {
    const st = run.state[l.key];
    return a + (typeof st === "object" && st.ok ? l.usd : 0);
  }, 0);
  const finished = done === run.legs.length;
  const verb = run.kind === "buy" ? "bought" : run.kind === "sell" ? "sold" : "moved";
  const signing = states.some((st) => st === "signing");
  const status = finished ? "Done" : signing ? "Confirm in wallet" : run.kind === "buy" ? "Buying" : run.kind === "sell" ? "Selling" : "Rebalancing";
  return (
    <div className={s.run} aria-live="polite">
      <div className={s.runHead}>
        <span className="lbl">{status}</span>
        <span className="mono small muted">{done}/{run.legs.length}</span>
      </div>
      <div className={s.runTotal}>
        <span className={s.posValue}>{usd(okUsd)}</span>
        <span className="mono small dim">of {usd(run.total)} {verb}</span>
      </div>
      <div className={s.progress}><i style={{ width: `${run.legs.length ? (done / run.legs.length) * 100 : 100}%` }} /></div>
      <ul className="run-list">
        {run.legs.map((l) => {
          const st = run.state[l.key];
          const failed = typeof st === "object" && !st.ok;
          const ok = typeof st === "object" && st.ok;
          return (
            <li key={l.key} className={s.runItem}>
              <div className={s.runLine}>
                <span className={`run-st ${ok ? "run-ok" : failed ? "run-bad" : "run-wait"}`} aria-label={ok ? "done" : failed ? "failed" : "pending"}>
                  {ok ? <Check size={11} strokeWidth={3} /> : failed ? "!" : ""}
                </span>
                {ok ? (
                  <a className={s.tx} href={`https://solscan.io/tx/${st.signature}`} target="_blank" rel="noreferrer">
                    {l.label} <ArrowUpRight size={12} aria-hidden />
                  </a>
                ) : (
                  <b className={s.legLabel}>{l.label}</b>
                )}
                {failed && <button className={s.retry} onClick={() => onRetry(l.key)}>Retry</button>}
                <span className="run-v">{usd(l.usd)}</span>
              </div>
              {failed && <div className={s.legErr}>{st.error}. Funds unchanged.</div>}
            </li>
          );
        })}
      </ul>
      {finished ? (
        <button className="btn ink lg wide" onClick={onDone}>Done</button>
      ) : (
        <p className="trade-fine">Completed rows link to Solscan.</p>
      )}
    </div>
  );
}

function SellPanel({ lines, onSell }: { lines: HeldLine[]; onSell: (fraction: number, to: "SOL" | "USDC") => void }) {
  const [to, setTo] = useState<"SOL" | "USDC">("SOL");
  const [fraction, setFraction] = useState(1);
  const [quoted, setQuoted] = useState<{ key: string; value: number } | null>(null);
  // Re-quote only when holdings, payout or fraction actually change (lines is rebuilt every render).
  const held = lines.filter((l) => l.raw > 0n).map((l) => `${l.mint}:${l.raw}`).join(",");
  const qkey = `${to}:${fraction}:${held}`;
  const quote = quoted?.key === qkey ? quoted.value : null;
  useEffect(() => {
    const ac = new AbortController();
    const out = to === "SOL" ? SOL_MINT : USDC_MINT;
    const timer = setTimeout(() => {
      Promise.all(
        held
          .split(",")
          .filter(Boolean)
          .map((h) => {
            const [mint, r] = h.split(":");
            const l = { mint, raw: BigInt(r) };
            if (l.mint === out) return Promise.resolve(Number(l.raw) * fraction);
            const raw = fraction >= 1 ? l.raw : (l.raw * BigInt(Math.round(fraction * 1000))) / 1000n;
            return order({ key: l.mint, inputMint: l.mint, outputMint: out, amount: raw.toString() }, undefined, ac.signal)
              .then((o) => Number(o.outAmount ?? 0))
              .catch(() => 0);
          }),
      )
        .then((outs) => {
          if (!ac.signal.aborted) setQuoted({ key: qkey, value: outs.reduce((a, b) => a + b, 0) / (to === "SOL" ? 1e9 : 1e6) });
        })
        .catch(() => {});
    }, 180);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [qkey, held, to, fraction]);
  return (
    <>
      <div className={s.row}>
        <span className="lbl">Receive</span>
        <div className="seg" role="radiogroup" aria-label="Paid out in">
          {(["SOL", "USDC"] as const).map((c) => (
            <button key={c} role="radio" aria-checked={to === c} className={to === c ? "on" : ""} onClick={() => setTo(c)}>
              {c}
            </button>
          ))}
        </div>
      </div>
      <div className={`${s.chips} ${s.chips3}`} role="radiogroup" aria-label="How much">
        {[0.25, 0.5, 1].map((f) => (
          <button key={f} role="radio" aria-checked={fraction === f} className={fraction === f ? s.on : ""} onClick={() => setFraction(f)}>
            {f * 100}%
          </button>
        ))}
      </div>
      <div className={s.quote}>
        <span className="dim small">You receive</span>
        <span className={s.quoteV}>{quote == null ? "…" : `~${quote.toFixed(to === "SOL" ? 3 : 2)} ${to}`}</span>
      </div>
      <div className={s.fees}>
        <div className="trade-row"><span>Fee</span><span>0%</span></div>
        <div className="trade-row"><span>Route</span><span>Jupiter Ultra</span></div>
      </div>
      <button className="btn ink lg wide" onClick={() => onSell(fraction, to)}>
        {fraction === 1 ? "Sell all" : `Sell ${fraction * 100}%`}
      </button>
      <p className="trade-fine">Quote via Jupiter Ultra; final output may vary.</p>
    </>
  );
}
