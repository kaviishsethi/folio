/** Rules shared by every basket. Changing one changes every basket and its backtest. */
export const RULES = {
  topN: 6,
  cap: 0.25, // max weight per token
  minVolume30d: 1_000_000, // liquidity floor: 30-day average daily volume, USD
  minHistoryDays: 90, // a token needs 90 days of price history to be ranked
} as const;
