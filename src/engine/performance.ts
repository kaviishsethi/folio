import { holdSol, simulate, type Picker } from "./backtest.ts";
import { DAY, type Series } from "./types.ts";

export type Charts = Map<string, [number, number][]>;
type Pick = { id: string; weight: number };
export type FrozenTarget = { frozenAt: string; holdings: Pick[]; sol: number; benchmark: string[] };

// Use dated observations only. A final intraday tick must not replace the UTC fixing.
function daily(chart: [number, number][] | undefined, start: number, days: number): Series {
  const prices: Series = Array(days).fill(null);
  for (const [t, price] of chart ?? []) {
    const d = (t - start) / DAY;
    if (Number.isInteger(d) && d >= 0 && d < days && Number.isFinite(price) && price > 0) prices[d] = price;
  }
  return prices;
}

export function currentMix(rows: Pick[], sol: number, charts: Charts, now: number) {
  const end = Math.floor(now / DAY) * DAY;
  const start = end - 30 * DAY;
  const parts = [...rows, { id: "solana", weight: sol }].map(({ id, weight }) => ({
    prices: daily(charts.get(id), start, 31),
    weight,
  }));
  if (parts.some(({ prices }) => prices.includes(null))) return [];
  const benchmark = parts[parts.length - 1].prices;
  return benchmark.map((price, d) => ({
    t: start + d * DAY,
    v: parts.reduce((sum, { prices, weight }) => sum + weight * (prices[d]! / prices[0]!), 0),
    sol: price! / benchmark[0]!,
  }));
}

/** The first complete UTC fixing after each freeze is the earliest observable entry. */
export function forwardRecord(targets: FrozenTarget[], charts: Charts, now: number, cost: number) {
  const end = Math.floor(now / DAY) * DAY;
  const schedule = targets
    .map((target) => ({
      ...target,
      start: Math.ceil(Date.parse(target.frozenAt) / DAY) * DAY,
    }))
    .filter((m) => m.start <= end);
  const from = schedule[0]?.start;
  if (from == null || from >= end) return null;
  const days = (end - from) / DAY + 1;
  const prices = new Map<string, Series>();
  const sol = daily(charts.get("solana"), from, days);
  if (sol.includes(null)) return null;
  const picks = new Map<number, FrozenTarget>();
  for (const m of schedule) picks.set((m.start - from) / DAY, m);
  const changes = [...picks.keys()];
  for (const [i, day] of changes.entries()) {
    const m = picks.get(day)!;
    if (!m.benchmark.length) return null;
    // Both the exiting and entering positions must be priceable on a change date.
    for (const id of [...m.holdings.map((h) => h.id), ...m.benchmark]) {
      const series = prices.get(id) ?? daily(charts.get(id), from, days);
      if (series.slice(day, (changes[i + 1] ?? days - 1) + 1).includes(null)) return null;
      prices.set(id, series);
    }
  }
  const ds = { days, sol, tokens: [...prices].map(([id, price]) => ({ id, price })) };
  const run = (equal: boolean) => {
    const pick: Picker = (day) => {
      const m = picks.get(day)!;
      const rows = equal ? m.benchmark.map((id) => ({ id, weight: 1 / m.benchmark.length })) : m.holdings;
      const reserve = equal ? 0 : m.sol;
      const sum = rows.reduce((w, r) => w + r.weight, reserve);
      const holdings = rows.map((r) => ({ id: r.id, weight: r.weight / sum, receipt: "", score: 1 }));
      return { holdings, sol: reserve / sum, eligible: rows.length };
    };
    return simulate(ds, pick, changes, 0, cost).nav.at(-1)! - 1;
  };
  return { from, end, basket: run(false), sol: holdSol(ds, 0, cost).at(-1)! - 1, ew: run(true) };
}
