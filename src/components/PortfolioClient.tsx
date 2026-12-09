"use client";
import Image from "next/image";
import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import { ArrowRight, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { TokenMeta } from "@/data/schema";
import { FolioMark } from "./Logo";
import { TokenAvatar } from "./TokenAvatar";
import { useFolioAuth } from "./Wallet";
import { AutoRebalanceOverview } from "./AutoRebalanceCard";
import { useLastWallet, usePositions } from "@/lib/positions";
import { USDC_MINT, buildMintIndex, planRebalance, shortAddr, valueHoldings, type WalletBalances } from "@/lib/rebalance-plan";
import { balances } from "@/lib/swaps";
import { pct, usd } from "@/lib/format";
import s from "./Portfolio.module.css";

export type PortfolioBasket = {
  id: string;
  name: string;
  subtitle: string;
  kind: "fundamental" | "strategy";
  group: "signal" | "sector" | null;
  cadence: string;
  month: string;
  sol: number;
  rows: { mint: string; weight: number }[];
};

type Props = { baskets: PortfolioBasket[]; tokens: Record<string, TokenMeta>; solPrice: number };

const SWATCHES = ["#2355FF", "#0B0D12", "#7C95FF", "#565C69", "#B4C3FF", "#8A909C", "#1E7B52", "#C9CED6"];
const OTHER = "#E3E6EA";
const category = (b: PortfolioBasket) => (b.kind === "fundamental" ? "Fundamental" : b.group === "sector" ? "Sector" : "Live signal");

export function PortfolioClient({ baskets, tokens, solPrice }: Props) {
  const { connecting } = useWallet();
  const { activeAddress, walletKind, privyConfigured, login } = useFolioAuth();
  const stored = useLastWallet();
  const wallet = activeAddress ?? stored;
  const connected = !!activeAddress;
  const autoRefs = useMemo(() => baskets.map((b) => ({ id: b.id, name: b.name, kind: b.kind })), [baskets]);
  const { book } = usePositions(wallet);

  const byMint = useMemo(
    () => buildMintIndex({ saved: Object.values(book).flatMap((p) => (p.meta ? [p.meta] : [])), tokens }),
    [tokens, book],
  );

  // Wallet balances and live prices for every mint the book references.
  const [balState, setBalState] = useState<{ owner: string; data: WalletBalances } | null>(null);
  const bal = balState && wallet && balState.owner === wallet ? balState.data : null;
  const [prices, setPrices] = useState<Record<string, number> | null>(null);
  const [tick, setTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const priceIds = useMemo(() => {
    const ids = new Set(["solana"]);
    for (const p of Object.values(book)) for (const mint of Object.keys(p.amounts)) if (byMint[mint]) ids.add(byMint[mint].id);
    return [...ids].sort().join(",");
  }, [book, byMint]);

  useEffect(() => {
    if (!wallet) return;
    const ac = new AbortController();
    Promise.allSettled([
      balances(wallet, ac.signal).then((data) => setBalState({ owner: wallet, data })),
      fetch(`/api/prices?ids=${priceIds}`, { signal: ac.signal })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((p: Record<string, number>) => setPrices(p)),
    ]).finally(() => {
      if (!ac.signal.aborted) setLoading(false);
    });
    return () => ac.abort();
  }, [wallet, priceIds, tick]);

  // ---- Valuation: each basket's amount clamped to what the wallet still holds ----
  const held = baskets.flatMap((b) => {
    const pos = book[b.id];
    if (!pos) return [];
    const v = valueHoldings({ amounts: pos.amounts, byMint, prices, solPrice, bal });
    if (!v.owned) return [];
    const ready = planRebalance({
      kind: b.kind,
      basketMonth: b.month,
      positionMonth: pos.month,
      rows: b.rows,
      solWeight: b.sol,
      lines: v.lines,
      value: v.value,
      byMint,
      priceOf: v.priceOf,
      decimalsOf: v.decimalsOf,
      gateFundamentalMonth: true,
    }).needsRebalance;
    return [{ b, pos, lines: v.lines, value: v.value, ready }];
  });

  const priced = prices != null;
  const total = held.reduce((a, h) => a + h.value, 0);
  const invested = held.reduce((a, h) => a + h.pos.invested, 0);
  const pnl = total - invested;
  const updates = held.filter((h) => h.ready).length;

  const byToken = new Map<string, number>();
  for (const h of held) for (const l of h.lines) if (l.value > 0) byToken.set(l.mint, (byToken.get(l.mint) ?? 0) + l.value);
  const exposure = [...byToken.entries()].map(([mint, value]) => ({ mint, value, meta: byMint[mint] })).sort((a, b) => b.value - a.value);

  // ---- Disconnected: nothing connected or remembered on this device ----
  if (!wallet) {
    return (
      <div className={`wrap ${s.page}`}>
        <section className={`pf-empty ${s.empty}`} aria-labelledby="pf-empty-h">
          <FolioMark size={40} variant="tile" />
          <h1 id="pf-empty-h" className={s.emptyH}>Portfolio</h1>
          <p>Track your baskets, token exposure, and rebalances.</p>
          <div className={s.emptyActions}>
            <button type="button" className="btn ink lg" onClick={login} disabled={connecting}>
              {connecting ? "Connecting…" : privyConfigured ? "Sign in" : "Connect wallet"}
            </button>
            <Link href="/" className="btn ghost lg">Browse baskets</Link>
          </div>
        </section>
      </div>
    );
  }

  const refreshBtn = (
    <button type="button" className={`icon-btn ${s.refresh}`} onClick={() => {
        setLoading(true);
        setTick((t) => t + 1);
      }} aria-label="Refresh balances and prices" disabled={loading}>
      <RefreshCw size={16} strokeWidth={2} aria-hidden className={loading ? s.spin : undefined} />
    </button>
  );

  // ---- Connected, no baskets held ----
  if (held.length === 0) {
    const usdc = bal?.tokens[USDC_MINT];
    return (
      <div className={`wrap ${s.page}`}>
        <section className={`pf-empty ${s.empty}`} aria-labelledby="pf-none-h">
          <span className={`mono ${s.addr}`}>
            <span className={s.addrDot} data-on={connected} aria-hidden />
            {shortAddr(wallet)}
          </span>
          {bal && (
            <dl className={s.balances}>
              <div><dt className="lbl">SOL</dt><dd className="mono">{(bal.sol / 1e9).toLocaleString("en-US", { maximumFractionDigits: 4 })}</dd></div>
              <div><dt className="lbl">USDC</dt><dd className="mono">{usdc ? usd(Number(usdc.amount) / 10 ** usdc.decimals) : "$0.00"}</dd></div>
            </dl>
          )}
          <h1 id="pf-none-h" className={s.emptyH}>No baskets yet</h1>
          <p>Invest in a basket to track value and returns here.</p>
          <div className={s.emptyActions}>
            <Link href="/" className="btn ink lg">
              Explore baskets <ArrowRight size={16} aria-hidden />
            </Link>
          </div>
        </section>
        {walletKind === "privy" && <AutoRebalanceOverview baskets={autoRefs} />}
      </div>
    );
  }

  // ---- Active portfolio ----
  const money = (x: number) => (priced ? usd(x) : "—");
  return (
    <div className={`wrap ${s.page}`}>
      <header className={s.head}>
        <h1>Portfolio</h1>
        <span className={`mono ${s.addr}`} title={connected ? wallet : `${wallet} · not connected`}>
          <span className={s.addrDot} data-on={connected} aria-hidden />
          {shortAddr(wallet)}
        </span>
        {refreshBtn}
      </header>

      <section className={s.metrics} aria-label="Summary">
        <div className={s.metric}>
          <span className="lbl">Value</span>
          <span className={`mono ${s.metricBig}`}>{money(total)}</span>
        </div>
        <div className={s.metric}>
          <span className="lbl">P&amp;L</span>
          <span className={s.metricRow}>
            <span className={`mono ${s.metricV} ${priced && invested > 0 ? (pnl >= 0 ? "pos" : "neg") : ""}`}>
              {priced && invested > 0 ? `${pnl >= 0 ? "+" : "−"}${usd(Math.abs(pnl))}` : "—"}
            </span>
            {priced && invested > 0 && <span className={`badge ${pnl >= 0 ? "pos" : "neg"}`}>{pct(total / invested - 1)}</span>}
          </span>
        </div>
        <div className={s.metric}>
          <span className="lbl">Baskets</span>
          <span className={`mono ${s.metricV}`}>
            {held.length} <span className="muted">of {baskets.length}</span>
          </span>
        </div>
        <div className={s.metric}>
          <span className="lbl">Status</span>
          <span className={s.metricRow}>
            {updates === 0 ? (
              <span className="badge pos">Up to date</span>
            ) : (
              <span className="badge cobalt">
                {updates} ready
              </span>
            )}
          </span>
        </div>
      </section>

      <section className={`card card-pad ${s.section}`} aria-labelledby="pf-exp-h">
        <div className={s.sectionH}>
          <h2 id="pf-exp-h">Token exposure</h2>
          <span className="mono small muted">{exposure.length} tokens · {held.length} basket{held.length === 1 ? "" : "s"}</span>
        </div>
        {priced && total > 0 ? (
          <>
            <div className="alloc-bar" role="img" aria-label="Allocation by token">
              {exposure.map((e, i) => (
                <span key={e.mint} style={{ flexGrow: e.value, background: SWATCHES[i] ?? OTHER }} title={`${e.meta?.symbol ?? shortAddr(e.mint)} ${((e.value / total) * 100).toFixed(1)}%`} />
              ))}
            </div>
            <ul className={s.expGrid}>
              {exposure.map((e, i) => (
                <li key={e.mint} className={s.expRow}>
                  <i className={s.swatch} style={{ background: SWATCHES[i] ?? OTHER }} aria-hidden />
                  <TokenAvatar src={e.meta?.image ?? null} symbol={e.meta?.symbol ?? "?"} name={e.meta?.name} size={28} />
                  <span className={s.expName}>
                    <b>{e.meta?.symbol ?? shortAddr(e.mint)}</b>
                    <small>{e.meta?.name ?? "Unknown token"}</small>
                  </span>
                  <span className={s.expNums}>
                    <span className="mono">{usd(e.value)}</span>
                    <small className="mono">{((e.value / total) * 100).toFixed(1)}%</small>
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="small dim">{priced ? "No priced holdings right now." : "Loading live prices…"}</p>
        )}
      </section>

      <section className={s.section} aria-labelledby="pf-bk-h">
        <div className={s.sectionH}>
          <h2 id="pf-bk-h">Baskets</h2>
        </div>
        <div className="table-scroll">
          <table className="pf-table">
            <thead>
              <tr>
                <th scope="col">Basket</th>
                <th scope="col">Invested</th>
                <th scope="col">Value</th>
                <th scope="col">Return</th>
                <th scope="col">Status</th>
                <th scope="col"><span className="sr">Action</span></th>
              </tr>
            </thead>
            <tbody>
              {held.map(({ b, pos, value, ready }) => {
                const ret = pos.invested > 0 && priced ? value - pos.invested : null;
                return (
                  <tr key={b.id}>
                    <th scope="row" className={s.basketCell}>
                      <Image src={`/covers/${b.id}.jpg`} alt="" width={48} height={30} className={s.thumb} />
                      <span className={s.basketName}>
                        <b>{b.name}</b>
                        <span className={`badge outline ${s.cat}`}>{category(b)}</span>
                      </span>
                    </th>
                    <td>{pos.invested > 0 ? usd(pos.invested) : "—"}</td>
                    <td>{money(value)}</td>
                    <td className={ret == null ? "" : ret >= 0 ? "pos" : "neg"}>
                      {ret == null ? (
                        "—"
                      ) : (
                        <span className={s.ret}>
                          {`${ret >= 0 ? "+" : "−"}${usd(Math.abs(ret))}`}
                          <small>{pct(value / pos.invested - 1)}</small>
                        </span>
                      )}
                    </td>
                    <td>
                      <span className={s.status} data-ready={ready}>
                        <i aria-hidden />
                        {ready ? "Update ready" : "Up to date"}
                      </span>
                    </td>
                    <td>
                      <Link href={`/b/${b.id}`} className={`btn sm ${s.manage}`} aria-label={`Manage ${b.name}`}>
                        Manage <ArrowRight size={14} aria-hidden />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className={`small muted ${s.fine}`}>Balances reflect current wallet holdings. Invested is net of sells.</p>
      </section>

      {privyConfigured && <AutoRebalanceOverview baskets={autoRefs} />}
    </div>
  );
}
