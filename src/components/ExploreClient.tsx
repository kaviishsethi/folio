"use client";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LayoutGrid, List, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { TokenMeta } from "@/data/schema";
import { TokenStack } from "@/components/TokenAvatar";
import { useFolioAuth } from "@/components/Wallet";
import { useLastWallet, usePositions } from "@/lib/positions";
import { SOL_MINT, buildMintIndex, planRebalance, valueHoldings } from "@/lib/rebalance-plan";
import { pct, usd } from "@/lib/format";
import s from "./ExploreClient.module.css";

export type ExploreBasket = {
  id: string;
  name: string;
  subtitle: string;
  sentence: string;
  kind: "fundamental" | "strategy";
  group: "signal" | "sector" | undefined;
  cadence: string;
  source: string;
  month: string;
  sol: number;
  rows: { mint: string; weight: number }[];
  ret30: number | null;
  ret1y: number | null;
  topReceipt: string;
  topSymbol: string;
  tokens: { id: string; symbol: string; name: string; image: string | null }[];
};

type Category = "all" | "fundamental" | "signal" | "sector";
type Sort = "featured" | "high" | "low" | "name";
type View = "grid" | "list";

const CATEGORIES: { id: Category; label: string }[] = [
  { id: "all", label: "All" },
  { id: "fundamental", label: "Fundamentals" },
  { id: "signal", label: "Live Signals" },
  { id: "sector", label: "Sectors" },
];

// Quick themes cut across categories, so they are explicit id lists rather than a field on the basket.
const THEMES: { id: string; label: string; ids: string[] }[] = [
  { id: "trending", label: "Trending", ids: ["trending-solana", "solana-momentum", "rising-fast"] },
  { id: "sentiment", label: "Sentiment", ids: ["crowd-sentiment", "buyer-flow"] },
  { id: "defi", label: "DeFi", ids: ["solana-defi", "money-makers", "most-used"] },
  { id: "ai", label: "AI & DePIN", ids: ["solana-ai-depin"] },
  { id: "memes", label: "Memes", ids: ["solana-memes"] },
];

const SORTS: { id: Sort; label: string }[] = [
  { id: "featured", label: "Featured" },
  { id: "high", label: "Top return" },
  { id: "low", label: "Lowest return" },
  { id: "name", label: "A–Z" },
];

const categoryOf = (b: ExploreBasket): Exclude<Category, "all"> => (b.kind === "fundamental" ? "fundamental" : b.group === "sector" ? "sector" : "signal");
const CATEGORY_LABEL = { fundamental: "Fundamentals", signal: "Live Signal", sector: "Sector" } as const;

/** The one return a basket leads with: 1Y backtest for fundamentals, 30d of the current mix otherwise. */
function headline(b: ExploreBasket): { label: string; value: number | null } {
  if (b.kind === "fundamental" && b.ret1y != null) return { label: "1Y", value: b.ret1y };
  return { label: "30d", value: b.ret30 };
}

function describe(b: ExploreBasket): string {
  return b.subtitle || b.sentence;
}

function Ret({ value, className }: { value: number | null; className?: string }) {
  if (value == null) return <span className={`mono muted ${className ?? ""}`}>—</span>;
  return <span className={`mono ${value >= 0 ? "pos" : "neg"} ${className ?? ""}`}>{pct(value)}</span>;
}

const openSearch = () => window.dispatchEvent(new CustomEvent("folio:open-search"));

export function ExploreClient({ baskets, tokens, solPrice }: { baskets: ExploreBasket[]; tokens: Record<string, TokenMeta>; solPrice: number }) {
  const router = useRouter();
  const [category, setCategory] = useState<Category>("all");
  const [theme, setTheme] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>("featured");
  const [view, setView] = useState<View>("grid");

  const counts = useMemo(() => {
    const c: Record<Category, number> = { all: baskets.length, fundamental: 0, signal: 0, sector: 0 };
    for (const b of baskets) c[categoryOf(b)]++;
    return c;
  }, [baskets]);

  const shown = useMemo(() => {
    const ids = theme ? new Set(THEMES.find((t) => t.id === theme)?.ids) : null;
    const list = baskets.filter((b) => (category === "all" || categoryOf(b) === category) && (!ids || ids.has(b.id)));
    if (sort === "name") return [...list].sort((a, b) => a.name.localeCompare(b.name));
    if (sort === "high" || sort === "low") {
      const dir = sort === "high" ? -1 : 1;
      // Baskets without a return sink to the bottom in either direction.
      return [...list].sort((a, b) => {
        const x = headline(a).value;
        const y = headline(b).value;
        if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
        return (x - y) * dir;
      });
    }
    return list;
  }, [baskets, category, theme, sort]);

  const reset = () => {
    setCategory("all");
    setTheme(null);
  };

  return (
    <div className={`wrap ${s.page}`}>
        <header className={s.head}>
          <div className={s.headText}>
            <h1 className={s.title}>Baskets</h1>
            <p className={s.lead}>One-click Solana baskets, straight to your wallet.</p>
          </div>
          <button type="button" className={s.searchTrigger} onClick={openSearch}>
            <Search size={15} strokeWidth={2} aria-hidden />
            <span>Search…</span>
            <span className="kbd" aria-hidden>
              ⌘K
            </span>
          </button>
        </header>

        <OwnedStrip baskets={baskets} meta={tokens} solPrice={solPrice} />

        <div className={s.toolbar}>
          <div className={s.filters} role="group" aria-label="Filter baskets">
            {CATEGORIES.map((c) => (
              <button key={c.id} type="button" className="pill" aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>
                {c.label}
                <span className={s.count}>{counts[c.id]}</span>
              </button>
            ))}
            <span className={s.divider} aria-hidden />
            {THEMES.map((t) => (
              <button key={t.id} type="button" className={`pill ${s.theme}`} aria-pressed={theme === t.id} onClick={() => setTheme(theme === t.id ? null : t.id)}>
                {t.label}
              </button>
            ))}
          </div>
          <div className={s.controls}>
            <label className={s.sort}>
              <span className="sr">Sort baskets</span>
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                {SORTS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="seg" role="group" aria-label="View">
              <button type="button" className={view === "grid" ? "on" : ""} aria-pressed={view === "grid"} aria-label="Grid view" onClick={() => setView("grid")}>
                <LayoutGrid size={15} aria-hidden />
              </button>
              <button type="button" className={view === "list" ? "on" : ""} aria-pressed={view === "list"} aria-label="List view" onClick={() => setView("list")}>
                <List size={15} aria-hidden />
              </button>
            </div>
          </div>
        </div>

        {shown.length === 0 ? (
          <div className={`card ${s.empty}`}>
            <p>No matching baskets.</p>
            <button type="button" className="btn sm" onClick={reset}>
              Reset
            </button>
          </div>
        ) : view === "grid" ? (
          <div className={s.grid}>
            {shown.map((b, i) => (
              <BasketCard key={b.id} b={b} priority={i < 6} />
            ))}
          </div>
        ) : (
          <div className="card table-scroll">
            <table className={s.table}>
              <thead>
                <tr>
                  <th>Basket</th>
                  <th>Type</th>
                  <th>Cadence</th>
                  <th>Assets</th>
                  <th>Signal</th>
                  <th className={s.num}>Return</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((b) => {
                  const h = headline(b);
                  return (
                    <tr key={b.id} onClick={() => router.push(`/b/${b.id}`)}>
                      <td>
                        <Link href={`/b/${b.id}`} className={s.rowName} onClick={(e) => e.stopPropagation()}>
                          <Image className={s.thumb} src={`/covers/${b.id}.jpg`} alt="" width={48} height={30} sizes="48px" />
                          <span>
                            <b>{b.name}</b>
                            <small>{b.subtitle}</small>
                          </span>
                        </Link>
                      </td>
                      <td>
                        <span className="badge">{CATEGORY_LABEL[categoryOf(b)]}</span>
                      </td>
                      <td className="dim">{b.kind === "fundamental" ? "Monthly" : "Live · 15m"}</td>
                      <td>
                        <TokenStack tokens={b.tokens} max={4} size={22} />
                      </td>
                      <td className={`mono ${s.signal}`} title={b.topReceipt}>
                        {b.topSymbol ? (
                          <>
                            <b>{b.topSymbol}</b>
                            {b.topReceipt && <span className="muted"> · {b.topReceipt}</span>}
                          </>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className={s.num}>
                        <span className={s.retLabel}>{h.label}</span>
                        <Ret value={h.value} className={s.retVal} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
  );
}

function BasketCard({ b, priority }: { b: ExploreBasket; priority: boolean }) {
  const h = headline(b);
  const cat = categoryOf(b);
  return (
    <Link href={`/b/${b.id}`} className={s.card}>
      <div className={s.cover}>
        <Image src={`/covers/${b.id}.jpg`} alt={b.name} fill sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 380px" priority={priority} />
        <span className={s.frost}>
          <i className={b.kind === "fundamental" ? s.dotPos : s.dotLive} aria-hidden />
          {b.kind === "fundamental" ? "Monthly" : "Live · 15m"}
        </span>
      </div>
      <div className={s.body}>
        <div className={s.nameRow}>
          <h2 className={s.name}>{b.name}</h2>
          <span className={`badge ${s.cat}`}>{CATEGORY_LABEL[cat]}</span>
        </div>
        <p className={s.desc}>{describe(b)}</p>
      </div>
      <div className={s.foot}>
        <TokenStack tokens={b.tokens} max={3} size={24} />
        <div className={s.ret}>
          <span className={s.retLabel}>{h.label}</span>
          <Ret value={h.value} className={s.retVal} />
        </div>
      </div>
    </Link>
  );
}

/** Baskets this wallet holds, valued at live prices. Renders nothing when there are none. */
function OwnedStrip({ baskets, meta, solPrice }: { baskets: ExploreBasket[]; meta: Record<string, TokenMeta>; solPrice: number }) {
  const { activeAddress } = useFolioAuth();
  const stored = useLastWallet();
  const { book } = usePositions(activeAddress ?? stored);
  const [prices, setPrices] = useState<Record<string, number>>({});
  const byMint = useMemo(
    () => buildMintIndex({ saved: Object.values(book).flatMap((p) => (p.meta ? [p.meta] : [])), tokens: meta }),
    [meta, book],
  );
  const key = useMemo(
    () =>
      [...new Set(Object.values(book).flatMap((p) => Object.keys(p.amounts).map((m) => (m === SOL_MINT ? "solana" : byMint[m]?.id)).filter(Boolean) as string[]))]
        .sort()
        .join(","),
    [book, byMint],
  );
  useEffect(() => {
    if (!key) return;
    const ac = new AbortController();
    fetch(`/api/prices?ids=${key}`, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : {}))
      .then((p) => setPrices(p))
      .catch(() => {});
    return () => ac.abort();
  }, [key]);

  const mine = baskets.filter((b) => book[b.id]);
  if (mine.length === 0) return null;
  const priced = Object.keys(prices).length > 0;

  return (
    <section className={s.owned} aria-label="Your baskets">
      <div className={s.ownedHead}>
        <span className="lbl">Your baskets</span>
        <Link href="/portfolio" className={s.ownedLink}>
          Portfolio →
        </Link>
      </div>
      <div className={s.ownedRow}>
        {mine.map((b) => {
          const p = book[b.id];
          const v = valueHoldings({ amounts: p.amounts, byMint, prices, solPrice, bal: null });
          const ready = priced
            ? planRebalance({
                kind: b.kind,
                basketMonth: b.month,
                positionMonth: p.month,
                rows: b.rows,
                solWeight: b.sol,
                lines: v.lines,
                value: v.value,
                byMint,
                priceOf: v.priceOf,
                decimalsOf: v.decimalsOf,
                gateFundamentalMonth: true,
              }).needsRebalance
            : b.kind === "fundamental" && p.month < b.month;
          const pnl = priced && p.invested > 0 && v.value > 0 ? v.value / p.invested - 1 : null;
          return (
            <Link key={b.id} href={`/b/${b.id}`} className={`card ${s.own}`}>
              <Image className={s.ownThumb} src={`/covers/${b.id}.jpg`} alt="" width={40} height={40} sizes="40px" />
              <span className={s.ownText}>
                <b>{b.name}</b>
                {ready ? (
                  <small className={s.ready}>
                    <i className={s.dotLive} aria-hidden />
                    Update ready
                  </small>
                ) : (
                  <small className="muted">Holding</small>
                )}
              </span>
              <span className={s.ownVal}>
                <span className="mono">{priced ? usd(v.value) : "…"}</span>
                {pnl != null && <Ret value={pnl} className={s.ownPnl} />}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
