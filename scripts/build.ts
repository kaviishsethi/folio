// Step 2: measure swap costs, run every basket's backtest, write data/baskets.json.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { CACHE, ROOT, cached, isCached } from "./lib/net.ts";
import { BASKETS } from "../src/engine/baskets.ts";
import { at } from "../src/engine/series.ts";
import type { Dataset } from "../src/engine/types.ts";
import {
  basketPicker, eligible, equalWeightPicker, firstFullMonth, holdSol, inUniverse, maxDrawdown, monthStarts, simulate,
} from "../src/engine/backtest.ts";
import type { BasketsFile, LiveFile } from "../src/data/schema.ts";
import { targetWeights } from "../src/engine/weights.ts";
import { RULES } from "../src/engine/rules.ts";

// Null control: the same rules with random scores. Seeded, so runs repeat exactly.
const RANDOM_RUNS = 500;
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const ds: Dataset = JSON.parse(readFileSync(join(CACHE, "dataset.json"), "utf8"));
const start = Date.parse(ds.start + "T00:00:00Z");
const iso = (d: number) => new Date(start + d * 86_400_000).toISOString().slice(0, 10);
const months = monthStarts(ds, "2023-01-01");
const lastMonth = months[months.length - 1];
const SOL_MINT = "So11111111111111111111111111111111111111112";

// ---- Swap cost: Jupiter round trip at $1,000 for every token tradable now ----
type Order = { outAmount?: string; error?: string };
const solPrice = at(ds.sol, ds.days - 1, 3)!;
const lamports = Math.round((1000 / solPrice) * 1e9);
// Solana app tokens only, so the charged cost stays comparable with earlier snapshots.
const live = ds.tokens.filter((t) => inUniverse(t, "protocol") && eligible(t, lastMonth));
const costs: { symbol: string; oneWay: number }[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// lite-api.jup.ag rate-limits bursts; space out calls that are not cached yet.
const jup = async (key: string, url: string) => {
  if (!isCached(key)) await sleep(350);
  return cached<Order>(key, url);
};
for (const t of live) {
  const there = await jup(`jup/q/${t.mint}/buy`, `https://lite-api.jup.ag/ultra/v1/order?inputMint=${SOL_MINT}&outputMint=${t.mint}&amount=${lamports}`);
  if (!there?.outAmount) continue;
  const back = await jup(`jup/q/${t.mint}/sell`, `https://lite-api.jup.ag/ultra/v1/order?inputMint=${t.mint}&outputMint=${SOL_MINT}&amount=${there.outAmount}`);
  if (!back?.outAmount) continue;
  costs.push({ symbol: t.symbol, oneWay: (1 - Number(back.outAmount) / lamports) / 2 });
}
costs.sort((a, b) => a.oneWay - b.oneWay);
if (costs.length === 0) throw new Error("No Jupiter swap quotes succeeded");
const q = (f: number) => costs[Math.min(costs.length - 1, Math.floor(f * costs.length))].oneWay;
// Charge the 75th percentile: worse than a typical token today, since liquidity
// was thinner in the past and the backtest cannot quote the past.
const COST = Math.max(0.003, q(0.75));
console.log(`swap cost one-way at $1,000: median ${(q(0.5) * 100).toFixed(2)}%, p75 ${(q(0.75) * 100).toFixed(2)}%, charged ${(COST * 100).toFixed(2)}% (${costs.length} tokens quoted)`);

// ---- Backtests ----
const round = (xs: number[]) => xs.map((x) => Math.round(x * 1e4) / 1e4);
const used = new Set<string>();
const baskets: BasketsFile["baskets"] = [];
for (const b of BASKETS) {
  const universe = b.universe ?? "protocol";
  const pick = basketPicker(ds, b);
  const from = firstFullMonth(ds, pick, months);
  if (from == null) {
    console.log(`${b.id}: never fills ${RULES.topN} slots — skipped`);
    continue;
  }
  const run = simulate(ds, pick, months, from, COST);
  const ew = simulate(ds, equalWeightPicker(ds, universe), months, from, COST);
  const sol = holdSol(ds, from, COST);
  const lastOf = (xs: number[]) => xs[xs.length - 1];
  const rand = rng(42);
  const randomEnds: number[] = [];
  for (let i = 0; i < RANDOM_RUNS; i++) {
    const randomPick = (d: number) => {
      const pool = ds.tokens.filter((t) => inUniverse(t, universe) && eligible(t, d) && b.metric(t, d));
      return { ...targetWeights(pool.map((t) => ({ id: t.id, score: rand(), receipt: "" }))), eligible: pool.length };
    };
    const r = simulate(ds, randomPick, months, from, COST);
    randomEnds.push(lastOf(r.nav));
  }
  const beat = randomEnds.filter((x) => x < lastOf(run.nav)).length / RANDOM_RUNS;
  for (const r of run.rebalances) for (const h of r.target.holdings) used.add(h.id);
  baskets.push({
    id: b.id,
    from: iso(from),
    months: run.rebalances.map((r, i) => ({
      date: iso(r.day),
      out: (i === 0 ? [] : run.rebalances[i - 1].target.holdings)
        .filter((h) => !r.target.holdings.some((x) => x.id === h.id))
        .map((h) => {
          const t = ds.tokens.find((x) => x.id === h.id)!;
          if (!eligible(t, r.day)) return { id: h.id, receipt: "below the liquidity floor" };
          const s = b.metric(t, r.day);
          return { id: h.id, receipt: s ? `${s.receipt} · out of the top ${RULES.topN}` : "not scored this month (no data or score ≤ 0)" };
        }),
      holdings: r.target.holdings.map((h) => ({ id: h.id, weight: Math.round(h.weight * 1e4) / 1e4, receipt: h.receipt })),
      sol: Math.round(r.target.sol * 1e4) / 1e4,
      eligible: r.eligible,
      turnover: Math.round(r.turnover * 1e3) / 1e3,
    })),
    nav: round(run.nav),
    sol: round(sol),
    ew: round(ew.nav),
    stats: {
      ret: lastOf(run.nav) - 1,
      sol: lastOf(sol) - 1,
      ew: lastOf(ew.nav) - 1,
      maxDrawdown: maxDrawdown(run.nav),
      avgTurnover: run.rebalances.slice(1).reduce((a, r) => a + r.turnover, 0) / Math.max(1, run.rebalances.length - 1),
      beatRandom: beat,
      randomRuns: RANDOM_RUNS,
    },
  });
  const s = baskets[baskets.length - 1].stats;
  const f = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(0)}%`;
  console.log(`${b.name.padEnd(13)} from ${iso(from)}  basket ${f(s.ret)}  SOL ${f(s.sol)}  equal-weight ${f(s.ew)}  worst drop ${f(s.maxDrawdown)}  turnover/mo ${(s.avgTurnover * 100).toFixed(0)}%  beats ${(s.beatRandom * 100).toFixed(0)}% of random`);
}

const ewNow = equalWeightPicker(ds, "protocol")(lastMonth);
const ewEqNow = equalWeightPicker(ds, "equity")(lastMonth);
for (const h of [...(ewNow?.holdings ?? []), ...(ewEqNow?.holdings ?? [])]) used.add(h.id);
// Keep metadata for every token already frozen in the live record.
const livePath = join(ROOT, "data/live.json");
if (existsSync(livePath)) {
  const lf: LiveFile = JSON.parse(readFileSync(livePath, "utf8"));
  for (const m of lf.months) {
    for (const id of [...m.equalWeight, ...(m.equalWeightEquity ?? [])]) used.add(id);
    for (const b of Object.values(m.baskets)) for (const h of [...b.holdings, ...(b.out ?? [])]) used.add(h.id);
  }
}
const out: BasketsFile = {
  snapshot: ds.snapshot,
  start: ds.start,
  cost: COST,
  costSample: costs.length,
  universe: ds.tokens.filter((t) => inUniverse(t, "protocol")).length,
  equityUniverse: ds.tokens.filter((t) => t.assetClass === "equity").length,
  equitySecUniverse: ds.tokens.filter((t) => t.assetClass === "equity" && t.secCik).length,
  tokens: Object.fromEntries(
    ds.tokens
      .filter((t) => used.has(t.id))
      .map((t) => [
        t.id,
        {
          symbol: t.symbol, name: t.name, mint: t.mint, decimals: t.decimals, image: t.image,
          ...(t.assetClass ? { assetClass: t.assetClass } : {}),
          ...(t.issuer ? { issuer: t.issuer } : {}),
        },
      ]),
  ),
  baskets,
  equalWeight: { date: iso(lastMonth), ids: (ewNow?.holdings ?? []).map((h) => h.id) },
  equalWeightEquity: { date: iso(lastMonth), ids: (ewEqNow?.holdings ?? []).map((h) => h.id) },
};
const missing = [...used].filter((id) => !out.tokens[id]);
if (missing.length) throw new Error(`no dataset entry for referenced tokens: ${missing.join(", ")}`);
writeFileSync(join(ROOT, "data/baskets.json"), JSON.stringify(out));
writeFileSync(join(ROOT, "data/dataset.json.gz"), gzipSync(readFileSync(join(CACHE, "dataset.json")), { level: 9 }));
const manifest = JSON.parse(readFileSync(join(CACHE, "manifest.json"), "utf8"));
writeFileSync(join(ROOT, "data/manifest.json"), JSON.stringify({ snapshot: manifest.snapshot, dataset: manifest.dataset, files: Object.keys(manifest.files).length, filesSha256: manifest.files }, null, 1));
console.log(`wrote data/baskets.json (${(JSON.stringify(out).length / 1e3).toFixed(0)} kB)`);
