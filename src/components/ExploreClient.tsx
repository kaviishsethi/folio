"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowUpRight, ChevronDown, SlidersHorizontal } from "lucide-react";
import { Cover } from "./Cover";
import { TokenStack } from "./TokenAvatar";
import { Sparkline } from "./LineChart";
import { pct, shortDate } from "@/lib/format";
import type { BasketUniverse } from "@/engine/types";
import s from "./ExploreClient.module.css";

export type ExploreBasket = {
  id: string;
  name: string;
  subtitle: string;
  kind: "fundamental" | "strategy";
  group: "signal" | "sector" | undefined;
  universe?: BasketUniverse;
  tokens: { id: string; symbol: string; image: string | null }[];
  days: number; // the window `ret`, `solRet` and `spark` cover
  ret: number | null;
  solRet: number | null;
  spark: number[];
};

type Filter = { label: string; test: (b: ExploreBasket) => boolean };

// Themes cut across baskets, so they are explicit id lists rather than a field on the basket.
const ids = (...list: string[]) => (b: ExploreBasket) => list.includes(b.id);
const FUNDAMENTAL_FILTERS: Filter[] = [
  { label: "Solana apps", test: (b) => b.universe !== "equity" },
  { label: "Tokenized stocks", test: (b) => b.universe === "equity" },
  { label: "Earnings", test: ids("money-makers", "fee-yield", "holder-yield", "stock-money-makers", "stock-earnings") },
  { label: "Growth", test: ids("rising-fast", "most-used", "stock-growth") },
  { label: "Size", test: ids("revenue-leaders", "fee-leaders") },
];
const STRATEGY_FILTERS: Filter[] = [
  { label: "Signals", test: (b) => b.group !== "sector" },
  { label: "Sectors", test: (b) => b.group === "sector" },
];

const SORT_OPTIONS = [
  { value: "", label: "Highest return" },
  { value: "low", label: "Lowest return" },
  { value: "name", label: "Name A–Z" },
];

function compare(a: ExploreBasket, b: ExploreBasket, sort: string) {
  if (sort === "name") return a.name.localeCompare(b.name, "en");
  if (a.ret == null) return b.ret == null ? 0 : 1;
  if (b.ret == null) return -1;
  return sort === "low" ? a.ret - b.ret : b.ret - a.ret;
}

// Keep the current selection when returning from a detail page without refetching quotes.
function updateView(changes: { view?: string; category?: string; sort?: string }) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(changes)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  window.history.replaceState(null, "", url);
}

function BacktestSummary({ rows, snapshot }: { rows: ExploreBasket[]; snapshot: string }) {
  const rated = rows.flatMap(({ ret, solRet }) => ret == null || solRet == null ? [] : [{ ret, solRet }]);
  const beat = rated.filter(({ ret, solRet }) => ret > solRet).length;
  return (
    <p>
      {rated.length > 0 && <><strong>{beat} of {rated.length} baskets</strong> beat SOL ({pct(rated[0].solRet)}) in the </>}
      1-year backtest ending <time dateTime={snapshot}>{shortDate(snapshot)}</time>.
    </p>
  );
}

export function ExploreClient({ baskets, snapshot }: { baskets: ExploreBasket[]; snapshot: string }) {
  const params = useSearchParams();
  const monthly = baskets.filter((b) => b.kind === "fundamental");
  const strategies = baskets.filter((b) => b.kind === "strategy");
  const live = strategies.length > 0 && (params.get("view") === "live" || !monthly.length);
  const rows = live ? strategies : monthly;
  const filters = (live ? STRATEGY_FILTERS : FUNDAMENTAL_FILTERS).filter((f) => rows.some(f.test));
  const active = filters.find((f) => f.label === params.get("category"));
  const sort = SORT_OPTIONS.find((option) => option.value === params.get("sort")) ?? SORT_OPTIONS[0];
  const shown = (active ? rows.filter(active.test) : rows).sort((a, b) => compare(a, b, sort.value));
  const title = live ? "Live strategies" : "Monthly baskets";

  return (
    <div className={`wrap ${s.page}`}>
      <div className={s.banner}>
        <h1>Explore</h1>
        {live ? (
          <p>30-day returns use today’s holdings. Picks refresh every 15 minutes.</p>
        ) : (
          <BacktestSummary rows={shown} snapshot={snapshot} />
        )}
        <div className={s.views} role="group" aria-label="Basket type">
          <button type="button" aria-pressed={!live} disabled={!monthly.length} onClick={() => updateView({ view: "", category: "" })}>
            Monthly baskets <span>{monthly.length}</span>
          </button>
          <button type="button" aria-pressed={live} disabled={!strategies.length} onClick={() => updateView({ view: "live", category: "" })}>
            Live strategies <span>{strategies.length}</span>
          </button>
        </div>
      </div>

      <section aria-label={title}>
        <div className={s.toolbar}>
          <div className={s.filters} role="group" aria-label={`Filter ${title.toLowerCase()}`}>
            <button type="button" aria-pressed={!active} onClick={() => updateView({ category: "" })}>All</button>
            {filters.map((f) => (
              <button key={f.label} type="button" aria-pressed={active === f} onClick={() => updateView({ category: active === f ? "" : f.label })}>
                {f.label}
              </button>
            ))}
          </div>
          <label className={`${s.picker} ${s.categories}`}>
            <SlidersHorizontal size={15} aria-hidden />
            {active?.label ?? "All categories"}
            <select aria-label="Filter by category" value={active?.label ?? ""} onChange={(e) => updateView({ category: e.target.value })}>
              <option value="">All categories</option>
              {filters.map((f) => <option key={f.label}>{f.label}</option>)}
            </select>
          </label>
          <label className={s.picker}>
            {sort.label}
            <ChevronDown size={16} aria-hidden />
            <select aria-label="Sort by" value={sort.value} onChange={(e) => updateView({ sort: e.target.value })}>
              {SORT_OPTIONS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
        <p className="sr" role="status">{shown.length} {title.toLowerCase()} {active && `in ${active.label}`}</p>
        {shown.length ? (
          <ul className={s.gallery}>
            {shown.map((b, i) => (
              <li key={b.id}>
                <BasketLink basket={b} eager={i < 5} />
              </li>
            ))}
          </ul>
        ) : <p role="status">Basket data is temporarily unavailable.</p>}

        <div className={s.notes}>
          <p>
            {live
              ? "This comparison holds the current mix fixed for all 30 days. It doesn’t track previous picks."
              : "New picks arrive on the first of each month. You choose when to rebalance. Backtests include swap costs."}
            {" "}The dotted line marks the starting value.
          </p>
          {!strategies.length && <p>Live strategies are temporarily unavailable.</p>}
          <Link href="/build">Build your own <ArrowUpRight size={16} aria-hidden /></Link>
        </div>
      </section>
    </div>
  );
}

function BasketLink({ basket: b, eager }: { basket: ExploreBasket; eager: boolean }) {
  const spread = b.ret != null && b.solRet != null ? (b.ret - b.solRet) * 100 : null;
  return (
    <Link href={`/b/${b.id}`} className={s.basket} aria-labelledby={`title-${b.id}`} aria-describedby={`rule-${b.id} return-${b.id}`}>
      <div className={s.art} title={b.tokens.map((t) => t.symbol).join(", ")}>
        <Cover id={b.id} kind={b.kind} width={384} eager={eager} className={s.cover} />
        <TokenStack tokens={b.tokens} max={6} size={22} />
      </div>
      <h2 id={`title-${b.id}`}>{b.name}<ArrowUpRight size={18} aria-hidden /></h2>
      <p id={`rule-${b.id}`} className={s.rule}>{b.subtitle}</p>
      <div id={`return-${b.id}`} className={s.performance}>
        <div>
          <span className={s.value}>
            {b.ret == null ? "—" : pct(b.ret)} <small>{b.days === 365 ? "1Y" : "30D"}</small>
          </span>
          {b.ret == null ? <span>Incomplete history</span> : spread != null && (
            <span>{spread >= 0 ? "+" : "−"}{Math.abs(spread).toFixed(1)} pts vs SOL</span>
          )}
        </div>
        {b.ret != null && <Sparkline points={b.spark} className={s.spark} />}
      </div>
    </Link>
  );
}
