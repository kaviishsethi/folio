import assert from "node:assert/strict";
import { it } from "node:test";
import { SOL_MINT, USDC_MINT } from "../src/lib/rebalance-plan.ts";
import { applyFill, allocateBook, planBuy, fundingGap } from "../src/lib/trade.ts";

const rows = [0.25, 0.25, 0.25, 0.1501, 0.1].map((weight, i) => ({ mint: String(i), symbol: String(i), weight }));
it("allocates exactly the authorized input even when published weights round up", () => {
  const buy = planBuy(rows, 0, 100, "USDC", 0);
  assert.equal(
    buy.legs.reduce((a, l) => a + BigInt(l.amount), 0n),
    100_000_000n,
  );
  assert.equal(buy.legs.length, rows.length);
  assert.ok(buy.legs.every((l) => l.inputMint === USDC_MINT));
  assert.throws(() => planBuy(rows, 0, 100, "SOL", 0), /price/i);
  assert.throws(() => planBuy(rows.slice(1), 0, 100, "USDC", 0), /weight/i);
});
it("keeps the unswapped SOL allocation and requires real funds plus the fee reserve", () => {
  const plan = planBuy(rows.slice(0, 2), 0.5, 100, "SOL", 100);
  assert.equal(plan.keepSol?.raw, 500_000_000n);
  assert.ok(plan.legs.every((l) => l.outputMint !== SOL_MINT));
  const balance = { sol: 1_020_000_000, tokens: {} };
  assert.equal(fundingGap(plan, balance, 0n), null);
  assert.deepEqual(fundingGap(plan, balance, 1n), { needSol: 1n, needUsdc: 0n });
});

it("books kept SOL once even if the first purchase only lands on retry", () => {
  const plan = planBuy(rows.slice(0, 2), 0.5, 100, "SOL", 100);
  const fill = { ok: true as const, signature: "sig", inAmount: "250000000", outAmount: "5" };
  const first = applyFill(undefined, plan, plan.legs[0], fill, true, false, "2026-12-01");
  assert.equal(first.invested, 75);
  const last = applyFill(first, plan, plan.legs[1], fill, false, true, "2026-12-01");
  assert.equal(last.invested, 100);
  assert.equal(last.amounts[SOL_MINT], "500000000");
  assert.equal(first.amounts["1"], undefined);
});
it("allocates a token shared by baskets at most once, including integer rounding", () => {
  const pos = (qty: string) => ({ month: "2026-12-01", invested: 50, amounts: { mint: qty } });
  const book = { a: pos("12"), b: pos("8") };
  const allocated = allocateBook(book, { sol: 0, tokens: { mint: { amount: "11", decimals: 6 } } });
  assert.equal(allocated.a.amounts.mint, "6");
  assert.equal(allocated.b.amounts.mint, "5");
  assert.equal(book.a.amounts.mint, "12");
});

it("reduces cost once per confirmed sale and keeps unsold holdings after an interruption", () => {
  const previous = { month: "2026-12-01", amounts: { a: "30", b: "50", [SOL_MINT]: "20" }, invested: 80 };
  const legs = ["a", "b"].map((key, i) => ({
    key,
    inputMint: key,
    outputMint: SOL_MINT,
    amount: i ? "25" : "15",
    usd: i ? 25 : 15,
    label: key,
  }));
  const sell = { kind: "sell" as const, legs, total: 50, valueBeforeSale: 100, release: { mint: SOL_MINT, raw: 10n, usd: 10 } };
  const fill = { ok: true as const, inAmount: "15", outAmount: "1000", signature: "sig" };
  const partial = applyFill(previous, sell, legs[0], fill, true, false, previous.month);
  assert.deepEqual(partial.amounts, { a: "15", b: "50", [SOL_MINT]: "10" });
  assert.equal(partial.invested, 60);
  const complete = applyFill(
    partial,
    { ...sell, valueBeforeSale: 75 },
    legs[1],
    { ...fill, inAmount: "25" },
    false,
    true,
    previous.month,
  );
  assert.equal(complete.amounts[SOL_MINT], "10");
  assert.equal(complete.invested, 40);
});
