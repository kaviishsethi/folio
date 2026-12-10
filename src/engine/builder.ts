// Fundamental strategy builder: turns user-chosen factors & rules into a point-in-time
// backtested picker compatible with src/engine/backtest.ts. A strategy ranks one
// universe: Solana app tokens (DefiLlama + CoinGecko) or tokenized stocks (SEC EDGAR + CoinGecko).
import { at, corpMcap, firstDay, mean, sum } from "./series.ts";
import type { BasketUniverse, Dataset, TokenData } from "./types.ts";
import type { Picker } from "./backtest.ts";
import type { Holding, Target } from "./weights.ts";

export type FactorId =
  | "rev_yield"
  | "fee_yield"
  | "holder_yield"
  | "rev_growth"
  | "fee_growth"
  | "revenue_30d"
  | "fees_30d"
  | "holder_growth"
  | "momentum_90d"
  | "vol_mcap"
  | "eq_rev_yield"
  | "eq_earn_yield"
  | "eq_fcf_yield"
  | "eq_rev_growth"
  | "eq_net_margin"
  | "eq_revenue_ttm"
  | "eq_momentum_90d";

export type WeightingMode = "score" | "equal" | "mcap";
export type BuilderCadence = "weekly" | "monthly" | "quarterly";

export type FactorPick = {
  id: FactorId;
  weight: number; // relative weight > 0
};

export type BuilderSpec = {
  name?: string;
  universe?: BasketUniverse; // default "protocol"
  factors: FactorPick[];
  topN: number; // 3..10
  cap: number; // 0.15..0.50
  weighting: WeightingMode;
  cadence: BuilderCadence;
  minVolume30d: number; // USD daily avg
  minMcap: number; // USD (0 = no min)
  requireRevenue: boolean;
};

export type FactorMeta = {
  id: FactorId;
  label: string;
  short: string;
  source: "DefiLlama · CoinGecko" | "DefiLlama" | "CoinGecko" | "SEC EDGAR · CoinGecko" | "SEC EDGAR";
  universe: BasketUniverse;
  description: string;
};

export const FACTORS: FactorMeta[] = [
  { id: "rev_yield", label: "Revenue Yield", short: "Rev / MCap", source: "DefiLlama · CoinGecko", universe: "protocol", description: "Annualized 30d protocol revenue divided by market cap." },
  { id: "fee_yield", label: "Fee Yield", short: "Fees / MCap", source: "DefiLlama · CoinGecko", universe: "protocol", description: "Annualized 30d total user fees divided by market cap." },
  { id: "holder_yield", label: "Holder Yield", short: "Holders Rev / MCap", source: "DefiLlama · CoinGecko", universe: "protocol", description: "Annualized 30d buybacks & fee-share divided by market cap." },
  { id: "rev_growth", label: "Revenue Growth (90d)", short: "90d Rev Δ", source: "DefiLlama", universe: "protocol", description: "90-day revenue growth vs prior 90 days ($250k min base)." },
  { id: "fee_growth", label: "Fee Growth (90d)", short: "90d Fees Δ", source: "DefiLlama", universe: "protocol", description: "90-day fee growth vs prior 90 days ($250k min base)." },
  { id: "revenue_30d", label: "30d Revenue", short: "30d Rev", source: "DefiLlama", universe: "protocol", description: "Total 30-day protocol revenue in USD." },
  { id: "fees_30d", label: "30d Total Fees", short: "30d Fees", source: "DefiLlama", universe: "protocol", description: "Total 30-day user fees across Solana apps." },
  { id: "holder_growth", label: "Holder Growth (90d)", short: "90d Holders Δ", source: "CoinGecko", universe: "protocol", description: "90-day growth in onchain Solana token holders." },
  { id: "momentum_90d", label: "90d Momentum", short: "90d Return", source: "CoinGecko", universe: "protocol", description: "90-day trailing token price return." },
  { id: "vol_mcap", label: "Volume Velocity", short: "Vol / MCap", source: "CoinGecko", universe: "protocol", description: "30-day average daily trading volume divided by market cap." },
  { id: "eq_rev_yield", label: "Revenue Yield", short: "TTM Rev / MCap", source: "SEC EDGAR · CoinGecko", universe: "equity", description: "Trailing 12-month GAAP revenue divided by corporate market cap (token price × SEC-reported shares)." },
  { id: "eq_earn_yield", label: "Earnings Yield", short: "TTM NI / MCap", source: "SEC EDGAR · CoinGecko", universe: "equity", description: "Trailing 12-month GAAP net income divided by corporate market cap (inverse P/E)." },
  { id: "eq_fcf_yield", label: "Free Cash Flow Yield", short: "TTM FCF / MCap", source: "SEC EDGAR · CoinGecko", universe: "equity", description: "Trailing 12-month operating cash flow minus capex, divided by corporate market cap." },
  { id: "eq_rev_growth", label: "Revenue Growth (YoY)", short: "YoY Rev Δ", source: "SEC EDGAR", universe: "equity", description: "Trailing 12-month revenue vs the same figure a year earlier." },
  { id: "eq_net_margin", label: "Net Profit Margin", short: "NI / Rev", source: "SEC EDGAR", universe: "equity", description: "Trailing 12-month net income divided by trailing 12-month revenue." },
  { id: "eq_revenue_ttm", label: "TTM Revenue", short: "TTM Rev", source: "SEC EDGAR", universe: "equity", description: "Trailing 12-month GAAP revenue in USD." },
  { id: "eq_momentum_90d", label: "90d Momentum", short: "90d Return", source: "CoinGecko", universe: "equity", description: "90-day trailing tokenized-stock price return." },
];

export const FACTOR_BY_ID = new Map(FACTORS.map((f) => [f.id, f]));

export const factorsFor = (u: BasketUniverse) => FACTORS.filter((f) => f.universe === u);

export type BuilderPreset = { id: string; label: string; universe: BasketUniverse; spec: BuilderSpec };

export const BUILDER_PRESETS: BuilderPreset[] = [
  {
    id: "quality-cashflow",
    universe: "protocol",
    label: "Cash Flow + Growth",
    spec: {
      name: "Cash Flow + Growth",
      factors: [
        { id: "rev_yield", weight: 60 },
        { id: "rev_growth", weight: 40 },
      ],
      topN: 6,
      cap: 0.25,
      weighting: "score",
      cadence: "monthly",
      minVolume30d: 1_000_000,
      minMcap: 0,
      requireRevenue: true,
    },
  },
  {
    id: "yield-buybacks",
    universe: "protocol",
    label: "Fees + Buybacks",
    spec: {
      name: "Fees + Buybacks",
      factors: [
        { id: "fee_yield", weight: 50 },
        { id: "holder_yield", weight: 50 },
      ],
      topN: 6,
      cap: 0.25,
      weighting: "score",
      cadence: "monthly",
      minVolume30d: 1_000_000,
      minMcap: 0,
      requireRevenue: true,
    },
  },
  {
    id: "bluechip-rev",
    universe: "protocol",
    label: "Large-Cap Cash Cows",
    spec: {
      name: "Large-Cap Cash Cows",
      factors: [
        { id: "revenue_30d", weight: 50 },
        { id: "rev_yield", weight: 50 },
      ],
      topN: 5,
      cap: 0.33,
      weighting: "mcap",
      cadence: "monthly",
      minVolume30d: 5_000_000,
      minMcap: 100_000_000,
      requireRevenue: true,
    },
  },
  {
    id: "fee-momentum",
    universe: "protocol",
    label: "Fee Yield + Momentum",
    spec: {
      name: "Fee Yield + Momentum",
      factors: [
        { id: "fee_yield", weight: 65 },
        { id: "momentum_90d", weight: 35 },
      ],
      topN: 6,
      cap: 0.25,
      weighting: "equal",
      cadence: "monthly",
      minVolume30d: 1_000_000,
      minMcap: 25_000_000,
      requireRevenue: true,
    },
  },
  {
    id: "stock-value-quality",
    universe: "equity",
    label: "Stock Value + Earnings",
    spec: {
      name: "Stock Value + Earnings",
      universe: "equity",
      factors: [
        { id: "eq_rev_yield", weight: 50 },
        { id: "eq_earn_yield", weight: 50 },
      ],
      topN: 6,
      cap: 0.25,
      weighting: "score",
      cadence: "monthly",
      minVolume30d: 1_000_000,
      minMcap: 0,
      requireRevenue: true,
    },
  },
  {
    id: "stock-cash-growth",
    universe: "equity",
    label: "Cash Flow + Growth",
    spec: {
      name: "Cash Flow + Growth",
      universe: "equity",
      factors: [
        { id: "eq_fcf_yield", weight: 55 },
        { id: "eq_rev_growth", weight: 45 },
      ],
      topN: 6,
      cap: 0.25,
      weighting: "score",
      cadence: "monthly",
      minVolume30d: 1_000_000,
      minMcap: 0,
      requireRevenue: true,
    },
  },
  {
    id: "stock-profit-giants",
    universe: "equity",
    label: "Large-Cap Profit Leaders",
    spec: {
      name: "Large-Cap Profit Leaders",
      universe: "equity",
      factors: [
        { id: "eq_earn_yield", weight: 50 },
        { id: "eq_net_margin", weight: 50 },
      ],
      topN: 5,
      cap: 0.33,
      weighting: "mcap",
      cadence: "monthly",
      minVolume30d: 1_000_000,
      minMcap: 100_000_000_000,
      requireRevenue: true,
    },
  },
];

export const presetsFor = (u: BasketUniverse) => BUILDER_PRESETS.filter((p) => p.universe === u);

const usd = (x: number) =>
  x >= 1e9 ? `$${(x / 1e9).toFixed(1)}B` : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : `$${Math.round(x / 1e3)}k`;
const signed = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(Math.round(x * 100))}%`;

const MIN_PRIOR_90D = 250_000;

/** Evaluate one fundamental factor for token `t` on day `d` using only point-in-time data before `d`. */
export function evalFactor(id: FactorId, t: TokenData, d: number): { value: number; receipt: string } | null {
  switch (id) {
    case "rev_yield": {
      const rev30 = sum(t.revenue, d - 30, d, 1);
      const mcap = at(t.mcap, d, 3);
      if (!rev30 || rev30 <= 0 || !mcap) return null;
      const v = ((rev30 * 365) / 30 / mcap) * 100;
      return { value: v, receipt: `$${v.toFixed(v < 10 ? 1 : 0)}/yr rev per $100` };
    }
    case "fee_yield": {
      if (!t.fees) return null;
      const f30 = sum(t.fees, d - 30, d, 1);
      const mcap = at(t.mcap, d, 3);
      if (!f30 || f30 <= 0 || !mcap) return null;
      const v = ((f30 * 365) / 30 / mcap) * 100;
      return { value: v, receipt: `$${v.toFixed(v < 10 ? 1 : 0)}/yr fees per $100` };
    }
    case "holder_yield": {
      if (!t.holdersRevenue) return null;
      const hr30 = sum(t.holdersRevenue, d - 30, d, 1);
      const mcap = at(t.mcap, d, 3);
      if (!hr30 || hr30 <= 0 || !mcap) return null;
      const v = ((hr30 * 365) / 30 / mcap) * 100;
      return { value: v, receipt: `$${v.toFixed(v < 10 ? 1 : 0)}/yr to holders per $100` };
    }
    case "rev_growth": {
      const now = sum(t.revenue, d - 90, d, 1);
      const prev = sum(t.revenue, d - 180, d - 90, 1);
      if (now == null || prev == null || prev < MIN_PRIOR_90D) return null;
      const g = now / prev - 1;
      return { value: g, receipt: `${signed(g)} 90d rev` };
    }
    case "fee_growth": {
      if (!t.fees) return null;
      const now = sum(t.fees, d - 90, d, 1);
      const prev = sum(t.fees, d - 180, d - 90, 1);
      if (now == null || prev == null || prev < MIN_PRIOR_90D) return null;
      const g = now / prev - 1;
      return { value: g, receipt: `${signed(g)} 90d fees` };
    }
    case "revenue_30d": {
      const r30 = sum(t.revenue, d - 30, d, 1);
      if (!r30 || r30 <= 0) return null;
      return { value: r30, receipt: `${usd(r30)} 30d rev` };
    }
    case "fees_30d": {
      if (!t.fees) return null;
      const f30 = sum(t.fees, d - 30, d, 1);
      if (!f30 || f30 <= 0) return null;
      return { value: f30, receipt: `${usd(f30)} 30d fees` };
    }
    case "holder_growth": {
      const now = at(t.holders, d, 10);
      const prev = at(t.holders, d - 90, 10);
      if (!now || !prev) return null;
      const g = now / prev - 1;
      return { value: g, receipt: `${signed(g)} 90d holders` };
    }
    case "momentum_90d":
    case "eq_momentum_90d": {
      const now = at(t.price, d, 3);
      const prev = at(t.price, d - 90, 5);
      if (!now || !prev) return null;
      const g = now / prev - 1;
      return { value: g, receipt: `${signed(g)} 90d price` };
    }
    case "vol_mcap": {
      const v30 = mean(t.volume, d - 30, d, 0.8);
      const mcap = at(t.mcap, d, 3);
      if (!v30 || v30 <= 0 || !mcap) return null;
      const ratio = v30 / mcap;
      return { value: ratio, receipt: `${(ratio * 100).toFixed(1)}% daily turnover` };
    }
    // Tokenized stocks: SEC EDGAR series step on filing dates, so `at` returns the latest filed figure.
    case "eq_rev_yield":
    case "eq_earn_yield":
    case "eq_fcf_yield": {
      const s = id === "eq_rev_yield" ? t.secRevenueTtm : id === "eq_earn_yield" ? t.secNetIncomeTtm : t.secFcfTtm;
      const x = s ? at(s, d, 3) : null;
      const mc = corpMcap(t, d);
      if (x == null || !mc) return null;
      const v = (x / mc) * 100;
      const what = id === "eq_rev_yield" ? "rev" : id === "eq_earn_yield" ? "profit" : "FCF";
      return { value: v, receipt: `$${v.toFixed(Math.abs(v) < 10 ? 1 : 0)}/yr ${what} per $100` };
    }
    case "eq_rev_growth": {
      const g = t.secRevenueYoy ? at(t.secRevenueYoy, d, 3) : null;
      if (g == null) return null;
      return { value: g, receipt: `${signed(g)} YoY rev` };
    }
    case "eq_net_margin": {
      const ni = t.secNetIncomeTtm ? at(t.secNetIncomeTtm, d, 3) : null;
      const rev = t.secRevenueTtm ? at(t.secRevenueTtm, d, 3) : null;
      if (ni == null || !rev || rev <= 0) return null;
      const m = ni / rev;
      return { value: m, receipt: `${Math.round(m * 100)}% net margin` };
    }
    case "eq_revenue_ttm": {
      const rev = t.secRevenueTtm ? at(t.secRevenueTtm, d, 3) : null;
      if (!rev || rev <= 0) return null;
      return { value: rev, receipt: `${usd(rev)} TTM rev` };
    }
  }
}

/** Water-fill weight allocation with custom topN, cap, and weighting mode. */
function allocateWeights(
  scored: { id: string; score: number; rawWeight: number; receipt: string }[],
  topN: number,
  cap: number,
): Target {
  const picks = scored
    .filter((s) => s.score > 0 && s.rawWeight > 0 && Number.isFinite(s.score) && Number.isFinite(s.rawWeight))
    .sort((a, b) => b.score - a.score)
    .slice(0, topN);
  const w = new Map<string, number>();
  let free = picks.slice();
  let room = 1;
  for (;;) {
    const total = free.reduce((a, p) => a + p.rawWeight, 0);
    const over = free.filter((p) => total > 0 && (room * p.rawWeight) / total > cap);
    if (over.length === 0 || total === 0) {
      for (const p of free) w.set(p.id, total ? (room * p.rawWeight) / total : 0);
      break;
    }
    for (const p of over) w.set(p.id, cap);
    room -= over.length * cap;
    free = free.filter((p) => !over.includes(p));
    if (free.length === 0) break;
  }
  const holdings: Holding[] = picks.map((p) => ({ id: p.id, score: p.score, receipt: p.receipt, weight: w.get(p.id) ?? 0 }));
  const placed = holdings.reduce((a, h) => a + h.weight, 0);
  return { holdings, sol: Math.max(0, 1 - placed) };
}

/** Generate rebalance day indices on the dataset axis according to cadence. */
export function cadenceDays(ds: Dataset, fromIso: string, cadence: BuilderCadence): number[] {
  const start = Date.parse(ds.start + "T00:00:00Z");
  const d0 = new Date(fromIso + "T00:00:00Z");
  const out: number[] = [];
  if (cadence === "weekly") {
    const first = Math.round((d0.getTime() - start) / 86_400_000);
    for (let d = first; d < ds.days; d += 7) out.push(d);
    return out;
  }
  const step = cadence === "quarterly" ? 3 : 1;
  for (let y = d0.getUTCFullYear(), m = d0.getUTCMonth(); ; m += step) {
    const ts = Date.UTC(y, m, 1);
    const d = Math.round((ts - start) / 86_400_000);
    if (d >= ds.days) break;
    out.push(d);
  }
  return out;
}

/** Build a point-in-time Picker for any valid user-defined fundamental strategy. */
export function customPicker(ds: Dataset, spec: BuilderSpec): Picker {
  const universe = spec.universe ?? "protocol";
  // A factor from the other universe has no data here; drop it rather than mix universes.
  const chosen = spec.factors.filter((f) => FACTOR_BY_ID.get(f.id)?.universe === universe);
  const totalW = chosen.reduce((a, f) => a + f.weight, 0) || 1;
  const factors = chosen.map((f) => ({ id: f.id, w: f.weight / totalW }));
  // Equity market cap is corporate (price × SEC shares); CoinGecko's xStock mcap counts only tokens minted.
  const mcapOf = (t: TokenData, d: number) => (universe === "equity" ? corpMcap(t, d) : at(t.mcap, d, 3));
  const hasRevenue = (t: TokenData, d: number) =>
    universe === "equity" ? (t.secRevenueTtm ? (at(t.secRevenueTtm, d, 3) ?? 0) : 0) > 0 : (sum(t.revenue, d - 30, d, 1) ?? 0) > 0;

  return (d) => {
    if (factors.length === 0) return { holdings: [], sol: 1, eligible: 0 };
    const pool = ds.tokens.filter((t) => {
      if ((t.assetClass ?? "protocol") !== universe) return false;
      const f = firstDay(t.price);
      if (f < 0 || f > d - 90) return false;
      if (at(t.price, d, 2) == null) return false;
      if ((mean(t.volume, d - 30, d) ?? 0) < spec.minVolume30d) return false;
      if (spec.minMcap > 0 && (mcapOf(t, d) ?? 0) < spec.minMcap) return false;
      if (spec.requireRevenue && !hasRevenue(t, d)) return false;
      return true;
    });

    if (pool.length === 0) return { holdings: [], sol: 1, eligible: 0 };

    // Single factor: use raw positive factor value directly (exact match with built-in fundamentals).
    if (factors.length === 1) {
      const fId = factors[0].id;
      const scored = pool.flatMap((t) => {
        const res = evalFactor(fId, t, d);
        if (!res || res.value <= 0) return [];
        const mcap = mcapOf(t, d) ?? 0;
        const rawWeight = spec.weighting === "equal" ? 1 : spec.weighting === "mcap" ? mcap : res.value;
        return [{ id: t.id, score: res.value, rawWeight, receipt: res.receipt }];
      });
      return { ...allocateWeights(scored, spec.topN, spec.cap), eligible: scored.length };
    }

    // Multi-factor: evaluate all factors, require every chosen factor to have data on day d,
    // and combine via point-in-time cross-sectional percentile ranks [0.05..1.0].
    const evaluated = pool.flatMap((t) => {
      const vals: { id: FactorId; value: number; receipt: string }[] = [];
      for (const f of factors) {
        const r = evalFactor(f.id, t, d);
        if (!r) return [];
        vals.push({ id: f.id, ...r });
      }
      return [{ t, vals }];
    });
    if (evaluated.length === 0) return { holdings: [], sol: 1, eligible: 0 };

    // Rank each factor across the eligible cross-section on day d (strictly point-in-time).
    const ranks = new Map<string, number[]>();
    for (const e of evaluated) ranks.set(e.t.id, []);
    for (let fi = 0; fi < factors.length; fi++) {
      const sorted = [...evaluated].sort((a, b) => a.vals[fi].value - b.vals[fi].value);
      const denom = Math.max(1, sorted.length - 1);
      sorted.forEach((e, idx) => {
        ranks.get(e.t.id)![fi] = 0.05 + (0.95 * idx) / denom;
      });
    }

    const scored = evaluated.map(({ t, vals }) => {
      const rArr = ranks.get(t.id)!;
      const composite = factors.reduce((acc, f, idx) => acc + f.w * rArr[idx], 0);
      const mcap = mcapOf(t, d) ?? 0;
      const rawWeight = spec.weighting === "equal" ? 1 : spec.weighting === "mcap" ? mcap : composite;
      const receipt = vals.slice(0, 2).map((v) => v.receipt).join(" · ");
      return { id: t.id, score: composite, rawWeight, receipt };
    });

    return { ...allocateWeights(scored, spec.topN, spec.cap), eligible: scored.length };
  };
}

export function describeSpec(spec: BuilderSpec): string {
  const totalW = spec.factors.reduce((a, f) => a + f.weight, 0) || 1;
  const fText = spec.factors
    .map((f) => {
      const m = FACTOR_BY_ID.get(f.id);
      const pct = Math.round((f.weight / totalW) * 100);
      return spec.factors.length === 1 ? (m?.label ?? f.id) : `${pct}% ${m?.short ?? f.id}`;
    })
    .join(" + ");
  const wLabel = spec.weighting === "equal" ? "equal-weighted" : spec.weighting === "mcap" ? "mcap-weighted" : "score-weighted";
  const prefix = (spec.universe ?? "protocol") === "equity" ? "Tokenized stocks · " : "";
  return `${prefix}Top ${spec.topN} by ${fText}, ${wLabel} (${Math.round(spec.cap * 100)}% cap, ${spec.cadence}).`;
}
