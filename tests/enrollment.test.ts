import { it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  beginSwap,
  commitSwap,
  getEnrollment,
  updateEnrollment,
  removeEnrollments,
  mayTrade,
  type AutoEnrollment,
} from "../src/server/rebalance-store.ts";

const initial: AutoEnrollment = {
  userId: "test",
  walletId: "wallet",
  walletAddress: "address",
  basketId: "basket",
  amounts: { a: "7" },
  meta: {},
  invested: 2,
  enabled: true,
  driftThresholdPct: 2,
  lastMonth: "2026-12-01",
  enrolledAt: "2026-12-10T00:00:00Z",
  history: [],
};

it("rejects stale, revoked, paused or outstanding delegated work and protects a corrupt store", async () => {
  const dir = await mkdtemp(join(tmpdir(), "folio-test-"));
  const path = join(dir, "test.json");
  process.env.REBALANCE_STORE_PATH = path;
  try {
    const read = () => getEnrollment("test", "basket");
    await updateEnrollment("test", "basket", () => initial);
    assert.ok(mayTrade(initial, await read()));
    assert.ok(!mayTrade(initial, { ...initial, enabled: false }));
    assert.ok(!mayTrade(initial, { ...initial, pendingSwap: "request" }));
    assert.ok(!mayTrade(initial, { ...initial, walletId: "changed" }));
    await beginSwap(initial, "request");
    const pending = (await read())!;
    assert.equal(pending.pendingSwap, "request");
    assert.ok(!mayTrade(pending, pending));
    await assert.rejects(beginSwap(initial, "repeat"));
    const leg = { inputMint: "a", outputMint: "b" };
    const fill = { ok: true as const, inAmount: "1", outAmount: "8", signature: "sig" };
    await assert.rejects(commitSwap(initial, "other", leg, fill));
    const settled = await commitSwap(initial, "request", leg, fill);
    assert.deepEqual((await read())!.amounts, { a: "6", b: "8" });
    assert.ok(mayTrade(settled, await read()));
    await assert.rejects(commitSwap(initial, "request", leg, fill));
    assert.ok(!mayTrade(initial, await read()));
    await removeEnrollments("test");
    assert.ok(!mayTrade(initial, await read()));
    await writeFile(path, '{"version":2,"enrollments":null}');
    await assert.rejects(read, /store/i);
  } finally {
    delete process.env.REBALANCE_STORE_PATH;
    await rm(dir, { recursive: true, force: true });
  }
});
