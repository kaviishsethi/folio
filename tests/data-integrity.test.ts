import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { BasketsFile, LiveFile } from "../src/data/schema.ts";
import { BASKETS } from "../src/engine/baskets.ts";
import { RULES } from "../src/engine/rules.ts";
import { STRATEGIES } from "../src/engine/strategies.ts";
import { loadDatasetFromGz } from "../src/server/dataset.ts";
import { isMint } from "../src/server/jupiter.ts";

const ROOT = process.cwd();

describe("committed dataset, snapshots & covers integrity", () => {
  it("loads bundled data/dataset.json.gz cleanly without needing data/cache", () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, "data/manifest.json"), "utf8")) as { snapshot: string };
    const ds = loadDatasetFromGz(join(ROOT, "data/dataset.json.gz"));
    assert.equal(ds.snapshot, manifest.snapshot);
    assert.ok(ds.tokens.length >= 150);
    assert.ok(ds.sol.some((p) => p != null && p > 0));
    for (const t of ds.tokens) {
      assert.equal(isMint(t.mint), true, `invalid mint for ${t.id}`);
      assert.ok(typeof t.decimals === "number" && Number.isInteger(t.decimals) && t.decimals >= 0 && t.decimals <= 18, `invalid decimals for ${t.id}`);
    }
  });

  it("keeps baskets.json, live.json, and cover images synchronized", () => {
    const bf = JSON.parse(readFileSync(join(ROOT, "data/baskets.json"), "utf8")) as BasketsFile;
    const lf = JSON.parse(readFileSync(join(ROOT, "data/live.json"), "utf8")) as LiveFile;

    assert.ok(Object.keys(bf.tokens).length > 0);
    for (const [id, meta] of Object.entries(bf.tokens)) {
      assert.equal(isMint(meta.mint), true, `invalid mint in baskets.json for ${id}`);
      assert.ok(
        typeof meta.decimals === "number" && Number.isInteger(meta.decimals) && meta.decimals >= 0 && meta.decimals <= 18,
        `invalid decimals in baskets.json for ${id}`,
      );
    }

    for (const def of BASKETS) {
      assert.ok(
        bf.baskets.some((b) => b.id === def.id),
        `missing ${def.id} in data/baskets.json`,
      );
      assert.ok(
        lf.months.some((m) => Boolean(m.baskets[def.id])),
        `missing ${def.id} in data/live.json`,
      );
      assert.equal(existsSync(join(ROOT, `public/covers/dots/${def.id}.jpg`)), true, `missing dot cover for ${def.id}`);
    }

    for (const strat of STRATEGIES) {
      assert.equal(existsSync(join(ROOT, `public/covers/${strat.id}.jpg`)), true, `missing cover for ${strat.id}`);
    }

    for (const m of lf.months) {
      for (const [id, b] of Object.entries(m.baskets)) {
        let sum = b.sol;
        for (const h of b.holdings) {
          assert.ok(h.weight > 0 && h.weight <= RULES.cap + 1e-6, `out-of-bounds weight for ${id}:${h.id}`);
          sum += h.weight;
        }
        assert.ok(Math.abs(sum - 1) <= 0.002, `weights + sol do not sum to 1 for ${id} (${sum})`);
      }
    }
  });
});
