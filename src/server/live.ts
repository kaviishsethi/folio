import "server-only";
import { connection } from "next/server";
import { cacheLife } from "next/cache";
import bf from "../../data/baskets.json";
import lf from "../../data/live.json";
import { BASKETS } from "@/engine/baskets";
import type { StrategyGroup } from "@/engine/strategies";
import { forwardRecord, type FrozenTarget } from "@/engine/performance";
import { logError } from "./log";
import { DAY, type BasketUniverse } from "@/engine/types";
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
  series: Point[]; // Published backtest or current-mix comparison
  test: (BasketsFile["baskets"][number]["stats"] & { from: string; months: number }) | null;
};

export type LiveState = {
  baskets: BasketView[];
  tokens: Record<string, TokenMeta>;
  cost: number;
  universe: number;
  equityUniverse: number;
  equitySecUniverse: number;
  snapshot: string;
};

const startOf = (iso: string) => Date.parse(iso + "T00:00:00Z");

/** Published research never depends on a market-data request. */
export function monthlyBaskets(): LiveState {
  const baskets: BasketView[] = [];
  for (const def of BASKETS) {
    const t = backtest.baskets.find((b) => b.id === def.id);
    const latest = [...live.months].reverse().find((m) => m.baskets[def.id]);
    if (!t || !latest) continue;
    const cur = latest.baskets[def.id];
    const isEquity = def.universe === "equity";
    const from = startOf(t.from);
    const series = t.nav.map((v, i) => ({ t: from + i * DAY, v, sol: t.sol[i], ew: t.ew[i] }));
    const rows: Row[] = cur.holdings.map((h) => ({ ...backtest.tokens[h.id], id: h.id, weight: h.weight, receipt: h.receipt, price: null }));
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
      test: { ...t.stats, from: t.from, months: t.months.length },
    });
  }

  return {
    baskets,
    tokens: backtest.tokens,
    cost: backtest.cost,
    universe: backtest.universe,
    equityUniverse: backtest.equityUniverse ?? 0,
    equitySecUniverse: backtest.equitySecUniverse ?? 0,
    snapshot: backtest.snapshot,
  };
}

async function strategies() {
  "use cache";
  cacheLife({ stale: 300, revalidate: 900, expire: 3600 });
  return computeStrategies(backtest.tokens);
}

/** Optional live strategies must never take the published catalog offline. */
export async function getLive(): Promise<LiveState> {
  const monthly = monthlyBaskets();
  await connection();
  if (!process.env.COINGECKO_API_KEY) return monthly;
  try {
    const { views, tokens } = await strategies();
    return { ...monthly, baskets: [...monthly.baskets, ...views], tokens: { ...tokens, ...monthly.tokens } };
  } catch (error) {
    logError("strategies.unavailable", error);
    return monthly;
  }
}

// The launch ledger had only a month-wide timestamp. Use the first commits
// containing the later picks (f46156e and de4ccd1) as conservative evidence.
function publishedAt(month: LiveFile["months"][number], id: string) {
  const recorded = month.baskets[id].frozenAt;
  if (recorded) return recorded;
  if (month.date !== "2026-12-01" || ["money-makers", "rising-fast", "most-used"].includes(id)) return month.frozenAt;
  return id.startsWith("stock-") ? "2026-12-10T20:18:08Z" : "2026-12-10T18:42:51Z";
}

export async function getForwardRecord(id: string) {
  "use cache";
  cacheLife({ stale: 300, revalidate: 3600, expire: 86400 });
  if (!process.env.COINGECKO_API_KEY) return null;
  const equity = BASKETS.find((b) => b.id === id)?.universe === "equity";
  const targets: FrozenTarget[] = live.months.flatMap((m) => {
    const pick = m.baskets[id];
    if (!pick) return [];
    return [{ ...pick, frozenAt: publishedAt(m, id), benchmark: equity ? m.equalWeightEquity ?? [] : m.equalWeight }];
  });
  if (!targets.length) return null;
  const from = Math.ceil(Date.parse(targets[0].frozenAt) / DAY) * DAY;
  const now = Date.now();
  if (now < from + DAY) return null;
  const ids = new Set(["solana", ...targets.flatMap((m) => [...m.holdings.map((h) => h.id), ...m.benchmark])]);
  const charts = await cgPool([...ids], 6, async (token) => [token, await dailyPrices(token, from)] as const);
  return forwardRecord(targets, new Map(charts), now, backtest.cost);
}

export const allTokens = () => backtest.tokens;
