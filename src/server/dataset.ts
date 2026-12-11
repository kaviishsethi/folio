import "server-only";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { DAY, type Dataset } from "@/engine/types";
import manifest from "../../data/manifest.json" with { type: "json" };
import baskets from "../../data/baskets.json" with { type: "json" };

type Publication = { snapshot: string; dataset: string };
let cachedDataset: Dataset | undefined;

/** Hash the exact uncompressed bytes the pipeline wrote before trusting their contents. */
export function loadDatasetFromGz(path: string, expected: Publication = manifest): Dataset {
  const bytes = gunzipSync(readFileSync(/*turbopackIgnore: true*/ path));
  if (createHash("sha256").update(bytes).digest("hex") !== expected.dataset) {
    throw new Error("Historical dataset hash does not match the manifest");
  }
  const ds = JSON.parse(bytes.toString("utf8")) as Dataset;
  if (ds.snapshot !== expected.snapshot || Date.parse(ds.start) + (ds.days - 1) * DAY !== Date.parse(ds.snapshot)) {
    throw new Error("Historical dataset date does not match the manifest");
  }
  return ds;
}

/** A fetch in progress in data/cache must never change the builder's inputs. */
export function loadFundamentalDataset(): Dataset {
  if (manifest.snapshot !== baskets.snapshot) throw new Error("Basket and dataset publication dates differ");
  return (cachedDataset ??= loadDatasetFromGz(join(process.cwd(), "data", "dataset.json.gz")));
}

export function hasFundamentalDataset(): boolean {
  try {
    loadFundamentalDataset();
    return true;
  } catch {
    return false;
  }
}
