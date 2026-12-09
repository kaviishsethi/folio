import "server-only";
import { cacheLife } from "next/cache";
import bf from "../../data/baskets.json";
import lf from "../../data/live.json";
import { BASKETS } from "@/engine/baskets";
import { holdSol, simulate, type Picker } from "@/engine/backtest";
import { DAY, type Dataset, type TokenData } from "@/engine/types";
import type { BasketsFile, LiveFile, TokenMeta } from "@/data/schema";
import { dailyPrices } from "./coingecko";

const backtest = bf as unknown as BasketsFile;
const live = lf as unknown as LiveFile;

export type Point = { t: number; v: number };
export type Row = TokenMeta & { id: string; weight: number; receipt: string; price: number | null };

export type BasketView = {
  id: string;
  name: string;
  subtitle: string;
  sentence: string;
  tint: string;
  ink: string;
  month: string; // rebalance date of the current picks
  rows: Row[];
  sol: number; // weight held in SOL
  out: { id: string; symbol: string; receipt: string }[];
  series: Point[]; // backtest then live, one point per day
  liveFrom: number; // ms; points at or after this are the live record
  test: BasketsFile["baskets"][number]["stats"] & { from: string; months: number };
  live: { basket: number; sol: number; ew: number } | null; // returns since launch
};

export type LiveState = {
  baskets: BasketView[];
  since: string;
  solPrice: number;
  cost: number;
  universe: number;
  snapshot: string;
  tests: Record<string, { t: number; basket: number; sol: number; ew: number }[]>;
};

const startOf = (iso: string) => Date.parse(iso + "T00:00:00Z");

async function computeLive(): Promise<LiveState> {
  const since = startOf(live.since);
  const ids = new Set<string>(["solana"]);
  for (const m of live.months) {
    for (const b of Object.values(m.baskets)) for (const h of b.holdings) ids.add(h.id);
    for (const id of m.equalWeight) ids.add(id);
  }
  const days = Math.floor((Date.now() - since) / DAY) + 1;
  const charts = await Promise.all(
    [...ids].map(async (id) => {
      const arr: (number | null)[] = new Array(days).fill(null);
      try {
        for (const [ts, p] of await dailyPrices(id, since)) {
          const d = Math.floor((ts - since) / DAY);
          if (d >= 0 && d < days) arr[d] = p;
        }
      } catch {
        // a missing chart leaves the token at its last known price (or 0)
      }
      return [id, arr] as const;
    }),
  );
  const prices = new Map(charts);
  const empty: (number | null)[] = [];
  const ds: Dataset = {
    snapshot: new Date().toISOString().slice(0, 10),
    start: live.since,
    days,
    sol: prices.get("solana")!,
    tokens: [...ids].filter((id) => id !== "solana").map(
      (id): TokenData => ({
        id, symbol: "", name: "", mint: "", decimals: null, image: null, delisted: false, apps: [],
        totalSupply: null, maxSupply: null, price: prices.get(id)!, mcap: empty, volume: empty, revenue: empty, holders: empty,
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
  const sol = holdSol(ds, 0, backtest.cost);
  const solNow = [...ds.sol].reverse().find((x) => x != null) ?? 0;
  const priceNow = (id: string) => [...(prices.get(id) ?? [])].reverse().find((x) => x != null) ?? null;
  const ret = (xs: number[]) => (xs.length ? xs[xs.length - 1] - 1 : 0);

  const baskets: BasketView[] = [];
  const tests: LiveState["tests"] = {};
  for (const def of BASKETS) {
    const t = backtest.baskets.find((b) => b.id === def.id);
    const latest = [...live.months].reverse().find((m) => m.baskets[def.id]);
    if (!t || !latest) continue;
    const cur = latest.baskets[def.id];
    const nav = run((d) => {
      const m = monthFor(d)?.baskets[def.id];
      return m ? { holdings: m.holdings.map((h) => ({ ...h, score: 1 })), sol: m.sol, eligible: m.holdings.length } : null;
    });

    // Chart: backtest up to the day before launch, then the live record chained on.
    const from = startOf(t.from);
    const series: Point[] = [];
    let last = 1;
    t.nav.forEach((v, i) => {
      const ts = from + i * DAY;
      if (ts < since) {
        series.push({ t: ts, v });
        last = v;
      }
    });
    nav.forEach((v, i) => series.push({ t: since + i * DAY, v: v * last }));

    // Weekly points (plus the last day) keep the proof chart readable and the page light.
    tests[def.id] = t.nav
      .map((v, i) => ({ t: from + i * DAY, basket: v, sol: t.sol[i], ew: t.ew[i] }))
      .filter((_, i, a) => i % 7 === 0 || i === a.length - 1);
    baskets.push({
      id: def.id,
      name: def.name,
      subtitle: def.subtitle,
      sentence: def.sentence,
      tint: def.tint,
      ink: def.ink,
      month: latest.date,
      rows: cur.holdings.map((h) => ({ ...backtest.tokens[h.id], id: h.id, weight: h.weight, receipt: h.receipt, price: priceNow(h.id) })),
      sol: cur.sol,
      out: (cur.out ?? []).map((o) => ({ id: o.id, symbol: backtest.tokens[o.id]?.symbol ?? o.id, receipt: o.receipt })),
      series,
      liveFrom: since,
      test: { ...t.stats, from: t.from, months: t.months.length },
      live: nav.length > 1 ? { basket: ret(nav), sol: ret(sol), ew: ret(ew) } : null,
    });
  }
  return {
    baskets,
    since: live.since,
    solPrice: solNow,
    cost: backtest.cost,
    universe: backtest.universe,
    snapshot: backtest.snapshot,
    tests,
  };
}

/** Live state for every basket. Cached 15 minutes; CoinGecko is called at most that often. */
export async function getLive(): Promise<LiveState> {
  "use cache";
  cacheLife({ stale: 300, revalidate: 900, expire: 86_400 });
  return computeLive();
}

export const tokenMeta = (id: string) => backtest.tokens[id];
export const allTokens = () => backtest.tokens;
