import { RULES } from "./rules.ts";

export type Scored = { id: string; score: number; receipt: string };
export type Holding = Scored & { weight: number };
export type Target = { holdings: Holding[]; sol: number };

/**
 * Rank by score, allocate by rawWeight (defaults to score) up to the cap. Weight the cap cannot place (fewer than 4 picks) stays in SOL.
 */
export function targetWeights(
  scored: (Scored & { rawWeight?: number })[],
  topN: number = RULES.topN,
  cap: number = RULES.cap,
): Target {
  const picks = scored
    .map((s) => ({ ...s, rawWeight: s.rawWeight ?? s.score }))
    .filter((s) => s.score > 0 && Number.isFinite(s.score) && s.rawWeight > 0 && Number.isFinite(s.rawWeight))
    .sort((a, b) => b.score - a.score)
    .slice(0, topN);
  const w = new Map<string, number>();
  let free = picks.slice();
  let room = 1;
  // Water-fill: give each uncapped pick its score share of what is left; pin any
  // pick that exceeds the cap and repeat until nothing exceeds it.
  for (;;) {
    const total = free.reduce((a, p) => a + p.rawWeight, 0);
    const over = free.filter((p) => (room * p.rawWeight) / total > cap);
    if (over.length === 0 || total === 0) {
      for (const p of free) w.set(p.id, total ? (room * p.rawWeight) / total : 0);
      break;
    }
    for (const p of over) w.set(p.id, cap);
    room -= over.length * cap;
    free = free.filter((p) => !over.includes(p));
    if (free.length === 0) break;
  }
  const holdings = picks.map(({ id, score, receipt }) => ({ id, score, receipt, weight: w.get(id) ?? 0 }));
  const placed = holdings.reduce((a, h) => a + h.weight, 0);
  return { holdings, sol: Math.max(0, 1 - placed) };
}
