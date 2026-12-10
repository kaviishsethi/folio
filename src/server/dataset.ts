import "server-only";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Dataset } from "@/engine/types";

let cachedDataset: Dataset | null = null;

/** Load the newest cached point-in-time dataset once into server memory for fast custom backtests. */
export function loadFundamentalDataset(): Dataset {
  if (cachedDataset) return cachedDataset;
  const cacheRoot = join(process.cwd(), "data", "cache");
  if (!existsSync(cacheRoot)) throw new Error("Historical dataset not found. Run `npm run data` first.");
  const newest = readdirSync(cacheRoot)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort()
    .pop();
  if (!newest) throw new Error("No cached snapshot found in data/cache/");
  const file = join(cacheRoot, newest, "dataset.json");
  if (!existsSync(file)) throw new Error(`Missing dataset.json in data/cache/${newest}`);
  cachedDataset = JSON.parse(readFileSync(file, "utf8")) as Dataset;
  return cachedDataset;
}
