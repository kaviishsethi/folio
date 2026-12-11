"use client";
import { ArrowUpRight, Check, Copy, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { pct, usd, monthName, shortDate } from "@/lib/format";
import {
  LAMPORTS,
  NEW_ACCOUNT_LAMPORTS,
  SOL_MINT,
  SOL_RESERVE_LAMPORTS,
  TX_LAMPORTS,
  USDC_MINT,
  planRebalance,
  subRaw,
  type HeldLine,
} from "@/lib/rebalance-plan";
import { checkQuote } from "@/lib/settlement";
import { order } from "@/lib/swaps";
import { useEnsureWallet, useFolioAuth, type InstalledWallet } from "./Wallet";
import { AutoRebalanceCard } from "./AutoRebalanceCard";
import { useBasketAccount, type TradeTarget } from "./useBasketAccount";
import { useTradeExecution, type Run } from "./useTradeExecution";
import { usePurchase, type PendingFund } from "./usePurchase";
import s from "./BasketDetail.module.css";

const AMOUNTS = [50, 100, 500];

export function StandaloneTrade({ view, cost, onLock }: { view: TradeTarget; cost: number; onLock?: (locked: boolean) => void }) {
  const account = useBasketAccount(view);
  return <TradePanel view={view} cost={cost} account={account} onLock={onLock} />;
}

export function TradePanel({
  view,
  cost,
  account,
  onLock,
}: {
  view: TradeTarget;
  cost: number;
  account: ReturnType<typeof useBasketAccount>;
  onLock?: (locked: boolean) => void;
}) {
  const { activeAddress, walletKind, signerConfigured, installedWallets } = useFolioAuth();
  const ensure = useEnsureWallet();
  const {
    pos,
    bal,
    book,
    byMint,
    lines,
    owned,
    value,
    priceOf,
    decimalsOf,
    solPrice: effectiveSolPrice,
    priced,
    update,
    reserved,
    refresh,
  } = account;
  const { execute, run, setRun, busy, sync, toAuto, autoArmed, setAutoArmed, autoInterval, setAutoInterval, enrolled } =
    useTradeExecution(view, account);
  const { pending, setPending, checking, buy, deposit, error, setError } = usePurchase(view, execute);
  const locked = !!run || !!pending || checking;
  useEffect(() => {
    onLock?.(locked);
    return () => onLock?.(false);
  }, [onLock, locked]);

  const [pay, setPay] = useState<"SOL" | "USDC">("SOL");
  const [draft, setDraft] = useState("100");
  const [mode, setMode] = useState<"invest" | "sell">("invest");
  const [later, setLater] = useState(false);
  const missingSolPrice = pay === "SOL" && account.pricesLoaded && effectiveSolPrice <= 0;
  const amount = Number(draft);
  const amountValid = /^\d+(?:\.\d{0,2})?$/.test(draft) && Number.isFinite(amount) && amount >= 1;
  const setAmt = (n: number) => {
    setDraft(String(Math.floor(n * 100) / 100));
    setError(null);
  };

  const fundamental = view.kind === "fundamental";
  const isEquity = view.universe === "equity";
  const nextPick = fundamental ? nextMonthStart(view.month) : null;
  const canRebalance =
    !view.custom &&
    !view.sellOnly &&
    priced &&
    pos &&
    view.rows.every((r) => priceOf(r.mint) > 0) &&
    (!view.sol || effectiveSolPrice > 0);
  const updatePlan = canRebalance
    ? planRebalance({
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
        gateFundamentalMonth: true,
        outByMint: Object.fromEntries(view.out.map((o) => [Object.values(byMint).find((m) => m.id === o.id)?.mint, o.receipt])),
      })
    : null;
  const showUpdate = owned && updatePlan?.needsRebalance && updatePlan.legs.length > 0 && !later && !locked;

  const applyUpdate = async () => {
    const signer = await ensure();
    if (!signer || signer.owner !== activeAddress || !updatePlan || !bal) return;
    const legs = updatePlan.legs.map((l) => ({ ...l, amount: String(l.amount) }));
    const newAtas = new Set(legs.map((l) => l.outputMint).filter((m) => m !== SOL_MINT && !bal.tokens[m])).size;
    const fees = BigInt(newAtas * NEW_ACCOUNT_LAMPORTS + legs.length * TX_LAMPORTS + 1_000_000);
    const spent = legs.filter((l) => l.inputMint === SOL_MINT).reduce((a, l) => a + BigInt(l.amount), 0n);
    if (BigInt(bal.sol) - spent < fees) return toast.error("Not enough SOL for rebalance fees.");
    await execute({ kind: "update", legs, total: updatePlan.swapUsd }, signer);
  };

  const sell = async (fraction: number, to: "SOL" | "USDC") => {
    const signer = await ensure();
    if (!signer || signer.owner !== activeAddress || !bal) return;
    const out = to === "SOL" ? SOL_MINT : USDC_MINT;
    const partOf = (raw: bigint) => (fraction >= 1 ? raw : (raw * BigInt(Math.round(fraction * 1000))) / 1000n);
    const sameLine = lines.find((l) => l.mint === out && l.raw > 0n);
    const release = sameLine ? { mint: out, raw: partOf(sameLine.raw), usd: sameLine.value * fraction } : undefined;
    const legs: Run["legs"] = lines
      .filter((l) => l.mint !== out && l.raw > 0n)
      .map((l) => {
        const raw = partOf(l.raw);
        return {
          key: l.mint,
          inputMint: l.mint,
          outputMint: out,
          amount: raw.toString(),
          label: l.symbol,
          usd: l.value * (Number(raw) / Number(l.raw)),
        };
      })
      .filter((l) => l.amount !== "0");
    if (legs.length === 0 && !release) {
      toast.error("Nothing to sell in wallet");
      return;
    }
    if (legs.length === 0 && release) {
      // Holding is already in the payout token: release it from the basket book without swapping.
      const booked = update(
        view.id,
        (p) => {
          if (!p) return p;
          const amounts = { ...pos.amounts, [release.mint]: subRaw(pos.amounts[release.mint], release.raw) };
          const invested = p.invested * (1 - fraction);
          return { ...p, amounts, invested };
        },
        signer.owner,
      );
      await sync(signer, booked);
      refresh();
      toast.success(`Released ${priced ? usd(release.usd) : "tokens"} · ${view.name}`);
      return;
    }
    if (bal && legs.length > 0) {
      const needLamports = BigInt(
        legs.length * TX_LAMPORTS + (to === "USDC" && !bal.tokens[USDC_MINT] ? NEW_ACCOUNT_LAMPORTS : 0) + 1_000_000,
      );
      const solSpent = BigInt(legs.find((l) => l.inputMint === SOL_MINT)?.amount ?? 0);
      if (BigInt(bal.sol) - solSpent < needLamports) {
        toast.error("Not enough SOL for network fees", {
          description: `Need at least ${(Number(needLamports) / LAMPORTS).toFixed(3)} SOL to sell.`,
        });
        return;
      }
    }
    await execute(
      {
        kind: "sell",
        legs,
        total: legs.reduce((sum, l) => sum + l.usd, release?.usd ?? 0),
        release,
        valueBeforeSale: value,
        unpriced: !priced,
      },
      signer,
    );
  };

  const newAccounts = view.rows.filter((r) => !bal || !bal.tokens[r.mint]).length;
  const requiredSolLamports = Math.max(
    SOL_RESERVE_LAMPORTS,
    newAccounts * NEW_ACCOUNT_LAMPORTS + view.rows.length * TX_LAMPORTS + 1_000_000,
  );
  const availUsd = bal
    ? pay === "SOL"
      ? effectiveSolPrice > 0
        ? (Math.max(0, bal.sol - Number(reserved) - requiredSolLamports) / LAMPORTS) * effectiveSolPrice
        : 0
      : Number(bal.tokens[USDC_MINT]?.amount ?? 0) / 1e6
    : null;
  const availNative = bal
    ? pay === "SOL"
      ? `${(Math.max(0, bal.sol - Number(reserved) - requiredSolLamports) / LAMPORTS).toFixed(3)} SOL`
      : `${(Number(bal.tokens[USDC_MINT]?.amount ?? 0) / 1e6).toFixed(2)} USDC`
    : null;
  const networkFee = ((view.rows.length * TX_LAMPORTS + newAccounts * NEW_ACCOUNT_LAMPORTS) / LAMPORTS) * effectiveSolPrice;
  const firstBuy = Object.keys(book).length === 0;

  return (
    <>
      {showUpdate && updatePlan && (
        <section className={`card ${s.update}`} aria-label={fundamental ? "Monthly update" : "Live rebalance"}>
          <div className={s.updateHead}>
            <b>{fundamental ? `${monthName(view.month)} rebalance` : "Rebalance ready"}</b>
            <span className="lbl">{shortDate(view.month)}</span>
          </div>
          <ul className={s.updateList}>
            {updatePlan.changes.map((c) => (
              <li key={c.text}>
                <span>
                  {c.sign && <b>{c.sign}</b>} {c.text}
                </span>
                <span className="lbl">{c.why}</span>
              </li>
            ))}
          </ul>
          <div className={s.updateAct}>
            <button className="btn sm" onClick={() => setLater(true)}>
              Later
            </button>
            <button className="btn sm ink" onClick={applyUpdate}>
              Rebalance · {usd(updatePlan.swapUsd)}
            </button>
          </div>
        </section>
      )}

      <div className={`card ${s.trade}`} id="invest">
        {run && run.owner !== activeAddress ? (
          <div role="status">
            <p>Wallet changed. Review this order in the original wallet.</p>
            {!busy && (
              <button className="btn" onClick={() => setRun(null)}>
                Done
              </button>
            )}
          </div>
        ) : run ? (
          <Running run={run} busy={busy} onDone={() => setRun(null)} />
        ) : pending ? (
          <FundPanel
            fund={pending}
            autoArmed={autoArmed && signerConfigured}
            wallets={installedWallets}
            onDeposit={(w) => void deposit(w)}
            onManual={() => setPending({ ...pending, status: "waiting", error: undefined })}
            onCancel={() => setPending(null)}
          />
        ) : (
          <>
            {owned ? (
              <div className={s.position}>
                <span className="lbl">Your position</span>
                <span className={s.posValue}>{priced ? usd(value) : "—"}</span>
                {priced && pos && pos.invested > 0 && (
                  <span className="small num">
                    {value - pos.invested >= 0 ? "+" : "−"}
                    {usd(Math.abs(value - pos.invested))} · {pct(value / pos.invested - 1)} on {usd(pos.invested)} put in
                  </span>
                )}
                {!priced && (
                  <button type="button" className={s.textBtn} onClick={refresh}>
                    Refresh balances and prices
                  </button>
                )}
                {view.sellOnly && bal && (
                  <details className={s.breakdown}>
                    <summary>View token amounts</summary>
                    <dl className={s.rows}>
                      {lines
                        .filter((l) => l.raw > 0n)
                        .map((l) => (
                          <div className="trade-row" key={l.mint}>
                            <dt>{l.symbol}</dt>
                            <dd>{units(l.raw, decimalsOf(l.mint))}</dd>
                          </div>
                        ))}
                    </dl>
                  </details>
                )}
                {!view.sellOnly && (
                  <div className={`seg ${s.full}`} role="tablist" aria-label="Trade mode">
                    {(["invest", "sell"] as const).map((m) => (
                      <button
                        key={m}
                        role="tab"
                        aria-selected={mode === m}
                        className={mode === m ? "on" : ""}
                        onClick={() => setMode(m)}
                      >
                        {m === "invest" ? "Invest more" : "Sell"}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : view.sellOnly ? (
              <p>No holdings remaining.</p>
            ) : (
              <div>
                <h2 className={s.tradeTitle}>Invest in {view.name}</h2>
                <p className="lbl">
                  {view.rows.length} token{view.rows.length === 1 ? "" : "s"} · Each swap settles separately.
                </p>
              </div>
            )}

            {view.sellOnly || (owned && mode === "sell") ? (
              owned && bal ? (
                <SellPanel lines={lines} onSell={sell} />
              ) : null
            ) : (
              <>
                <div className={s.payRow}>
                  <span className="lbl">Pay with</span>
                  <div className="seg" role="radiogroup" aria-label="Pay with">
                    {(["SOL", "USDC"] as const).map((c) => (
                      <button
                        key={c}
                        role="radio"
                        aria-checked={pay === c}
                        className={pay === c ? "on" : ""}
                        onClick={() => {
                          setPay(c);
                          setError(null);
                        }}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="trade-amount" htmlFor="amt">
                    <span>$</span>
                    <input
                      id="amt"
                      inputMode="decimal"
                      autoComplete="off"
                      value={draft}
                      onChange={(e) => {
                        const t = e.target.value;
                        if (/^\d{0,10}(?:\.\d{0,2})?$/.test(t)) setDraft(t);
                        setError(null);
                      }}
                      aria-label="Amount in US dollars"
                    />
                  </label>
                  <div className={`chips free ${s.amounts}`} role="radiogroup" aria-label="Quick amount">
                    {AMOUNTS.map((a) => (
                      <button
                        key={a}
                        type="button"
                        role="radio"
                        className="chip"
                        aria-checked={amount === a}
                        onClick={() => setAmt(a)}
                      >
                        ${a}
                      </button>
                    ))}
                    {availUsd != null && availUsd >= 1 && (
                      <button
                        type="button"
                        role="radio"
                        className="chip"
                        aria-checked={amount === Math.floor(availUsd * 100) / 100}
                        onClick={() => setAmt(availUsd)}
                      >
                        Max
                      </button>
                    )}
                  </div>
                  {availNative && (
                    <div className={`lbl ${s.avail}`}>
                      {walletKind === "privy" && availUsd != null && availUsd < amount
                        ? installedWallets.length === 1
                          ? `Deposits from ${installedWallets[0].name} when you invest`
                          : "You'll add money when you invest"
                        : `Available: ${availNative}`}
                    </div>
                  )}
                </div>

                {view.custom && amountValid && (
                  <dl className={s.rows}>
                    {view.rows.map((r) => (
                      <div className="trade-row" key={r.mint}>
                        <dt>{r.symbol}</dt>
                        <dd>{usd(amount * r.weight)}</dd>
                      </div>
                    ))}
                    {view.sol > 0 && (
                      <div className="trade-row">
                        <dt>SOL</dt>
                        <dd>{usd(amount * view.sol)}</dd>
                      </div>
                    )}
                  </dl>
                )}
                <dl className={s.rows}>
                  <div className="trade-row">
                    <dt>You pay</dt>
                    <dd>
                      {usd(amount)} {pay}
                    </dd>
                  </div>
                  <div className="trade-row">
                    <dt>Swap cost, est.</dt>
                    <dd>{usd(amount * cost)}</dd>
                  </div>
                  <div className="trade-row">
                    <dt>Fees and rent, est.</dt>
                    <dd>{effectiveSolPrice ? `~${usd(networkFee)}` : "—"}</dd>
                  </div>
                  {!view.custom && (
                    <div className="trade-row">
                      <dt>{fundamental ? "Next rebalance" : "Picks refresh"}</dt>
                      <dd>
                        {fundamental
                          ? `${nextPick}, ${enrolled || (autoArmed && signerConfigured) ? "automatic" : "you confirm"}`
                          : "Every 15 minutes"}
                      </dd>
                    </div>
                  )}
                </dl>

                {isEquity && (
                  <div className={s.notice} role="note">
                    <b>Non-U.S. persons only · Token-2022 controls</b>
                    <p>
                      Holds BackedFi xStocks (Regulation S). Not offered or available to U.S. persons or restricted jurisdictions.
                      Mints retain issuer freeze authority, permanent delegate, and pause controls.
                    </p>
                  </div>
                )}
                <button
                  className="btn ink lg"
                  onClick={() => void buy(amount, pay)}
                  disabled={!amountValid || checking || missingSolPrice || !view.rows.length}
                >
                  {checking ? "Checking wallet…" : activeAddress ? `Invest ${usd(amount)}` : `Sign in and invest ${usd(amount)}`}
                </button>
                {missingSolPrice && (
                  <p className="lbl" role="status">
                    SOL price unavailable. Choose USDC or{" "}
                    <button type="button" className={s.textBtn} onClick={refresh}>
                      refresh prices
                    </button>
                    .
                  </p>
                )}
                {(error || (draft.trim() !== "" && !amountValid)) && (
                  <div className="alert" role="alert">
                    {error ?? "Enter at least $1.00."}
                  </div>
                )}
                <p className="trade-fine">
                  Tokens stay in your wallet. Swaps via Jupiter, no folio fee.
                  {firstBuy && " Crypto is volatile: only invest what you can afford to lose."}
                </p>
              </>
            )}
          </>
        )}
      </div>
      {!view.custom && !view.sellOnly && !locked && (
        <AutoRebalanceCard
          basketId={view.id}
          kind={view.kind}
          position={owned ? toAuto(pos) : null}
          preBuy={{ enabled: autoArmed, onToggle: setAutoArmed, interval: autoInterval, onInterval: setAutoInterval }}
        />
      )}
    </>
  );
}

const nextMonthStart = (iso: string) => {
  const d = new Date(iso + "T00:00:00Z");
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
};

function Running({ run, onDone, busy }: { busy: boolean; run: Run; onDone: () => void }) {
  const states = run.legs.map((l) => run.state[l.key]);
  const done = states.filter((st) => typeof st === "object").length;
  const okUsd = run.legs.reduce(
    (a, l) => {
      const st = run.state[l.key];
      return a + (typeof st === "object" && st.ok ? l.usd : 0);
    },
    states.some((st) => typeof st === "object" && st.ok) ? (run.keepSol?.usd ?? run.release?.usd ?? 0) : 0,
  );
  const finished = !busy && done === run.legs.length;
  const unsigned = finished && states.every((st) => typeof st === "object" && !st.ok && !st.uncertain);
  const verb = run.kind === "buy" ? "bought" : run.kind === "sell" ? "sold" : "moved";
  const signing = states.some((st) => st === "signing");
  const status = finished
    ? states.every((st) => typeof st === "object" && st.ok)
      ? "Complete"
      : "Review swaps"
    : signing
      ? "Confirm in wallet"
      : run.kind === "buy"
        ? "Buying"
        : run.kind === "sell"
          ? "Selling"
          : "Rebalancing";
  return (
    <div className={s.run} aria-live="polite">
      <div className={s.runHead}>
        <span className="lbl">{status}</span>
        <span className="small num dim">
          {done}/{run.legs.length}
        </span>
      </div>
      {!run.unpriced && (
        <div className={s.runTotal}>
          <span className={s.posValue}>{usd(okUsd)}</span>
          <span className="small num dim">
            of {usd(run.total)} {verb}
          </span>
        </div>
      )}
      <div className={s.progress}>
        <i style={{ transform: `scaleX(${run.legs.length ? done / run.legs.length : 1})` }} />
      </div>
      <ul className="run-list">
        {run.legs.map((l) => {
          const st = run.state[l.key];
          const failed = typeof st === "object" && !st.ok;
          const ok = typeof st === "object" && st.ok;
          return (
            <li key={l.key} className={s.runItem}>
              <div className={s.runLine}>
                <span
                  className={`run-st ${ok ? "run-ok" : failed ? "run-bad" : "run-wait"}`}
                  aria-label={ok ? "done" : failed ? "failed" : "pending"}
                >
                  {ok ? <Check size={11} strokeWidth={3} /> : failed ? "!" : ""}
                </span>
                {ok ? (
                  <a className={s.tx} href={`https://solscan.io/tx/${st.signature}`} target="_blank" rel="noreferrer">
                    {l.label} <ArrowUpRight size={12} aria-hidden />
                  </a>
                ) : (
                  <b className={s.legLabel}>{l.label}</b>
                )}
                {!run.unpriced && <span className="run-v">{usd(l.usd)}</span>}
              </div>
              {failed && (
                <div className={s.legErr}>
                  {st.error}
                  {st.signature && (
                    <>
                      {" "}
                      <a className={s.tx} href={`https://solscan.io/tx/${st.signature}`} target="_blank" rel="noreferrer">
                        Check Solscan
                      </a>
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {finished ? (
        <button className="btn ink lg wide" onClick={onDone}>
          {unsigned ? "Back to order" : "Done"}
        </button>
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
  const held = lines
    .filter((l) => l.raw > 0n)
    .map((l) => `${l.mint}:${l.raw}`)
    .join(",");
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
            const raw = (BigInt(r) * BigInt(fraction * 100)) / 100n;
            if (mint === out || !raw) return Promise.resolve(Number(raw));
            const leg = { key: mint, inputMint: mint, outputMint: out, amount: raw.toString() };
            return order(leg, undefined, ac.signal)
              .then((o) => {
                checkQuote(o, leg);
                return Number(o.outAmount);
              })
              .catch(() => NaN);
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
      <div className={`chips ${s.thirds}`} role="radiogroup" aria-label="How much">
        {[0.25, 0.5, 1].map((f) => (
          <button key={f} type="button" role="radio" className="chip" aria-checked={fraction === f} onClick={() => setFraction(f)}>
            {f * 100}%
          </button>
        ))}
      </div>
      <div className={s.quote}>
        <span className="lbl">You receive</span>
        <span className={s.quoteV}>
          {quote == null ? "…" : !Number.isFinite(quote) ? "Quote unavailable" : `~${quote.toFixed(to === "SOL" ? 3 : 2)} ${to}`}
        </span>
      </div>
      <div className={s.fees}>
        <div className="trade-row">
          <span>Folio fee</span>
          <span>0%</span>
        </div>
        <div className="trade-row">
          <span>Route</span>
          <span>Jupiter</span>
        </div>
      </div>
      <button
        className="btn ink lg wide"
        disabled={quote == null || !Number.isFinite(quote) || quote <= 0}
        onClick={() => onSell(fraction, to)}
      >
        {fraction === 1 ? "Sell all" : `Sell ${fraction * 100}%`}
      </button>
      <p className="trade-fine">Jupiter quotes can change before you sign.</p>
    </>
  );
}

const shortAddr = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

function units(raw: bigint, decimals: number) {
  if (!decimals) return String(raw);
  const digits = String(raw).padStart(decimals + 1, "0");
  return (digits.slice(0, -decimals) + "." + digits.slice(-decimals)).replace(/0+$/, "").replace(/\.$/, "");
}

function fmtDeposit(needSol: bigint, needUsdc: bigint): string {
  const parts: string[] = [];
  if (needUsdc > 0n) parts.push(`${units(needUsdc, 6)} USDC`);
  if (needSol > 0n) parts.push(`${units(needSol, 9)} SOL`);
  return parts.join(" + ");
}

function FundPanel({
  fund,
  autoArmed,
  wallets,
  onDeposit,
  onManual,
  onCancel,
}: {
  fund: PendingFund;
  autoArmed: boolean;
  wallets: InstalledWallet[];
  onDeposit: (walletName: string) => void;
  onManual: () => void;
  onCancel: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const amountText = fmtDeposit(fund.needSol, fund.needUsdc);
  const busy = fund.status === "signing";

  const copyAddr = async () => {
    try {
      await navigator.clipboard.writeText(fund.signer.owner);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
      toast.success("Address copied");
    } catch {
      toast.error("Couldn't copy address");
    }
  };

  return (
    <div className={s.run}>
      <div className={s.runHead}>
        <span className="lbl">Invest {usd(fund.plan.total)}</span>
        <button type="button" className={s.textBtn} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>

      <ol className={s.flowSteps} aria-label="Steps">
        <li className={s.flowActive}>1. Deposit</li>
        <li>2. Buy</li>
        {autoArmed && <li>3. Auto-rebalance</li>}
      </ol>

      <div className={s.fundBox}>
        <span className="lbl">Amount needed</span>
        <span className={s.fundAmt}>{amountText}</span>
        <span className="small dim">For your {usd(fund.plan.total)} order and fee reserve. Buying starts once funds arrive.</span>
      </div>

      {busy ? (
        <div className={s.fundBusy}>
          <Loader2 size={16} className={s.spin} aria-hidden />
          <span>
            Approve {amountText} in {fund.busyWallet ?? "wallet"}…
          </span>
        </div>
      ) : fund.status === "pick" && wallets.length > 0 ? (
        <div className={s.fundActions}>
          {wallets.map((w) => (
            <button key={w.name} type="button" className="btn ink lg wide" onClick={() => onDeposit(w.name)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={w.icon} alt="" width={18} height={18} />
              Deposit with {w.name}
            </button>
          ))}
          <button type="button" className={s.textBtn} onClick={onManual}>
            Send from another wallet or exchange
          </button>
        </div>
      ) : (
        <div className={s.fundActions}>
          <button type="button" className={s.addrBox} onClick={copyAddr}>
            <span className="num">{shortAddr(fund.signer.owner)}</span>
            <span className={s.addrCopy}>
              {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
              {copied ? "Copied" : "Copy"}
            </span>
          </button>
          <div className={s.fundWait}>
            <Loader2 size={14} className={s.spin} aria-hidden />
            <span>
              {fund.busyWallet
                ? "Checking your deposit. No further transfer needed."
                : "Waiting for your deposit. This order expires in 5 minutes."}
            </span>
          </div>
        </div>
      )}

      {fund.error && (
        <div className="alert" role="alert">
          {fund.error}
        </div>
      )}
    </div>
  );
}
