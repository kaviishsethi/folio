import "server-only";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { Dataset } from "@/engine/types";

let cachedDataset: Dataset | null = null;

function findCacheDatasetPath(): string | null {
  const cacheRoot = join(process.cwd(), "data", "cache");
  if (!existsSync(cacheRoot)) return null;
  const newest = readdirSync(cacheRoot)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort()
    .pop();
  if (!newest) return null;
  const file = join(cacheRoot, newest, "dataset.json");
  return existsSync(file) ? file : null;
}

function bundledGzPath(): string {
  return join(process.cwd(), "data", "dataset.json.gz");
}

/** Load a gzip-compressed Dataset snapshot from disk. */
export function loadDatasetFromGz(gzPath: string): Dataset {
  return JSON.parse(gunzipSync(readFileSync(/*turbopackIgnore: true*/ gzPath)).toString("utf8")) as Dataset;
}

/** Returns true when either a local cached snapshot or the bundled gzip snapshot is available. */
export function hasFundamentalDataset(): boolean {
  return findCacheDatasetPath() !== null || existsSync(bundledGzPath());
}

/** Load the newest cached point-in-time dataset (falling back to bundled data/dataset.json.gz) once into server memory. */
export function loadFundamentalDataset(): Dataset {
  if (cachedDataset) return cachedDataset;
  const cacheFile = findCacheDatasetPath();
  if (cacheFile) {
    cachedDataset = JSON.parse(readFileSync(/*turbopackIgnore: true*/ cacheFile, "utf8")) as Dataset;
    return cachedDataset;
  }
  const gzFile = bundledGzPath();
  if (existsSync(gzFile)) {
    cachedDataset = loadDatasetFromGz(gzFile);
    return cachedDataset;
  }
  throw new Error("Historical dataset not found. Run `npm run data` first.");
}
