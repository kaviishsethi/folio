import "server-only";
import { cacheLife } from "next/cache";

const BASE = "https://pro-api.coingecko.com/api/v3";

/** CoinGecko Pro call. The key never leaves the server. */
export async function cg<T>(path: string): Promise<T> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error("COINGECKO_API_KEY is not set");
  const res = await fetch(BASE + path, {
    headers: { "x-cg-pro-api-key": key, accept: "application/json" },
  });
  if (!res.ok) throw new Error(`CoinGecko ${res.status} on ${path.split("?")[0]}`);
  return res.json() as Promise<T>;
}

/** Daily USD prices since `fromMs`; the last point is the current price. */
export async function dailyPrices(id: string, fromMs: number): Promise<[number, number][]> {
  const days = Math.max(2, Math.ceil((Date.now() - fromMs) / 86_400_000) + 1);
  const r = await cg<{ prices: [number, number][] }>(`/coins/${id}/market_chart?vs_currency=usd&days=${days}&interval=daily`);
  return r.prices;
}

export async function simplePrices(ids: string[]): Promise<Record<string, number>> {
  if (ids.length === 0) return {};
  const r = await cg<Record<string, { usd?: number }>>(`/simple/price?vs_currencies=usd&ids=${ids.join(",")}`);
  return Object.fromEntries(Object.entries(r).flatMap(([k, v]) => (v.usd ? [[k, v.usd]] : [])));
}

/** simplePrices, cached for a minute per id set (the /api/prices route). */
export async function cachedPrices(idsKey: string): Promise<Record<string, number>> {
  "use cache";
  cacheLife({ stale: 30, revalidate: 60, expire: 600 });
  return simplePrices(idsKey ? idsKey.split(",") : []);
}
