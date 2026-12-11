import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SOL_MINT,
  buildMintIndex,
  isIntervalDue,
  planRebalance,
  retWindow,
  valueHoldings,
} from "../src/lib/rebalance-plan.ts";

describe("valueHoldings & planRebalance", () => {
  const A = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const B = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
  const byMint = buildMintIndex({
    rows: [
      { id: "bonk", mint: A, symbol: "BONK", name: "Bonk", decimals: 5, image: null },
      { id: "jup", mint: B, symbol: "JUP", name: "Jupiter", decimals: 6, image: null },
    ],
  });

  it("clamps holdings to actual wallet balance and computes USD value", () => {
    const res = valueHoldings({
      amounts: { [A]: "1000000", [SOL_MINT]: "2000000000" },
      byMint,
      prices: { bonk: 2, solana: 100 },
      solPrice: 100,
      bal: {
        sol: 1_500_000_000, // wallet only has 1.5 SOL instead of 2
        tokens: { [A]: { amount: "1000000", decimals: 5 } },
      },
    });
    assert.equal(res.owned, true);
    // BONK: 10 * $2 = $20; SOL clamped to 1.5 * $100 = $150 => $170
    assert.ok(Math.abs(res.value - 170) < 1e-6);
  });

  it("plans excess->deficit legs without over-allocating and puts SOL inputs last", () => {
    const plan = planRebalance({
      kind: "strategy",
      basketMonth: "2026-12-10",
      positionMonth: "2026-12-10",
      rows: [
        { mint: A, weight: 0.5, symbol: "BONK", receipt: "signal A" },
        { mint: B, weight: 0.5, symbol: "JUP", receipt: "signal B" },
      ],
      solWeight: 0,
      lines: [
        { mint: SOL_MINT, raw: 1_000_000_000n, value: 100, symbol: "SOL", name: "Solana" },
        { mint: A, raw: 100_000_000n, value: 100, symbol: "BONK", name: "Bonk" },
      ],
      value: 200,
      byMint,
      priceOf: (m) => (m === SOL_MINT ? 100 : m === A ? 0.1 : 1),
      decimalsOf: (m) => (m === SOL_MINT ? 9 : m === A ? 5 : 6),
      driftThresholdPct: 4,
    });
    assert.equal(plan.needsRebalance, true);
    assert.equal(plan.legs.length, 1);
    assert.equal(plan.legs[0].inputMint, SOL_MINT);
    assert.equal(plan.legs[0].outputMint, B);
    assert.equal(plan.legs[0].amount, 1_000_000_000n);
  });

  it("gates fundamental manual rebalance prompt until a new month arrives", () => {
    const res = planRebalance({
      kind: "fundamental",
      basketMonth: "2026-12-01",
      positionMonth: "2026-12-01",
      rows: [
        { mint: A, weight: 0.5, symbol: "BONK" },
        { mint: B, weight: 0.5, symbol: "JUP" },
      ],
      solWeight: 0,
      lines: [
        { mint: A, raw: 900_000n, value: 90, symbol: "BONK", name: "Bonk" },
        { mint: B, raw: 10_000_000n, value: 10, symbol: "JUP", name: "Jupiter" },
      ],
      value: 100,
      byMint,
      priceOf: () => 1,
      decimalsOf: () => 6,
      gateFundamentalMonth: true,
    });
    assert.equal(res.needsRebalance, false);
  });
});

describe("retWindow & isIntervalDue", () => {
  it("returns null when requireFullSpan is true and series is too short", () => {
    const DAY = 86_400_000;
    const t0 = Date.UTC(2026, 0, 1);
    const shortSeries = Array.from({ length: 60 }, (_, i) => ({ t: t0 + i * DAY, v: 1 + i * 0.01 }));
    assert.equal(retWindow(shortSeries, 365, true), null);
    const r30 = retWindow(shortSeries, 30, true);
    assert.ok(r30 != null && r30 > 0);
  });

  it("evaluates monthly fundamental and timed strategy schedules accurately", () => {
    assert.equal(
      isIntervalDue(
        { interval: "monthly", lastMonth: "2026-11-01", enrolledAt: "2026-11-01T00:00:00Z" },
        { kind: "fundamental", month: "2026-12-01" },
      ).due,
      true,
    );
    assert.equal(
      isIntervalDue(
        { interval: "monthly", lastMonth: "2026-12-01", enrolledAt: "2026-12-01T00:00:00Z" },
        { kind: "fundamental", month: "2026-12-01" },
      ).due,
      false,
    );

    const anchor = Date.UTC(2026, 11, 10, 0, 0, 0);
    const notDue = isIntervalDue(
      { interval: "daily", lastMonth: "2026-12-10", lastRebalancedAt: new Date(anchor).toISOString(), enrolledAt: new Date(anchor).toISOString() },
      { kind: "strategy", month: "2026-12-10" },
      anchor + 12 * 3600_000,
    );
    assert.equal(notDue.due, false);
    assert.ok(notDue.nextDueAt);

    const due = isIntervalDue(
      { interval: "daily", lastMonth: "2026-12-10", lastRebalancedAt: new Date(anchor).toISOString(), enrolledAt: new Date(anchor).toISOString() },
      { kind: "strategy", month: "2026-12-10" },
      anchor + 24 * 3600_000,
    );
    assert.equal(due.due, true);
    const afterNoDrift = isIntervalDue(
      { interval: "daily", lastMonth: "2026-12-10", enrolledAt: new Date(anchor).toISOString(), lastCheckedAt: new Date(anchor + 24 * 3600_000).toISOString() },
      { kind: "strategy", month: "2026-12-11" },
      anchor + 25 * 3600_000,
    );
    assert.equal(afterNoDrift.due, false);
  });
});
