// A basket is one metric, explained in one sentence. Adding a basket means
// adding one entry here; screens, backtest and proof pick it up unchanged.
import { at, sum } from "./series.ts";
import type { TokenData } from "./types.ts";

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
  tint: string;
  ink: string; // text colour on the tint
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
    subtitle: "Earn the most per $1 of token",
    sentence:
      "Revenue from the last 30 days, scaled to a year, divided by market cap: how much the app earns for every $100 of its token.",
    tint: "#2D4BFF",
    ink: "#FFFFFF",
    metric(t, d) {
      const rev30 = sum(t.revenue, d - 30, d, 1);
      const mcap = at(t.mcap, d, 3);
      if (!rev30 || rev30 <= 0 || !mcap) return null;
      const perHundred = ((rev30 * 365) / 30 / mcap) * 100;
      return { score: perHundred, receipt: `earns $${perHundred.toFixed(perHundred < 10 ? 1 : 0)} a year per $100 · ${usd(rev30)} in 30d` };
    },
  },
  {
    id: "rising-fast",
    name: "Rising Fast",
    subtitle: "Revenue growing fastest",
    sentence: "Revenue in the last 90 days compared with the 90 days before. Apps need $250k of revenue in the earlier 90 days to count.",
    tint: "#B8E62E",
    ink: "#17150F",
    metric(t, d) {
      const now = sum(t.revenue, d - 90, d, 1);
      const before = sum(t.revenue, d - 180, d - 90, 1);
      if (now == null || before == null || before < MIN_PRIOR_REVENUE_90D) return null;
      const growth = now / before - 1;
      return { score: growth, receipt: `revenue ${signed(growth)} in 90d · ${usd(now)}` };
    },
  },
  {
    id: "most-used",
    name: "Most Used",
    subtitle: "Holders growing fastest",
    sentence: "Growth in the number of wallets holding the token over the last 90 days, from CoinGecko's onchain holder counts.",
    tint: "#FF6A3D",
    ink: "#17150F",
    metric(t, d) {
      const now = at(t.holders, d, 10);
      const before = at(t.holders, d - 90, 10);
      if (!now || !before) return null;
      const growth = now / before - 1;
      const k = now >= 1e6 ? `${(now / 1e6).toFixed(1)}M` : `${Math.round(now / 1e3)}k`;
      return { score: growth, receipt: `holders ${signed(growth)} in 90d · ${k} wallets` };
    },
  },
];

export const basketById = (id: string) => BASKETS.find((b) => b.id === id);
