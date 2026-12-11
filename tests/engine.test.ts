import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { maxDrawdown, simulate } from "../src/engine/backtest.ts";
import { customPicker } from "../src/engine/builder.ts";
import { RULES } from "../src/engine/rules.ts";
import type { Dataset, TokenData } from "../src/engine/types.ts";
import { targetWeights } from "../src/engine/weights.ts";
import {
  buildTickerIndex,
  dedupKnown,
  extractFlow,
  resolveCommonCik,
  sharesAsOf,
  trimCompanyFacts,
  ttmAndYoyAsOf,
} from "../scripts/lib/sec.ts";

function makeToken(overrides: Partial<TokenData> & { id: string }): TokenData {
  const days = 160;
  return {
    symbol: overrides.id.toUpperCase(),
    name: overrides.id,
    mint: "So11111111111111111111111111111111111111112",
    decimals: 6,
    image: null,
    delisted: false,
    apps: ["app"],
    totalSupply: 1_000_000,
    maxSupply: 1_000_000,
    price: new Array(days).fill(10),
    mcap: new Array(days).fill(100_000_000),
    volume: new Array(days).fill(5_000_000),
    revenue: new Array(days).fill(100_000),
    holders: new Array(days).fill(1000),
    ...overrides,
  };
}

describe("targetWeights", () => {
  it("caps weights at RULES.cap and allocates SOL overflow when fewer than 4 picks", () => {
    const two = targetWeights([
      { id: "a", score: 100, receipt: "" },
      { id: "b", score: 50, receipt: "" },
    ]);
    assert.equal(two.holdings.length, 2);
    assert.equal(two.holdings[0].weight, RULES.cap);
    assert.equal(two.holdings[1].weight, RULES.cap);
    assert.ok(Math.abs(two.sol - 0.5) < 1e-9);
  });

  it("water-fills uncapped scores and filters non-positive / non-finite scores", () => {
    const res = targetWeights([
      { id: "a", score: 1000, receipt: "" },
      { id: "b", score: 100, receipt: "" },
      { id: "c", score: 100, receipt: "" },
      { id: "d", score: 100, receipt: "" },
      { id: "e", score: 100, receipt: "" },
      { id: "f", score: 100, receipt: "" },
      { id: "g", score: 90, receipt: "" },
      { id: "neg", score: -10, receipt: "" },
      { id: "nan", score: Number.NaN, receipt: "" },
      { id: "inf", score: Number.POSITIVE_INFINITY, receipt: "" },
    ]);
    assert.equal(res.holdings.length, RULES.topN);
    assert.equal(res.holdings[0].weight, RULES.cap);
    for (const h of res.holdings) assert.ok(h.weight <= RULES.cap + 1e-12);
    const total = res.holdings.reduce((a, h) => a + h.weight, 0) + res.sol;
    assert.ok(Math.abs(total - 1) < 1e-9);
    assert.ok(Math.abs(res.sol) < 1e-9);
  });
});

describe("customPicker & simulate", () => {
  it("never mixes protocol and equity universes", () => {
    const days = 160;
    const ds: Dataset = {
      snapshot: "2026-12-10",
      start: "2026-01-01",
      days,
      sol: new Array(days).fill(100),
      tokens: [
        makeToken({ id: "app1", assetClass: "protocol" }),
        makeToken({ id: "app2", assetClass: "protocol", revenue: new Array(days).fill(50_000) }),
        makeToken({
          id: "eq1",
          assetClass: "equity",
          secRevenueTtm: new Array(days).fill(50_000_000_000),
          secShares: new Array(days).fill(1_000_000_000),
        }),
      ],
    };
    const protoPick = customPicker(ds, {
      universe: "protocol",
      factors: [{ id: "rev_yield", weight: 100 }],
      topN: 6,
      cap: 0.25,
      weighting: "score",
      cadence: "monthly",
      minVolume30d: 1_000_000,
      minMcap: 0,
      requireRevenue: true,
    })(140);
    assert.deepEqual(
      protoPick?.holdings.map((h) => h.id),
      ["app1", "app2"],
    );

    const eqPick = customPicker(ds, {
      universe: "equity",
      factors: [{ id: "eq_rev_yield", weight: 100 }],
      topN: 6,
      cap: 0.25,
      weighting: "score",
      cadence: "monthly",
      minVolume30d: 1_000_000,
      minMcap: 0,
      requireRevenue: true,
    })(140);
    assert.deepEqual(
      eqPick?.holdings.map((h) => h.id),
      ["eq1"],
    );
  });

  it("charges swap costs and marks delisted tokens with >30d missing price to zero", () => {
    const days = 40;
    const p = new Array(days).fill(10);
    for (let d = 5; d < days; d++) p[d] = null; // 35 days missing price -> dead after 30 days
    const ds: Dataset = {
      snapshot: "2026-02-10",
      start: "2026-01-01",
      days,
      sol: new Array(days).fill(100),
      tokens: [makeToken({ id: "dead", price: p })],
    };
    const run = simulate(
      ds,
      () => ({ holdings: [{ id: "dead", weight: 1, score: 1, receipt: "" }], sol: 0, eligible: 1 }),
      [0],
      0,
      0.01,
    );
    assert.ok(Math.abs(run.nav[0] - 0.99) < 1e-9);
    assert.ok(Math.abs(run.nav[34] - 0.99) < 1e-9); // still within PRICE_MAX_AGE (30d since day 4)
    assert.equal(run.nav[35], 0); // > 30d stale price -> 0
    assert.equal(maxDrawdown(run.nav), -1);
  });
});

describe("SEC EDGAR point-in-time helpers", () => {
  it("resolves primary common stock CIKs and rejects preferred lines", () => {
    const idx = buildTickerIndex({
      0: { cik_str: 1050446, ticker: "MSTR", title: "MicroStrategy Inc" },
      1: { cik_str: 1050446, ticker: "STRC", title: "MicroStrategy Inc Preferred" },
      2: { cik_str: 1050446, ticker: "STRK", title: "MicroStrategy Inc 8% Preferred" },
    });
    assert.equal(resolveCommonCik("MSTRX", "MicroStrategy xStock", idx), "0001050446");
    assert.equal(resolveCommonCik("STRCX", "Strategy STRC xStock", idx), null);
    assert.equal(resolveCommonCik("STRKX", "Strategy STRK PP xStock", idx), null);
  });

  it("never exposes SEC facts before filed date and scales pre-split shares", () => {
    const trimmed = trimCompanyFacts({
      cik: 123456,
      entityName: "Example Corp",
      facts: {
        "us-gaap": {
          Revenues: {
            units: {
              USD: [
                { start: "2024-01-01", end: "2024-12-31", filed: "2025-02-15", val: 1000, form: "10-K" },
                { start: "2024-01-01", end: "2024-12-31", filed: "2025-05-10", val: 1100, form: "10-K/A" },
                { start: "2023-01-01", end: "2023-12-31", filed: "2024-02-15", val: 800, form: "10-K" },
              ],
            },
          },
          WeightedAverageNumberOfDilutedSharesOutstanding: {
            units: {
              shares: [
                { end: "2025-03-31", filed: "2025-05-01", val: 500, form: "10-Q" }, // unscaled < 1M -> ignored
                { end: "2025-03-31", filed: "2025-05-01", val: 10_000_000, form: "10-Q" },
              ],
            },
          },
        },
      },
    });
    assert.ok(trimmed);
    const spans = extractFlow(trimmed, ["Revenues"]);
    assert.equal(dedupKnown(spans, "2025-02-14").length, 1); // only 2023 10-K known before 2025-02-15
    assert.equal(ttmAndYoyAsOf(spans, "2025-02-15")?.ttm, 1000);
    assert.equal(ttmAndYoyAsOf(spans, "2025-05-10")?.ttm, 1100); // restatement applies on its filed date

    const split = { ratio: 10, effectiveIso: "2025-06-01" };
    assert.equal(sharesAsOf(trimmed, "2025-05-15", split), 100_000_000);
    assert.equal(sharesAsOf(trimmed, "2025-05-15"), 10_000_000);
  });
});
