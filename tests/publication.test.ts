import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { loadDatasetFromGz, loadFundamentalDataset } from "../src/server/dataset.ts";
import { basketPicker, equalWeightPicker, holdSol, monthStarts, simulate } from "../src/engine/backtest.ts";
import { BASKETS } from "../src/engine/baskets.ts";
import type { BasketsFile } from "../src/data/schema.ts";
import { DAY } from "../src/engine/types.ts";

const manifest = JSON.parse(readFileSync("data/manifest.json", "utf8"));
const file = "data/dataset.json.gz";

it("refuses a builder dataset from another publication, even with the same date", () => {
  assert.throws(() => loadDatasetFromGz(file, { ...manifest, dataset: "0".repeat(64) }), /hash/i);
  const ds = loadDatasetFromGz(file, manifest);
  const bf = JSON.parse(readFileSync("data/baskets.json", "utf8"));
  assert.equal(ds.snapshot, bf.snapshot);
  assert.equal(new Date(Date.parse(ds.start) + (ds.days - 1) * 86400000).toISOString().slice(0, 10), ds.snapshot);
});

it("reproduces every published daily backtest, SOL and equal-weight curve offline", () => {
  const ds = loadFundamentalDataset();
  const bf: BasketsFile = JSON.parse(readFileSync("data/baskets.json", "utf8"));
  for (const published of bf.baskets) {
    const def = BASKETS.find((b) => b.id === published.id)!;
    const from = (Date.parse(published.from) - Date.parse(ds.start)) / DAY;
    const months = monthStarts(ds, published.from);
    const run = simulate(ds, basketPicker(ds, def), months, from, bf.cost);
    const mix = simulate(ds, equalWeightPicker(ds, def.universe), months, from, bf.cost);
    const actual = { nav: run.nav, ew: mix.nav, sol: holdSol(ds, from, bf.cost) };
    for (const key of ["nav", "ew", "sol"] as const) {
      assert.equal(actual[key].length, published[key].length);
      actual[key].forEach((v, i) => assert.equal(Math.round(v * 1e4) / 1e4, published[key][i], `${def.id} ${key}, day ${i}`));
    }
  }
});

it("inventories later quote inputs without recursively hashing the old manifest", async () => {
  const { mkdtemp, rm, writeFile, mkdir } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { inputHashes, sha256 } = await import("../scripts/lib/snapshot.ts");
  const dir = await mkdtemp(join(tmpdir(), "folio-inputs-"));
  try {
    await mkdir(join(dir, "jup"));
    await writeFile(join(dir, "dataset.json"), "[]");
    await writeFile(join(dir, "manifest.json"), "{}");
    await writeFile(join(dir, "jup/quote.json"), "{}");
    assert.deepEqual(inputHashes(dir), { "jup/quote.json": sha256("{}") });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
