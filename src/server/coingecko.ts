import "server-only";
import { cacheLife } from "next/cache";

const BASE = "https://pro-api.coingecko.com/api/v3";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class CoinGeckoHttpError extends Error {
  constructor(
    readonly status: number,
    path: string,
  ) {
    super(`CoinGecko ${status} on ${path.split("?")[0]}`);
  }
}

/** Bounded concurrency map so CoinGecko Pro never sees unbounded request bursts. */
export async function cgPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let idx = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (idx < items.length) {
        const i = idx++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/** CoinGecko Pro call with timeout and 429/5xx retry (non-429 4xx fail immediately). The key never leaves the server. */
export async function cg<T>(path: string): Promise<T> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error("COINGECKO_API_KEY is not set");
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(BASE + path, {
        headers: { "x-cg-pro-api-key": key, accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
      });
      if (res.ok) return (await res.json()) as T;
      if ((res.status === 429 || res.status >= 500) && attempt < 2) {
        const retryAfterSec = res.status === 429 ? Number(res.headers.get("retry-after")) : NaN;
        const waitMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(5_000, Math.max(250, retryAfterSec * 1_000))
            : 500 * (attempt + 1);
        await sleep(waitMs);
        continue;
      }
      throw new CoinGeckoHttpError(res.status, path);
    } catch (e) {
      if (e instanceof CoinGeckoHttpError) throw e;
      lastErr = e instanceof Error ? e : new Error(String(e));
      if (attempt < 2) {
        await sleep(500 * (attempt + 1));
        continue;
      }
    }
  }
  throw lastErr ?? new Error(`CoinGecko failed on ${path.split("?")[0]}`);
}

/** Daily USD price chart, cached for 6h so 15m strategy refreshes don't refetch 30d history. */
async function cachedChart(id: string, days: number): Promise<[number, number][]> {
  "use cache";
  cacheLife({ stale: 3600, revalidate: 21_600, expire: 86_400 });
  const r = await cg<{ prices: [number, number][] }>(`/coins/${id}/market_chart?vs_currency=usd&days=${days}&interval=daily`);
  return r.prices;
}

/** Daily USD prices since `fromMs`; `days` is aligned to UTC midnight so cache keys stay stable throughout the day. */
export async function dailyPrices(id: string, fromMs: number): Promise<[number, number][]> {
  const todayStart = Math.floor(Date.now() / 86_400_000) * 86_400_000;
  const days = Math.max(2, Math.ceil((todayStart - fromMs) / 86_400_000) + 2);
  return cachedChart(id, days);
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

export type MarketCoin = {
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  current_price: number | null;
  market_cap: number | null;
  fully_diluted_valuation: number | null;
  total_volume: number | null;
  price_change_percentage_7d_in_currency?: number | null;
  price_change_percentage_30d_in_currency?: number | null;
};

export type OnchainTokenAttr = {
  address: string;
  name: string;
  symbol: string;
  decimals: number | null;
  image_url: string | null;
  coingecko_coin_id: string | null;
  price_usd: string | null;
  total_reserve_in_usd: string | null;
  volume_usd?: { h24?: string | null };
};

export type TrendingPoolRow = {
  id: string; // coingecko_coin_id
  symbol: string;
  name: string;
  mint: string;
  decimals: number | null;
  image: string | null;
  price: number | null;
  reserveUsd: number;
  vol24Usd: number;
  buys24: number;
  sells24: number;
  buyRatio: number;
  change24Pct: number;
};

/**
 * Protocols that officially migrated their native token & network to Solana,
 * where CoinGecko still lists their legacy origin chain first in `platforms`.
 */
const SOLANA_MIGRATED_IDS = new Set(["render-token"]);

/**
 * CoinGecko coin id -> Solana SPL mint address, plus which IDs are Solana-native
 * (primary platform is Solana, or an official full-network migration to Solana).
 * Cached for 24h because the ~18k coin directory rarely changes and is ~5MB.
 */
export async function cachedSolanaCatalog(): Promise<{ mints: Record<string, string>; nativeIds: string[] }> {
  "use cache";
  cacheLife({ stale: 3600, revalidate: 86_400, expire: 86_400 * 7 });
  const list = await cg<{ id: string; platforms?: Record<string, string | null> }[]>("/coins/list?include_platform=true");
  const mints: Record<string, string> = {};
  const nativeIds: string[] = [];
  for (const c of list) {
    const m = c.platforms?.solana;
    if (m && typeof m === "string" && m.length >= 32) {
      mints[c.id] = m;
      const primary = Object.keys(c.platforms ?? {}).find((k) => Boolean(c.platforms?.[k]));
      if (primary === "solana" || SOLANA_MIGRATED_IDS.has(c.id)) nativeIds.push(c.id);
    }
  }
  return { mints, nativeIds };
}

/** CoinGecko coin id -> Solana SPL mint address (24h cached). */
export async function cachedSolanaMints(): Promise<Record<string, string>> {
  return (await cachedSolanaCatalog()).mints;
}

/** CoinGecko category market snapshots (7d & 30d returns included). */
export async function marketCategory(category: string, perPage = 150, page = 1): Promise<MarketCoin[]> {
  return cg<MarketCoin[]>(
    `/coins/markets?vs_currency=usd&category=${encodeURIComponent(category)}&order=market_cap_desc&per_page=${perPage}&page=${page}&price_change_percentage=7d,30d`,
  );
}

const EXCLUDED_CATEGORIES = [
  "stablecoins",
  "liquid-staking-tokens",
  "wrapped-tokens",
  "bridged-tokens",
  "tokenized-stock",
  "tokenized-pre-ipo-stocks",
] as const;

/** Dynamic CoinGecko exclusion set: stablecoins, LSTs, wrapped/bridged assets, and tokenized stocks/pre-IPOs (24h cached). */
export async function cachedExcludedIds(): Promise<string[]> {
  "use cache";
  cacheLife({ stale: 3600, revalidate: 86_400, expire: 86_400 * 7 });
  const lists = await Promise.all(
    EXCLUDED_CATEGORIES.map((cat) =>
      cg<{ id: string }[]>(
        `/coins/markets?vs_currency=usd&category=${cat}&order=market_cap_desc&per_page=250&page=1`,
      ).catch((e) => {
        if (cat === "stablecoins") throw e;
        return [] as { id: string }[];
      }),
    ),
  );
  return [...new Set(lists.flatMap((rows) => rows.map((r) => r.id)))];
}

/** Dynamic list of CoinGecko meme token IDs (24h cached) so non-meme strategies never pick memes. */
export async function cachedMemeIds(): Promise<string[]> {
  "use cache";
  cacheLife({ stale: 3600, revalidate: 86_400, expire: 86_400 * 7 });
  const [memes, aiMemes] = await Promise.all([
    cg<{ id: string }[]>("/coins/markets?vs_currency=usd&category=meme-token&order=market_cap_desc&per_page=250&page=1"),
    cg<{ id: string }[]>(
      "/coins/markets?vs_currency=usd&category=ai-meme-coins&order=market_cap_desc&per_page=100&page=1",
    ).catch(() => [] as { id: string }[]),
  ]);
  return [...new Set([...memes, ...aiMemes].map((r) => r.id))];
}

/** Dynamic list of CoinGecko Pump.fun Ecosystem IDs (24h cached) so untagged Pump.fun meme launches stay out of Fair Float. */
export async function cachedPumpFunIds(): Promise<string[]> {
  "use cache";
  cacheLife({ stale: 3600, revalidate: 86_400, expire: 86_400 * 7 });
  const rows = await cg<{ id: string }[]>(
    "/coins/markets?vs_currency=usd&category=pump-fun&order=market_cap_desc&per_page=250&page=1",
  ).catch(() => [] as { id: string }[]);
  return rows.map((r) => r.id);
}

/** Batch lookup of onchain Solana DEX liquidity & SPL decimals (chunks of 30, pooled). */
export async function solanaTokensMulti(mints: string[]): Promise<Record<string, OnchainTokenAttr>> {
  const unique = [...new Set(mints.filter(Boolean))];
  const out: Record<string, OnchainTokenAttr> = {};
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += 30) chunks.push(unique.slice(i, i + 30));
  const results = await cgPool(chunks, 6, (chunk) =>
    cg<{ data?: { attributes: OnchainTokenAttr }[] }>(`/onchain/networks/solana/tokens/multi/${chunk.join(",")}`).catch(
      () => ({ data: [] }),
    ),
  );
  for (const res of results) {
    for (const item of res.data ?? []) {
      if (item.attributes?.address) out[item.attributes.address] = item.attributes;
    }
  }
  return out;
}

/** Trending Solana DEX pools (pages 1..3), deduplicated per CoinGecko token id. */
export async function solanaTrendingPools(): Promise<TrendingPoolRow[]> {
  type PoolResp = {
    data?: {
      attributes: {
        base_token_price_usd?: string | null;
        reserve_in_usd?: string | null;
        volume_usd?: { h24?: string | null };
        price_change_percentage?: { h24?: string | null };
        transactions?: { h24?: { buys?: number; sells?: number } };
      };
      relationships?: { base_token?: { data?: { id?: string } } };
    }[];
    included?: { id: string; attributes: OnchainTokenAttr }[];
  };
  const pages = await Promise.all(
    [1, 2, 3].map((p) =>
      cg<PoolResp>(`/onchain/networks/solana/trending_pools?include=base_token&page=${p}`).catch(
        (): PoolResp => ({ data: [], included: [] }),
      ),
    ),
  );
  const inc = new Map<string, OnchainTokenAttr>();
  for (const pg of pages) for (const x of pg.included ?? []) inc.set(x.id, x.attributes);

  const byId = new Map<string, TrendingPoolRow>();
  for (const pg of pages) {
    for (const p of pg.data ?? []) {
      const ref = p.relationships?.base_token?.data?.id;
      const tok = ref ? inc.get(ref) : undefined;
      if (!tok?.address || !tok.coingecko_coin_id) continue;
      const reserveUsd = Number(p.attributes.reserve_in_usd ?? 0);
      const vol24Usd = Number(p.attributes.volume_usd?.h24 ?? 0);
      const buys24 = Number(p.attributes.transactions?.h24?.buys ?? 0);
      const sells24 = Number(p.attributes.transactions?.h24?.sells ?? 0);
      const totalTx = buys24 + sells24;
      const prev = byId.get(tok.coingecko_coin_id);
      if (!prev || vol24Usd > prev.vol24Usd) {
        const rawPrice = p.attributes.base_token_price_usd ?? tok.price_usd;
        const parsedPrice = rawPrice ? Number(rawPrice) : null;
        const rawImg = tok.image_url && tok.image_url !== "missing.png" ? tok.image_url.replace("/large/", "/small/") : null;
        byId.set(tok.coingecko_coin_id, {
          id: tok.coingecko_coin_id,
          symbol: (tok.symbol || "").replace(/^\$+/, "").toUpperCase(),
          name: tok.name || tok.symbol || tok.coingecko_coin_id,
          mint: tok.address,
          decimals: tok.decimals ?? null,
          image: rawImg,
          price: parsedPrice && Number.isFinite(parsedPrice) ? parsedPrice : null,
          reserveUsd,
          vol24Usd,
          buys24,
          sells24,
          buyRatio: totalTx > 0 ? buys24 / totalTx : 0,
          change24Pct: Number(p.attributes.price_change_percentage?.h24 ?? 0),
        });
      }
    }
  }
  return [...byId.values()];
}

/** Community bullish vote % and portfolio watchlist count for one coin. */
export async function coinSentiment(
  id: string,
): Promise<{ upPct: number | null; watchlist: number } | null> {
  try {
    const d = await cg<{
      sentiment_votes_up_percentage?: number | null;
      watchlist_portfolio_users?: number | null;
    }>(`/coins/${id}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`);
    return {
      upPct: typeof d.sentiment_votes_up_percentage === "number" ? d.sentiment_votes_up_percentage : null,
      watchlist: Number(d.watchlist_portfolio_users ?? 0),
    };
  } catch {
    return null;
  }
}
