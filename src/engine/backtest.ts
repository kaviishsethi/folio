// Monthly backtest using only data known on each rebalance date.
import { RULES } from "./rules.ts";
import { at, firstDay, mean } from "./series.ts";
import type { Dataset, TokenData } from "./types.ts";
import type { BasketDef } from "./baskets.ts";
import { targetWeights, type Target } from "./weights.ts";

export type Rebalance = { day: number; target: Target; turnover: number; cost: number; eligible: number };
export type Run = { from: number; nav: number[]; rebalances: Rebalance[] };

const PRICE_MAX_AGE = 30; // a token with no price for 30 days is worth 0 (dead)

/** Tradable on day d: liquid, 90+ days of price history, priced today. */
export function eligible(t: TokenData, d: number): boolean {
  const f = firstDay(t.price);
  if (f < 0 || f > d - RULES.minHistoryDays) return false;
  if (at(t.price, d, 2) == null) return false;
  return (mean(t.volume, d - 30, d) ?? 0) >= RULES.minVolume30d;
}

/** In a basket's universe: Solana app tokens only, or apps and tokenized stocks. */
export const inUniverse = (t: TokenData, universe: "protocol" | "all" = "protocol"): boolean =>
  universe === "all" || (t.assetClass ?? "protocol") === "protocol";

export function monthStarts(ds: Dataset, fromIso: string): number[] {
  const start = Date.parse(ds.start + "T00:00:00Z");
  const out: number[] = [];
  const d0 = new Date(fromIso + "T00:00:00Z");
  for (let y = d0.getUTCFullYear(), m = d0.getUTCMonth(); ; m++) {
    const ts = Date.UTC(y, m, 1);
    const d = Math.round((ts - start) / 86_400_000);
    if (d >= ds.days) break;
    out.push(d);
  }
  return out;
}

export type Picker = (d: number) => (Target & { eligible: number }) | null;

export function basketPicker(ds: Dataset, b: BasketDef): Picker {
  return (d) => {
    const pool = ds.tokens.filter((t) => inUniverse(t, b.universe ?? "protocol") && eligible(t, d));
    const scored = pool.flatMap((t) => {
      const s = b.metric(t, d);
      return s ? [{ id: t.id, ...s }] : [];
    });
    return { ...targetWeights(scored), eligible: scored.length };
  };
}

export function equalWeightPicker(ds: Dataset, universe: "protocol" | "all" = "protocol"): Picker {
  return (d) => {
    const pool = ds.tokens.filter((t) => inUniverse(t, universe) && eligible(t, d));
    if (pool.length === 0) return null;
    return {
      holdings: pool.map((t) => ({ id: t.id, score: 1, receipt: "", weight: 1 / pool.length })),
      sol: 0,
      eligible: pool.length,
    };
  };
}

/** First month start on which the picker fills all N slots (and, if asked, a tokenized stock is eligible). */
export function firstFullMonth(ds: Dataset, pick: Picker, months: number[], requireEquity = false): number | null {
  for (const d of months) {
    if (requireEquity && !ds.tokens.some((t) => t.assetClass === "equity" && eligible(t, d))) continue;
    const t = pick(d);
    if (t && t.holdings.length >= RULES.topN) return d;
  }
  return null;
}

/**
 * Simulate from `from` (a month start) to the last day. Starts in cash; every
 * dollar moved through a swap pays `cost` (one-way swap cost, measured on Jupiter).
 */
export function simulate(ds: Dataset, pick: Picker, months: number[], from: number, cost: number): Run {
  const byId = new Map(ds.tokens.map((t) => [t.id, t]));
  const price = (id: string, d: number) => (id === "solana" ? at(ds.sol, d, 3) : at(byId.get(id)!.price, d, PRICE_MAX_AGE)) ?? 0;
  let qty = new Map<string, number>(); // token id → quantity; "cash" → USD
  qty.set("cash", 1);
  const value = (d: number) => {
    let v = 0;
    for (const [id, q] of qty) v += id === "cash" ? q : q * price(id, d);
    return v;
  };
  const nav: number[] = [];
  const rebalances: Rebalance[] = [];
  const rebalanceDays = new Set(months.filter((d) => d >= from));
  for (let d = from; d < ds.days; d++) {
    if (rebalanceDays.has(d)) {
      const t = pick(d);
      if (t) {
        const pre = value(d);
        const target = new Map<string, number>();
        for (const h of t.holdings) target.set(h.id, h.weight);
        if (t.sol > 0) target.set("solana", (target.get("solana") ?? 0) + t.sol);
        // Traded value = half the sum of absolute changes (each swap moves value A → B).
        const ids = new Set([...qty.keys(), ...target.keys()]);
        let moved = 0;
        for (const id of ids) {
          const cur = id === "cash" ? (qty.get("cash") ?? 0) : (qty.get(id) ?? 0) * price(id, d);
          moved += Math.abs((target.get(id) ?? 0) * pre - cur);
        }
        moved /= 2;
        const fee = moved * cost;
        const post = pre - fee;
        const next = new Map<string, number>();
        for (const [id, w] of target) {
          const p = price(id, d);
          if (p > 0) next.set(id, (w * post) / p);
        }
        qty = next;
        rebalances.push({ day: d, target: { holdings: t.holdings, sol: t.sol }, turnover: pre ? moved / pre : 0, cost: pre ? fee / pre : 0, eligible: t.eligible });
      }
    }
    nav.push(value(d));
  }
  return { from, nav, rebalances };
}

/** Buy and hold SOL from `from`, paying one swap at the start. */
export function holdSol(ds: Dataset, from: number, cost: number): number[] {
  const p0 = at(ds.sol, from, 3);
  if (p0 == null || !(p0 > 0)) return new Array(Math.max(0, ds.days - from)).fill(1);
  const out: number[] = [];
  for (let d = from; d < ds.days; d++) out.push(((1 - cost) * (at(ds.sol, d, 3) ?? p0)) / p0);
  return out;
}

export function maxDrawdown(nav: number[]): number {
  let peak = -Infinity;
  let worst = 0;
  for (const v of nav) {
    peak = Math.max(peak, v);
    worst = Math.min(worst, v / peak - 1);
  }
  return worst;
}
