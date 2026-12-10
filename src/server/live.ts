import "server-only";
import { cacheLife } from "next/cache";
import bf from "../../data/baskets.json";
import lf from "../../data/live.json";
import { BASKETS } from "@/engine/baskets";
import type { StrategyGroup } from "@/engine/strategies";
import { holdSol, simulate, type Picker } from "@/engine/backtest";
import { DAY, type BasketUniverse, type Dataset, type TokenData } from "@/engine/types";
import type { BasketsFile, LiveFile, TokenMeta } from "@/data/schema";
import { cgPool, dailyPrices } from "./coingecko";
import { computeStrategies } from "./strategies";

const backtest = bf as unknown as BasketsFile;
const live = lf as unknown as LiveFile;

export type Point = { t: number; v: number; sol?: number; ew?: number };
export type Row = TokenMeta & { id: string; weight: number; receipt: string; price: number | null };

export type BasketView = {
  id: string;
  kind: "fundamental" | "strategy";
  group?: StrategyGroup;
  universe?: BasketUniverse;
  hasEquities?: boolean; // holds tokenized stocks (Reg S xStocks): drives eligibility + issuer-control disclosures
  cadence: string;
  source: string;
  name: string;
  subtitle: string;
  sentence: string;
  month: string; // rebalance date of the current picks (ISO YYYY-MM-DD)
  rows: Row[];
  sol: number; // weight held in SOL
  out: { id: string; symbol: string; receipt: string }[];
  series: Point[]; // backtest+live for fundamentals, or 30d current-mix reference for live strategies
  liveFrom: number; // ms; points at or after this are live
  test: (BasketsFile["baskets"][number]["stats"] & { from: string; months: number }) | null;
  live: { basket: number; sol: number; ew: number } | null; // returns since launch (fundamental baskets only)
};

export type LiveState = {
  baskets: BasketView[];
  tokens: Record<string, TokenMeta>;
  since: string;
  solPrice: number;
  cost: number;
  universe: number;
  equityUniverse: number;
  equitySecUniverse: number;
  snapshot: string;
};

const startOf = (iso: string) => Date.parse(iso + "T00:00:00Z");

async function computeLive(): Promise<LiveState> {
  const since = startOf(live.since);
  const ids = new Set<string>(["solana"]);
  for (const m of live.months) {
    for (const b of Object.values(m.baskets)) for (const h of b.holdings) ids.add(h.id);
    for (const id of m.equalWeight) ids.add(id);
    for (const id of m.equalWeightEquity ?? []) ids.add(id);
  }
  const days = Math.floor((Date.now() - since) / DAY) + 1;
  const rawCharts = new Map<string, [number, number][]>();
  const charts = await cgPool([...ids], 8, async (id) => {
    const arr: (number | null)[] = new Array(days).fill(null);
    try {
      const pts = await dailyPrices(id, since);
      rawCharts.set(id, pts);
      for (const [ts, p] of pts) {
        const d = Math.floor((ts - since) / DAY);
        if (d >= 0 && d < days) arr[d] = p;
      }
    } catch {
      // a missing chart leaves the token at its last known price (or 0)
    }
    return [id, arr] as const;
  });
  const prices = new Map(charts);
  const empty: (number | null)[] = [];
  const ds: Dataset = {
    snapshot: new Date().toISOString().slice(0, 10),
    start: live.since,
    days,
    sol: prices.get("solana")!,
    tokens: [...ids]
      .filter((id) => id !== "solana")
      .map(
        (id): TokenData => ({
          id,
          symbol: "",
          name: "",
          mint: "",
          decimals: null,
          image: null,
          delisted: false,
          apps: [],
          totalSupply: null,
          maxSupply: null,
          price: prices.get(id)!,
          mcap: empty,
          volume: empty,
          revenue: empty,
          holders: empty,
        }),
      ),
  };
  // Frozen months, each effective from max(its date, launch day).
  const months = live.months.map((m) => ({ ...m, day: Math.max(0, Math.floor((startOf(m.date) - since) / DAY)) }));
  const rebalanceDays = [...new Set(months.map((m) => m.day))];
  const monthFor = (d: number) => [...months].reverse().find((m) => m.day === d);
  const run = (pick: Picker) => simulate(ds, pick, rebalanceDays, 0, backtest.cost).nav;

  const ew = run((d) => {
    const m = monthFor(d);
    if (!m) return null;
    const n = m.equalWeight.length;
    return { holdings: m.equalWeight.map((id) => ({ id, weight: 1 / n, score: 1, receipt: "" })), sol: 0, eligible: n };
  });
  const ewEquity = run((d) => {
    const eq = monthFor(d)?.equalWeightEquity;
    if (!eq || eq.length === 0) return null;
    return { holdings: eq.map((id) => ({ id, weight: 1 / eq.length, score: 1, receipt: "" })), sol: 0, eligible: eq.length };
  });
  const sol = holdSol(ds, 0, backtest.cost);
  const solNow = [...ds.sol].reverse().find((x) => x != null) ?? 0;
  if (!(solNow > 0)) throw new Error("CoinGecko SOL price unavailable; refusing to cache broken state");
  const priceNow = (id: string) => [...(prices.get(id) ?? [])].reverse().find((x) => x != null) ?? null;
  const ret = (xs: number[]) => (xs.length ? xs[xs.length - 1] - 1 : 0);

  const baskets: BasketView[] = [];
  for (const def of BASKETS) {
    const t = backtest.baskets.find((b) => b.id === def.id);
    const latest = [...live.months].reverse().find((m) => m.baskets[def.id]);
    if (!t || !latest) continue;
    const cur = latest.baskets[def.id];
    const isEquity = def.universe === "equity";
    const nav = run((d) => {
      const m = monthFor(d)?.baskets[def.id];
      return m ? { holdings: m.holdings.map((h) => ({ ...h, score: 1 })), sol: m.sol, eligible: m.holdings.length } : null;
    });

    // Chart: backtest up to the day before launch, then the live record chained on (with SOL & equal-weight benchmarks).
    const from = startOf(t.from);
    const series: Point[] = [];
    let lastV = 1;
    let lastSol = 1;
    let lastEw = 1;
    t.nav.forEach((v, i) => {
      const ts = from + i * DAY;
      if (ts < since) {
        const sv = t.sol[i];
        const ev = t.ew[i];
        series.push({ t: ts, v, sol: sv, ew: ev });
        lastV = v;
        lastSol = sv;
        lastEw = ev;
      }
    });
    const ewSeries = isEquity && ewEquity.length === nav.length ? ewEquity : ew;
    nav.forEach((v, i) => {
      series.push({
        t: since + i * DAY,
        v: v * lastV,
        sol: (sol[i] ?? 1) * lastSol,
        ew: (ewSeries[i] ?? 1) * lastEw,
      });
    });

    const rows: Row[] = cur.holdings.map((h) => ({ ...backtest.tokens[h.id], id: h.id, weight: h.weight, receipt: h.receipt, price: priceNow(h.id) }));
    baskets.push({
      id: def.id,
      kind: "fundamental",
      universe: def.universe ?? "protocol",
      hasEquities: isEquity,
      cadence: "Monthly",
      source: isEquity ? "CoinGecko · SEC EDGAR" : def.id === "most-used" ? "CoinGecko API" : "CoinGecko · DefiLlama",
      name: def.name,
      subtitle: def.subtitle,
      sentence: def.sentence,
      month: latest.date,
      rows,
      sol: cur.sol,
      out: (cur.out ?? []).map((o) => ({ id: o.id, symbol: backtest.tokens[o.id]?.symbol ?? o.id, receipt: o.receipt })),
      series,
      liveFrom: since,
      test: { ...t.stats, from: t.from, months: t.months.length },
      live: nav.length > 1 ? { basket: ret(nav), sol: ret(sol), ew: ret(ewSeries) } : null,
    });
  }

  // Compute live CoinGecko-powered strategies; throw on outage so `"use cache"` serves the last good snapshot.
  const longCharts = new Map([...rawCharts.entries()].filter(([, pts]) => pts.length >= 28));
  const strat = await computeStrategies(backtest.tokens, longCharts);
  baskets.push(...strat.views);
  const mergedTokens: Record<string, TokenMeta> = { ...strat.tokens, ...backtest.tokens };

  return {
    baskets,
    tokens: mergedTokens,
    since: live.since,
    solPrice: solNow,
    cost: backtest.cost,
    universe: backtest.universe,
    equityUniverse: backtest.equityUniverse ?? 0,
    equitySecUniverse: backtest.equitySecUniverse ?? 0,
    snapshot: backtest.snapshot,
  };
}

/** Live state for every basket and strategy. Cached 15 minutes; CoinGecko is called at most that often. */
export async function getLive(): Promise<LiveState> {
  "use cache";
  cacheLife({ stale: 300, revalidate: 900, expire: 86_400 });
  return computeLive();
}

export const allTokens = () => backtest.tokens;
