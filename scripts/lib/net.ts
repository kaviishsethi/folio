// Disk-cached HTTP for the data pipeline. One immutable snapshot per date:
// a response is fetched once, written to data/cache/<snapshot>/, and reused.
import { getJupHeaders, JUPITER_SWAP } from "../../src/server/jupiter-api.ts";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const ROOT = new URL("../../", import.meta.url).pathname;
// Fetching starts a snapshot for today (UTC); every other script reads the newest one.
const today = new Date().toISOString().slice(0, 10);
const newest = () => {
  const dir = join(ROOT, "data/cache");
  return existsSync(dir) ? readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop() : undefined;
};
export const SNAPSHOT = process.env.SNAPSHOT ?? (process.env.FETCH ? today : (newest() ?? today));
export const CACHE = join(ROOT, "data/cache", SNAPSHOT);

const CG_BASE = "https://pro-api.coingecko.com/api/v3";

const envFile = join(ROOT, ".env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// CoinGecko Analyst allows 500 calls/min; stay under it with a simple spacer.
let lastCg = 0;
async function spaceCg() {
  const wait = lastCg + 150 - Date.now();
  if (wait > 0) await sleep(wait);
  lastCg = Date.now();
}

async function getJson(url: string, headers: Record<string, string>, cg: boolean): Promise<unknown> {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (cg) await spaceCg();
    const res = await fetch(url, { headers });
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    if (res.status === 429 || res.status >= 500) {
      await sleep(2000 * (attempt + 1));
      continue;
    }
    const body = await res.text();
    // CoinGecko answers some unknown ids with 400/422; treat as missing, but never cache 401 auth errors.
    if (res.status === 400 || res.status === 422) return { __error: res.status, body };
    throw new Error(`${res.status} ${url}: ${body.slice(0, 200)}`);
  }
  throw new Error(`gave up: ${url}`);
}

function cachePath(key: string) {
  return join(CACHE, key.replace(/[^a-zA-Z0-9._/-]/g, "_") + ".json");
}

/** True if `key` is already in this snapshot (so fetching it makes no network call). */
export const isCached = (key: string) => existsSync(cachePath(key));

export async function cached<T>(key: string, url: string, cg = false): Promise<T> {
  const p = cachePath(key);
  if (existsSync(p)) return JSON.parse(readFileSync(p, "utf8")) as T;
  const headers: Record<string, string> = { accept: "application/json" };
  if (cg) {
    const key = process.env.COINGECKO_API_KEY;
    if (!key) throw new Error("COINGECKO_API_KEY missing (put it in .env.local)");
    headers["x-cg-pro-api-key"] = key;
  }
  if (url.startsWith(`${JUPITER_SWAP}/`)) Object.assign(headers, getJupHeaders());
  const data = await getJson(cg ? CG_BASE + url : url, headers, cg);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(data));
  return data as T;
}

/** Sequential, cached quote sampling. Never replay a trade to measure costs. */
export async function sampleQuote(key: string, inputMint: string, outputMint: string, amount: string | number) {
  if (!isCached(key)) await sleep(process.env.JUPITER_API_KEY ? 1050 : 2050);
  const q = new URLSearchParams({ inputMint, outputMint, amount: String(amount) });
  return cached<{ outAmount?: string } | null>(key, `${JUPITER_SWAP}/order?${q}`);
}

// SEC Fair Access: at most 10 requests/s and a declared User-Agent. www.sec.gov
// (company_tickers.json) rejects any User-Agent without a contact email, and both
// hosts reject one containing a URL, so set SEC_USER_AGENT="Folio you@example.com".
const SEC_UA = process.env.SEC_USER_AGENT ?? "Folio/1.0 (kaviishsethi/folio)";
let lastSec = 0;

/**
 * Cached SEC EDGAR JSON. `transform` runs before the write, so the snapshot keeps
 * only what the pipeline uses. 404 caches null; other errors throw uncached.
 */
export async function secCached<T>(key: string, url: string, transform?: (raw: unknown) => T): Promise<T | null> {
  const p = cachePath(key);
  if (existsSync(p)) return JSON.parse(readFileSync(p, "utf8")) as T | null;
  let data: T | null = null;
  for (let attempt = 0; ; attempt++) {
    const wait = lastSec + 150 - Date.now();
    if (wait > 0) await sleep(wait);
    lastSec = Date.now();
    const res = await fetch(url, { headers: { accept: "application/json", "user-agent": SEC_UA } });
    if (res.ok) {
      const raw: unknown = await res.json();
      data = transform ? transform(raw) : (raw as T);
      break;
    }
    if (res.status === 404) break;
    if ((res.status === 429 || res.status >= 500) && attempt < 5) {
      await sleep(2000 * (attempt + 1));
      continue;
    }
    throw new Error(`${res.status} ${url} (SEC_USER_AGENT must name you and a contact email)`);
  }
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(data));
  return data;
}

/** Cached Solana JSON-RPC call. */
export async function rpcCached<T>(key: string, method: string, params: unknown[]): Promise<T | null> {
  const p = cachePath(key);
  if (existsSync(p)) return JSON.parse(readFileSync(p, "utf8")) as T;
  const url = process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (res.ok) {
      const data = await res.json();
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, JSON.stringify(data));
      return data as T;
    }
    await sleep(1500 * (attempt + 1));
  }
  return null;
}

export const cg = <T>(key: string, path: string) => cached<T>(key, path, true);

export async function pool<T, R>(items: T[], n: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}
