import type { Series } from "./types.ts";

/** Latest non-null value at or before day d (looking back at most `maxAge` days). */
export function at(s: Series, d: number, maxAge = 7): number | null {
  for (let i = Math.min(d, s.length - 1); i >= 0 && i >= d - maxAge; i--) {
    const v = s[i];
    if (v != null) return v;
  }
  return null;
}

/** Sum over days [from, to). Returns null if fewer than `minCoverage` of days have data. */
export function sum(s: Series, from: number, to: number, minCoverage = 0.8): number | null {
  let total = 0;
  let n = 0;
  for (let i = Math.max(0, from); i < Math.min(to, s.length); i++) {
    const v = s[i];
    if (v != null) {
      total += v;
      n++;
    }
  }
  return n >= (to - from) * minCoverage ? total : null;
}

export function mean(s: Series, from: number, to: number, minCoverage = 0.8): number | null {
  const t = sum(s, from, to, minCoverage);
  if (t == null) return null;
  let n = 0;
  for (let i = Math.max(0, from); i < Math.min(to, s.length); i++) if (s[i] != null) n++;
  return t / n;
}

/** First day index with data, or -1. */
export function firstDay(s: Series): number {
  return s.findIndex((v) => v != null);
}

/** Circulating supply implied by CoinGecko: market cap ÷ price. */
export function circulating(mcap: Series, price: Series, d: number): number | null {
  const m = at(mcap, d, 3);
  const p = at(price, d, 3);
  return m && p ? m / p : null;
}

/** Corporate market cap of a tokenized stock: token price × the company's SEC-reported shares. */
export function corpMcap(t: { price: Series; secShares?: Series }, d: number): number | null {
  const p = at(t.price, d, 3);
  const sh = t.secShares ? at(t.secShares, d, 5) : null;
  return p != null && p > 0 && sh != null && sh > 0 ? p * sh : null;
}
