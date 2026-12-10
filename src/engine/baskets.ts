// A basket is one metric, explained in one sentence. Adding a basket means
// adding one entry here; screens, backtest and proof pick it up unchanged.
import { at, corpMcap, sum } from "./series.ts";
import type { BasketUniverse, TokenData } from "./types.ts";

/** What a metric returns for one token on one rebalance day. */
export type Score = {
  score: number; // higher = more weight; must be > 0 to be held
  receipt: string; // the number that earned its place, in plain words
};

export type BasketDef = {
  id: string;
  name: string;
  subtitle: string;
  sentence: string; // the formula, in one sentence
  /** Which tokens it ranks: Solana app tokens (default) or tokenized stocks, never both. */
  universe?: BasketUniverse;
  /** Score a token on day d using only data known before day d. */
  metric: (t: TokenData, d: number) => Score | null;
};

const usd = (x: number) =>
  x >= 1e9 ? `$${(x / 1e9).toFixed(1)}B` : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : `$${Math.round(x / 1e3)}k`;
const signed = (x: number) => `${x >= 0 ? "up" : "down"} ${Math.abs(Math.round(x * 100))}%`;

// Rising Fast needs a real base: growth from almost nothing is noise.
const MIN_PRIOR_REVENUE_90D = 250_000;

export const BASKETS: BasketDef[] = [
  {
    id: "money-makers",
    name: "Money Makers",
    subtitle: "Highest revenue per dollar of market cap",
    sentence: "Annualized 30-day revenue divided by market cap.",
    metric(t, d) {
      const rev30 = sum(t.revenue, d - 30, d, 1);
      const mcap = at(t.mcap, d, 3);
      if (!rev30 || rev30 <= 0 || !mcap) return null;
      const perHundred = ((rev30 * 365) / 30 / mcap) * 100;
      return { score: perHundred, receipt: `$${perHundred.toFixed(perHundred < 10 ? 1 : 0)}/yr per $100 · ${usd(rev30)} 30d rev` };
    },
  },
  {
    id: "rising-fast",
    name: "Rising Fast",
    subtitle: "Fastest 90-day revenue growth",
    sentence: "90-day revenue growth vs. the prior 90 days ($250k minimum base).",
    metric(t, d) {
      const now = sum(t.revenue, d - 90, d, 1);
      const before = sum(t.revenue, d - 180, d - 90, 1);
      if (now == null || before == null || before < MIN_PRIOR_REVENUE_90D) return null;
      const growth = now / before - 1;
      return { score: growth, receipt: `${signed(growth)} 90d rev · ${usd(now)}` };
    },
  },
  {
    id: "most-used",
    name: "Most Used",
    subtitle: "Fastest 90-day holder growth",
    sentence: "90-day growth in onchain token holders via CoinGecko.",
    metric(t, d) {
      const now = at(t.holders, d, 10);
      const before = at(t.holders, d - 90, 10);
      if (!now || !before) return null;
      const growth = now / before - 1;
      const k = now >= 1e6 ? `${(now / 1e6).toFixed(1)}M` : `${Math.round(now / 1e3)}k`;
      return { score: growth, receipt: `${signed(growth)} 90d · ${k} holders` };
    },
  },
  {
    id: "fee-yield",
    name: "Fee Yield",
    subtitle: "Highest protocol fees per dollar of market cap",
    sentence: "Annualized 30-day total protocol fees (DefiLlama) divided by market cap.",
    metric(t, d) {
      if (!t.fees) return null;
      const fees30 = sum(t.fees, d - 30, d, 1);
      const mcap = at(t.mcap, d, 3);
      if (!fees30 || fees30 <= 0 || !mcap) return null;
      const perHundred = ((fees30 * 365) / 30 / mcap) * 100;
      return { score: perHundred, receipt: `$${perHundred.toFixed(perHundred < 10 ? 1 : 0)}/yr fees per $100 · ${usd(fees30)} 30d` };
    },
  },
  {
    id: "holder-yield",
    name: "Holder Yield",
    subtitle: "Highest buyback & fee-share yield to holders",
    sentence: "Annualized 30-day holders revenue (buybacks, burns, fee-share via DefiLlama) divided by market cap.",
    metric(t, d) {
      if (!t.holdersRevenue) return null;
      const hr30 = sum(t.holdersRevenue, d - 30, d, 1);
      const mcap = at(t.mcap, d, 3);
      if (!hr30 || hr30 <= 0 || !mcap) return null;
      const perHundred = ((hr30 * 365) / 30 / mcap) * 100;
      return { score: perHundred, receipt: `$${perHundred.toFixed(perHundred < 10 ? 1 : 0)}/yr to holders per $100 · ${usd(hr30)} 30d` };
    },
  },
  {
    id: "revenue-leaders",
    name: "Revenue Giants",
    subtitle: "Largest Solana apps by 30-day revenue",
    sentence: "Top Solana app tokens weighted by 30-day protocol revenue on DefiLlama.",
    metric(t, d) {
      const rev30 = sum(t.revenue, d - 30, d, 1);
      if (!rev30 || rev30 <= 0) return null;
      return { score: rev30, receipt: `${usd(rev30)} 30d rev · ${usd((rev30 * 365) / 30)}/yr run-rate` };
    },
  },
  {
    id: "fee-leaders",
    name: "Fee Giants",
    subtitle: "Highest user fee volume on Solana",
    sentence: "Top Solana app tokens weighted by 30-day total user fees on DefiLlama.",
    metric(t, d) {
      if (!t.fees) return null;
      const fees30 = sum(t.fees, d - 30, d, 1);
      if (!fees30 || fees30 <= 0) return null;
      return { score: fees30, receipt: `${usd(fees30)} 30d fees · ${usd((fees30 * 365) / 30)}/yr run-rate` };
    },
  },
  // Tokenized stocks (BackedFi xStocks). Fundamentals are SEC EDGAR filings, known from their `filed` date.
  {
    id: "stock-money-makers",
    name: "Stock Money Makers",
    subtitle: "Highest corporate revenue per dollar of market cap",
    sentence: "Trailing 12-month GAAP revenue (SEC EDGAR) divided by corporate market cap across liquid BackedFi xStocks.",
    universe: "equity",
    metric(t, d) {
      const rev = t.secRevenueTtm ? at(t.secRevenueTtm, d, 3) : null;
      const mc = corpMcap(t, d);
      if (!rev || rev <= 0 || !mc) return null;
      const score = (rev / mc) * 100;
      return { score, receipt: `$${score.toFixed(score < 10 ? 1 : 0)}/yr per $100 · ${usd(rev)} TTM rev` };
    },
  },
  {
    id: "stock-earnings",
    name: "Stock Earnings",
    subtitle: "Highest corporate net income per dollar of market cap",
    sentence: "Trailing 12-month GAAP net income (SEC EDGAR) divided by corporate market cap across liquid BackedFi xStocks.",
    universe: "equity",
    metric(t, d) {
      const ni = t.secNetIncomeTtm ? at(t.secNetIncomeTtm, d, 3) : null;
      const mc = corpMcap(t, d);
      if (!ni || ni <= 0 || !mc) return null;
      const score = (ni / mc) * 100;
      const pe = mc / ni;
      return { score, receipt: `$${score.toFixed(1)}/yr profit per $100 (${pe.toFixed(0)}× P/E) · ${usd(ni)} TTM` };
    },
  },
  {
    id: "stock-growth",
    name: "Stock Growth",
    subtitle: "Fastest year-over-year corporate revenue growth",
    sentence: "Year-over-year trailing 12-month GAAP revenue growth (SEC EDGAR) across liquid BackedFi xStocks.",
    universe: "equity",
    metric(t, d) {
      const yoy = t.secRevenueYoy ? at(t.secRevenueYoy, d, 3) : null;
      const rev = t.secRevenueTtm ? at(t.secRevenueTtm, d, 3) : null;
      if (yoy == null || rev == null || !(yoy > 0) || !(rev > 0)) return null;
      return { score: yoy, receipt: `${signed(yoy)} YoY rev · ${usd(rev)} TTM` };
    },
  },
];
