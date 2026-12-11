import assert from "node:assert/strict";
import { it } from "node:test";
import { checkOrder, settlement } from "../src/lib/settlement.ts";
import { PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { runLegs, type LegResult } from "../src/lib/swaps.ts";

const leg = { inputMint: "USDC", outputMint: "SOL", amount: "100" };
const order = { ...leg, inAmount: "100", outAmount: "250", requestId: "id", transaction: "tx" };

it("requires the selected pair and exact budget before requesting a signature", () => {
  assert.doesNotThrow(() => checkOrder(order, leg));
  for (const bad of [{ inAmount: "101" }, { outputMint: "OTHER" }, { errorCode: 1 }, { outAmount: "0" }, { requestId: "" }]) {
    assert.throws(() => checkOrder({ ...order, ...bad }, leg));
  }
});

it("distinguishes uncertain execution from a rejected swap and never books the quote", () => {
  const success = { status: "Success", signature: "a".repeat(88), inputAmountResult: "100", outputAmountResult: "248" };
  assert.deepEqual(settlement(success, "100"), { ok: true, signature: success.signature, inAmount: "100", outAmount: "248" });
  for (const body of [
    null,
    {},
    { ...success, outputAmountResult: undefined },
    { ...success, inputAmountResult: "101" },
    { status: "Failed", code: -1001 },
  ]) {
    assert.match(JSON.stringify(settlement(body, "100")), /uncertain/);
  }
});

const payerKey = new PublicKey(new Uint8Array(32).fill(7));
const tx = new VersionedTransaction(
  new TransactionMessage({
    payerKey,
    recentBlockhash: "11111111111111111111111111111111",
    instructions: [],
  }).compileToV0Message(),
);
const transaction = Buffer.from(tx.serialize()).toString("base64");

it("never requests a smaller basket signature when one transaction is malformed", async (t) => {
  const calls: LegResult[] = [];
  const legs = ["a", "b"].map((key) => ({ ...leg, key, outputMint: key }));
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const out = new URL(url, "http://localhost").searchParams.get("outputMint");
    return Response.json({ ...order, outputMint: out, transaction: out === "a" ? transaction : "malformed" });
  });
  let signCalls = 0;
  await runLegs(
    legs,
    payerKey.toBase58(),
    async (batch) => {
      signCalls++;
      return batch;
    },
    (_, r) => {
      if (typeof r === "object") calls.push(r);
    },
  );
  assert.equal(signCalls, 0);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((r) => !r.ok && !r.uncertain));
});

it("does not resubmit or mark an interrupted settlement retryable", async (t) => {
  let attempts = 0;
  const results: LegResult[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.startsWith("/api/order")) return Response.json({ ...order, transaction });
    attempts++;
    throw Error("timeout");
  });
  await runLegs(
    [{ ...leg, key: "a" }],
    payerKey.toBase58(),
    async (txs) => {
      txs[0].signatures[0].fill(1);
      return txs;
    },
    (_, r) => {
      if (typeof r === "object") results.push(r);
    },
  );
  assert.equal(attempts, 1);
  assert.ok(results.length === 1 && !results[0].ok && results[0].uncertain);
});
