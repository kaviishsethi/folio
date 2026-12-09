"use client";
import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { BasketView } from "@/server/live";
import type { TokenMeta } from "@/data/schema";
import { BasketChart } from "./BasketChart";
import { Sheet } from "./Sheet";
import { useEnsureWallet, type Signer } from "./Wallet";
import { pct, usd, weightPct, monthName, shortDate } from "@/lib/format";
import { addRaw, subRaw, useLastWallet, usePositions, type Position } from "@/lib/positions";
import { SOL_MINT, SOL_RESERVE_LAMPORTS, USDC_MINT, balances, order, runLegs, type Balances, type Leg, type LegResult } from "@/lib/swaps";

type Meta = Record<string, TokenMeta>;
type Props = { view: Omit<BasketView, "series"> & { series: BasketView["series"] }; solPrice: number; meta: Meta };
type LegState = "idle" | "signing" | "sending" | LegResult;
type Run = { kind: "buy" | "update" | "sell"; legs: (Leg & { label: string; usd: number })[]; state: Record<string, LegState>; total: number };

const AMOUNTS = [10, 25, 50, 100];
const LAMPORTS = 1e9;
const NEW_ACCOUNT_LAMPORTS = 2_039_280; // rent deposit for a new token account
const TX_LAMPORTS = 10_000; // signature + priority, per swap

export function BasketScreen({ view, solPrice, meta }: Props) {
  const { publicKey } = useWallet();
  const results = useRef<Record<string, LegResult>>({});
  const ensure = useEnsureWallet();
  const stored = useLastWallet();
  const wallet = publicKey?.toBase58() ?? stored;
  const { book, update } = usePositions(wallet);
  const pos = book[view.id];

  const [pay, setPay] = useState<"SOL" | "USDC">("SOL");
  const [amount, setAmount] = useState(50);
  const [adding, setAdding] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bal, setBal] = useState<Balances | null>(null);
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [later, setLater] = useState(false);
  const [sellOpen, setSellOpen] = useState(false);

  const byMint = useMemo(() => {
    const m: Record<string, TokenMeta & { id: string }> = { [SOL_MINT]: { id: "solana", symbol: "SOL", name: "Solana", mint: SOL_MINT, decimals: 9, image: null } };
    for (const [id, t] of Object.entries(meta)) m[t.mint] = { ...t, id };
    return m;
  }, [meta]);

  // Wallet balances and prices for what this basket holds; refetched after every action.
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  const priceIds = useMemo(() => {
    const ids = new Set(["solana", ...view.rows.map((r) => r.id)]);
    for (const mint of Object.keys(pos?.amounts ?? {})) if (byMint[mint]) ids.add(byMint[mint].id);
    return [...ids].sort().join(",");
  }, [view.rows, pos?.amounts, byMint]);
  useEffect(() => {
    if (!wallet) return;
    let live = true;
    balances(wallet).then((b) => live && setBal(b)).catch(() => {});
    fetch(`/api/prices?ids=${priceIds}`).then((r) => r.json()).then((p) => live && setPrices(p)).catch(() => {});
    return () => {
      live = false;
    };
  }, [wallet, priceIds, tick]);

  // ---- Valuation of what this basket holds in the wallet ----
  const priceOf = (mint: string) => (mint === SOL_MINT ? (prices.solana ?? solPrice) : prices[byMint[mint]?.id] ?? view.rows.find((r) => r.mint === mint)?.price ?? 0);
  const decimalsOf = (mint: string) => bal?.tokens[mint]?.decimals ?? byMint[mint]?.decimals ?? 6;
  const heldRaw = (mint: string) => {
    const mine = BigInt(pos?.amounts[mint] ?? "0");
    const inWallet = mint === SOL_MINT ? BigInt(bal?.sol ?? 0) : bal ? BigInt(bal.tokens[mint]?.amount ?? "0") : mine;
    return mine < inWallet ? mine : inWallet;
  };
  const lines = Object.keys(pos?.amounts ?? {}).map((mint) => {
    const raw = heldRaw(mint);
    const value = (Number(raw) / 10 ** decimalsOf(mint)) * priceOf(mint);
    return { mint, raw, value, symbol: byMint[mint]?.symbol ?? mint.slice(0, 4), name: byMint[mint]?.name ?? "" };
  });
  const value = lines.reduce((a, l) => a + l.value, 0);
  const owned = !!pos && lines.some((l) => l.raw > 0n);

  // ---- Monthly update: what changes if the holdings follow this month's picks ----
  const updatePlan = useMemo(() => {
    if (!pos || pos.month >= view.month || value <= 0) return null;
    const target = new Map(view.rows.map((r) => [r.mint, r.weight]));
    if (view.sol > 0) target.set(SOL_MINT, (target.get(SOL_MINT) ?? 0) + view.sol);
    const mints = new Set([...target.keys(), ...lines.map((l) => l.mint)]);
    const excess: { mint: string; usd: number }[] = [];
    const deficit: { mint: string; usd: number }[] = [];
    const changes: { sign: "+" | "−" | ""; text: string; why: string }[] = [];
    for (const mint of mints) {
      const cur = lines.find((l) => l.mint === mint)?.value ?? 0;
      const tgt = (target.get(mint) ?? 0) * value;
      const d = tgt - cur;
      if (d > 0.5) deficit.push({ mint, usd: d });
      if (d < -0.5) excess.push({ mint, usd: -d });
      const row = view.rows.find((r) => r.mint === mint);
      const sym = byMint[mint]?.symbol ?? "?";
      const short = (r: string) => r.split(" · ")[0];
      if (cur < 0.01 && row) changes.push({ sign: "+", text: `${sym} ${weightPct(row.weight)}`, why: short(row.receipt) });
      else if (!row && mint !== SOL_MINT && cur >= 0.01) {
        const o = view.out.find((x) => meta[x.id]?.mint === mint);
        const why = o?.receipt.includes("out of the top") ? `${short(o.receipt)} · not top ${view.rows.length}` : (o?.receipt ?? "not in the top picks");
        changes.push({ sign: "−", text: sym, why });
      } else if (row && Math.abs(cur / value - row.weight) >= 0.02) {
        changes.push({ sign: "", text: `${sym} ${weightPct(cur / value)}→${weightPct(row.weight)}`, why: short(row.receipt) });
      }
    }
    excess.sort((a, b) => b.usd - a.usd);
    deficit.sort((a, b) => b.usd - a.usd);
    const legs: Run["legs"] = [];
    for (const e of excess) {
      for (const d of deficit) {
        const x = Math.min(e.usd, d.usd);
        if (x < 0.5) continue;
        const p = priceOf(e.mint);
        const raw = BigInt(Math.floor((x / p) * 10 ** decimalsOf(e.mint)));
        const capped = raw > heldRaw(e.mint) ? heldRaw(e.mint) : raw;
        if (capped <= 0n) continue;
        legs.push({ key: `${e.mint}>${d.mint}`, inputMint: e.mint, outputMint: d.mint, amount: capped.toString(), label: `${byMint[e.mint]?.symbol} → ${byMint[d.mint]?.symbol}`, usd: x });
        e.usd -= x;
        d.usd -= x;
      }
    }
    return { changes, legs, swapUsd: legs.reduce((a, l) => a + l.usd, 0) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos, view, value, bal, prices]);

  // ---- Actions ----
  const onLeg = (key: string, r: LegState) => setRun((cur) => (cur ? { ...cur, state: { ...cur.state, [key]: r } } : cur));

  /** Run all legs of `r`, or only the leg `only` (a retry). */
  const execute = async (r: Run, { owner, signAll }: Signer, only?: string) => {
    if (!signAll) {
      setError("This wallet cannot sign several swaps at once. Try Phantom, Solflare or Backpack.");
      return;
    }
    const legs = only ? r.legs.filter((l) => l.key === only) : r.legs;
    if (only) onLeg(only, "idle");
    else {
      results.current = {};
      setRun(r);
    }
    const landed: Record<string, LegResult> = {};
    await runLegs(legs, owner, signAll, (key, s) => {
      if (typeof s === "object") landed[key] = results.current[key] = s;
      onLeg(key, s);
    });
    // Book what actually landed.
    update(view.id, (p) => {
      const next: Position = p ? { ...p, amounts: { ...p.amounts } } : { month: view.month, amounts: {}, invested: 0 };
      for (const leg of legs) {
        const res = landed[leg.key];
        if (!res?.ok) continue;
        if (r.kind !== "buy") next.amounts[leg.inputMint] = subRaw(next.amounts[leg.inputMint], res.inAmount);
        if (r.kind !== "sell") next.amounts[leg.outputMint] = addRaw(next.amounts[leg.outputMint], res.outAmount);
        if (r.kind === "buy") next.invested += leg.usd;
      }
      const allOk = r.legs.every((l) => results.current[l.key]?.ok);
      if (r.kind === "update" && allOk) next.month = view.month;
      if (r.kind === "buy" && !p) next.month = view.month;
      if (r.kind === "sell") {
        const soldUsd = legs.filter((l) => landed[l.key]?.ok).reduce((a, l) => a + l.usd, 0);
        next.invested = Math.max(0, next.invested * (1 - (value > 0 ? soldUsd / value : 0)));
      }
      return next;
    });
    refresh();
  };

  const buy = async () => {
    setError(null);
    const signer = await ensure();
    if (!signer) return;
    const b = await balances(signer.owner).catch(() => null);
    const inputMint = pay === "SOL" ? SOL_MINT : USDC_MINT;
    const unit = pay === "SOL" ? LAMPORTS / solPrice : 1e6; // raw units per $1
    const needed = Math.round(amount * unit);
    if (b) {
      const have = pay === "SOL" ? b.sol - SOL_RESERVE_LAMPORTS : Number(b.tokens[USDC_MINT]?.amount ?? 0);
      if (have < needed) {
        const haveUsd = Math.max(0, have / unit);
        setError(`You have ${usd(haveUsd)} in ${pay}${pay === "SOL" ? " after keeping 0.02 SOL for fees" : ""}. Pick a smaller amount or add ${pay}.`);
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
    setAdding(false);
    await execute({ kind: "buy", legs, state: Object.fromEntries(legs.map((l) => [l.key, "idle"])), total: amount }, signer);
  };

  const applyUpdate = async () => {
    const signer = await ensure();
    if (!signer || !updatePlan) return;
    if (updatePlan.legs.length === 0) {
      update(view.id, (p) => (p ? { ...p, month: view.month } : p));
      return;
    }
    await execute({ kind: "update", legs: updatePlan.legs, state: Object.fromEntries(updatePlan.legs.map((l) => [l.key, "idle"])), total: updatePlan.swapUsd }, signer);
  };

  const sell = async (fraction: number, to: "SOL" | "USDC") => {
    const signer = await ensure();
    if (!signer) return;
    const out = to === "SOL" ? SOL_MINT : USDC_MINT;
    const legs: Run["legs"] = lines
      .filter((l) => l.mint !== out && l.raw > 0n)
      .map((l) => {
        const raw = fraction >= 1 ? l.raw : (l.raw * BigInt(Math.round(fraction * 1000))) / 1000n;
        return { key: l.mint, inputMint: l.mint, outputMint: out, amount: raw.toString(), label: l.symbol, usd: l.value * fraction };
      })
      .filter((l) => l.amount !== "0");
    setSellOpen(false);
    await execute({ kind: "sell", legs, state: Object.fromEntries(legs.map((l) => [l.key, "idle"])), total: value * fraction }, signer);
  };

  const retry = async (key: string) => {
    const signer = await ensure();
    if (run && signer) await execute(run, signer, key);
  };

  // ---- Fees shown before Buy ----
  const newAccounts = view.rows.filter((r) => !bal || !bal.tokens[r.mint]).length;
  const networkFee = ((view.rows.length * TX_LAMPORTS + newAccounts * NEW_ACCOUNT_LAMPORTS) / LAMPORTS) * solPrice;
  const firstBuy = Object.keys(book).length === 0;

  // ---- Render ----
  if (run) return <Running view={view} run={run} onRetry={retry} onDone={() => setRun(null)} />;

  return (
    <div className="screen">
      <Header />
      <div className="p">
        <h1>{view.name}</h1>
        {owned ? (
          <div className="ret-line">
            <span className="big">{usd(value)}</span>
            {pos && pos.invested > 0 && <span className={`mono small ${value >= pos.invested ? "up" : "dn"}`}>{pct(value / pos.invested - 1)}</span>}
          </div>
        ) : (
          <BasketChart series={view.series} liveFrom={view.liveFrom} />
        )}
      </div>

      {owned && updatePlan && !later && updatePlan.changes.length > 0 && (
        <section className="upd" aria-label="Monthly update">
          <div className="upd-h">
            <b>{monthName(view.month)} update</b>
            <span className="mono small dim">{shortDate(view.month)}</span>
          </div>
          {updatePlan.changes.map((c) => (
            <div className="l" key={c.text}>
              <span>
                {c.sign && <b className={c.sign === "+" ? "up" : "dn"}>{c.sign}</b>} {c.text}
              </span>
              <span>{c.why}</span>
            </div>
          ))}
          <div className="act">
            <button className="btn" onClick={() => setLater(true)}>Later</button>
            <button className="btn pri grow2" onClick={applyUpdate}>
              Apply · swaps {usd(updatePlan.swapUsd)}
            </button>
          </div>
        </section>
      )}

      <section className="rc" aria-label="Holdings">
        {owned
          ? lines
              .filter((l) => l.value >= 0.005)
              .sort((a, b) => b.value - a.value)
              .map((l) => (
                <div className="ln" key={l.mint}>
                  <b>{l.name || l.symbol}</b>
                  <span className="d" />
                  <span className="w">{usd(l.value)}</span>
                </div>
              ))
          : view.rows.map((r) => (
              <div key={r.mint}>
                <div className="ln">
                  <b>{r.name}</b>
                  <span className="d" />
                  <span className="w">{weightPct(r.weight)}</span>
                </div>
                <div className="why">{r.symbol} · {r.receipt}</div>
              </div>
            ))}
        {!owned && view.sol > 0.005 && (
          <div className="ln">
            <b>SOL (cap leftover)</b>
            <span className="d" />
            <span className="w">{weightPct(view.sol)}</span>
          </div>
        )}
      </section>
      {!owned && (
        <div className="foot">
          <span>{monthName(view.month)} picks · max 25% each</span>
          <Link href={`/proof#${view.id}`}>Formula ↗</Link>
        </div>
      )}
      <div className="foot attr">
        <span>
          Prices and holders: <a href="https://www.coingecko.com" target="_blank" rel="noreferrer">CoinGecko</a> · revenue: <a href="https://defillama.com" target="_blank" rel="noreferrer">DefiLlama</a>
        </span>
      </div>

      <div className="buy">
        {owned && !adding ? (
          <div className="act">
            <button className="btn" onClick={() => setAdding(true)}>Add money</button>
            <button className="btn ink" onClick={() => setSellOpen(true)}>Sell</button>
          </div>
        ) : (
          <>
            <div className="pay">
              <span>Pay with</span>
              <div className="tg" role="radiogroup" aria-label="Pay with">
                {(["SOL", "USDC"] as const).map((c) => (
                  <button key={c} role="radio" aria-checked={pay === c} className={pay === c ? "on" : ""} onClick={() => setPay(c)}>
                    {c}
                  </button>
                ))}
              </div>
            </div>
            <div className="chips" role="radiogroup" aria-label="Amount">
              {AMOUNTS.map((a) => (
                <button key={a} role="radio" aria-checked={amount === a} className={amount === a ? "on" : ""} onClick={() => setAmount(a)}>
                  ${a}
                </button>
              ))}
            </div>
            <button className="cta" onClick={buy}>Buy ${amount}</button>
            {error && <div className="err" role="alert">{error}</div>}
            <div className="fine">~{usd(networkFee)} network fees · 1 wallet popup</div>
            {firstBuy && <div className="fine">Crypto can lose most of its value fast. Only buy what you can afford to lose.</div>}
          </>
        )}
      </div>

      <SellSheet open={sellOpen} onClose={() => setSellOpen(false)} lines={lines} onSell={sell} />
    </div>
  );
}

function Header() {
  return (
    <div className="back-row">
      <Link href="/" className="back" aria-label="Back to baskets">←</Link>
    </div>
  );
}

function Running({ view, run, onRetry, onDone }: { view: { name: string }; run: Run; onRetry: (k: string) => void; onDone: () => void }) {
  const states = run.legs.map((l) => run.state[l.key]);
  const done = states.filter((s) => typeof s === "object").length;
  const okUsd = run.legs.reduce((a, l) => {
    const s = run.state[l.key];
    return a + (typeof s === "object" && s.ok ? l.usd : 0);
  }, 0);
  const finished = done === run.legs.length;
  const verb = run.kind === "buy" ? "bought" : run.kind === "sell" ? "sold" : "moved";
  const signing = states.some((s) => s === "signing");
  return (
    <div className="screen">
      <Header />
      <div className="p">
        <h1>{view.name}</h1>
        <div className="ret-line">
          <span className="big">{usd(okUsd)}</span>
          <span className="mono small dim">of {usd(run.total)} {verb}</span>
        </div>
      </div>
      <section className="rc" aria-live="polite">
        {run.legs.map((l) => {
          const s = run.state[l.key];
          const failed = typeof s === "object" && !s.ok;
          const ok = typeof s === "object" && s.ok;
          return (
            <div key={l.key}>
              <div className="ln">
                <span className={`st ${ok ? "ok" : failed ? "bad" : "wait"}`} aria-label={ok ? "done" : failed ? "failed" : "pending"}>
                  {ok ? "✓" : failed ? "!" : ""}
                </span>
                {ok ? (
                  <a className="tx" href={`https://solscan.io/tx/${s.signature}`} target="_blank" rel="noreferrer">{l.label}</a>
                ) : (
                  <b>{l.label}</b>
                )}
                {failed ? (
                  <button className="retry" onClick={() => onRetry(l.key)}>Retry</button>
                ) : (
                  <span className="d" />
                )}
                <span className="w">{usd(l.usd)}</span>
              </div>
              {failed && <div className="why indent">{s.error}. {run.kind === "buy" ? `${usd(l.usd)} is still in your wallet.` : "Nothing moved."}</div>}
            </div>
          );
        })}
      </section>
      <div className="buy">
        {finished ? (
          <button className="cta" onClick={onDone}>Done</button>
        ) : (
          <div className="cta busy">
            {signing ? "Confirm in your wallet" : run.kind === "buy" ? "Buying" : run.kind === "sell" ? "Selling" : "Updating"}
            <span className="bar"><i style={{ width: `${(done / run.legs.length) * 100}%` }} /></span>
            {done}/{run.legs.length}
          </div>
        )}
        <div className="fine">Each finished row links to Solscan</div>
      </div>
    </div>
  );
}

function SellSheet({
  open, onClose, lines, onSell,
}: {
  open: boolean;
  onClose: () => void;
  lines: { mint: string; raw: bigint; value: number }[];
  onSell: (fraction: number, to: "SOL" | "USDC") => void;
}) {
  const [to, setTo] = useState<"SOL" | "USDC">("SOL");
  const [fraction, setFraction] = useState(1);
  const [quoted, setQuoted] = useState<{ key: string; value: number } | null>(null);
  const qkey = `${to}:${fraction}`;
  const quote = quoted?.key === qkey ? quoted.value : null;
  useEffect(() => {
    if (!open) return;
    let live = true;
    const out = to === "SOL" ? SOL_MINT : USDC_MINT;
    Promise.all(
      lines
        .filter((l) => l.raw > 0n)
        .map((l) => {
          if (l.mint === out) return Promise.resolve(Number(l.raw) * fraction);
          const raw = fraction >= 1 ? l.raw : (l.raw * BigInt(Math.round(fraction * 1000))) / 1000n;
          return order({ key: l.mint, inputMint: l.mint, outputMint: out, amount: raw.toString() }).then((o) => Number(o.outAmount ?? 0)).catch(() => 0);
        }),
    ).then((outs) => live && setQuoted({ key: `${to}:${fraction}`, value: outs.reduce((a, b) => a + b, 0) / (to === "SOL" ? 1e9 : 1e6) }));
    return () => {
      live = false;
    };
  }, [open, to, fraction, lines]);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={
        <div className="pay">
          <b className="sheet-h">Sell</b>
          <div className="tg" role="radiogroup" aria-label="Paid out in">
            {(["SOL", "USDC"] as const).map((c) => (
              <button key={c} role="radio" aria-checked={to === c} className={to === c ? "on" : ""} onClick={() => setTo(c)}>
                to {c}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="chips" role="radiogroup" aria-label="How much">
        {[0.25, 0.5, 1].map((f) => (
          <button key={f} role="radio" aria-checked={fraction === f} className={fraction === f ? "on" : ""} onClick={() => setFraction(f)}>
            {f === 1 ? "All" : `${f * 100}%`}
          </button>
        ))}
      </div>
      <div className="kv">
        <span className="dim">You get</span>
        <span className="mono kv-v">{quote == null ? "…" : `${quote.toFixed(to === "SOL" ? 3 : 2)} ${to}`}</span>
      </div>
      <button className="cta" onClick={() => onSell(fraction, to)}>
        {fraction === 1 ? "Sell all" : `Sell ${fraction * 100}%`}
      </button>
      <div className="fine">1 wallet popup</div>
    </Sheet>
  );
}
