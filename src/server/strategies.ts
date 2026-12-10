import "server-only";
import { STRATEGIES, type StrategyDef } from "@/engine/strategies";
import { targetWeights, type Scored } from "@/engine/weights";
import { DAY } from "@/engine/types";
import type { TokenMeta } from "@/data/schema";
import {
  cachedExcludedIds,
  cachedMemeIds,
  cachedPumpFunIds,
  cachedSolanaCatalog,
  cgPool,
  coinSentiment,
  dailyPrices,
  marketCategory,
  solanaTokensMulti,
  solanaTrendingPools,
  type MarketCoin,
  type TrendingPoolRow,
} from "./coingecko";
import type { BasketView, Point, Row } from "./live";

const usdCompact = (x: number) =>
  x >= 1e9 ? `$${(x / 1e9).toFixed(1)}B` : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : `$${Math.round(x / 1e3)}k`;

const signedPct = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}%`;

const EXPLICIT_EXCLUDED_IDS = new Set([
  "solana",
  "wrapped-solana",
  "bitcoin",
  "wrapped-bitcoin",
  "coinbase-wrapped-btc",
  "ignition-fbtc",
  "lombard-staked-btc",
  "zeus-network-zbtc",
  "tbtc",
  "ethereum",
  "weth",
  "wrapped-steth",
  "coinbase-wrapped-staked-eth",
  "jito-staked-sol",
  "msol",
  "jupiter-staked-sol",
  "binance-staked-sol",
  "bybit-staked-sol",
  "marinade-staked-sol",
  "blazestake-staked-sol",
  "socean-staked-sol",
  "sanctum-infinity",
  "drift-staked-sol",
  "helius-staked-sol",
  "bonk-staked-sol",
  "dfdv-staked-sol",
  "phantom-staked-sol",
  "the-vault-staked-sol",
  "jpool",
  "gate-staked-sol",
  "mexc-staked-sol",
  "lido-staked-sol",
  "jupiter-perpetuals-liquidity-provider-token",
  "hastra-prime",
  "hastra-auto",
  "hastra-wrapped-ylds",
  "payfi-strategy-token-usdc",
  "starknet",
]);

function isExcludedAsset(c: { id: string; symbol: string; name: string }, excludedIds: Set<string>): boolean {
  const id = (c.id || "").toLowerCase();
  const sym = (c.symbol || "").replace(/^\$+/, "").toLowerCase();
  const name = (c.name || "").toLowerCase();
  if (excludedIds.has(id) || EXPLICIT_EXCLUDED_IDS.has(id)) return true;
  if (
    /^(sol|wsol|btc|wbtc|cbbtc|fbtc|tbtc|zbtc|eth|weth|usdc|usdt|usds|usd1|usdg|usde|usdy|pyusd|fdusd|dai|eurc|jlp|msol|jitosol|jupsol|bnsol|bbsol|inf|bsol|dsol|hsol|vsol|jsol|psol|ssol|gtsol|mxsol|dfdvsol|bonksol|hylosol|bgsol)$/i.test(
      sym,
    )
  ) {
    return true;
  }
  if (
    /(usd|eurc|wrapped|staked|bridged|securities|tokenized|xstock|pre-ipo|preipo|gold|silver|treasury|yield|perp.*lp|\bjlp\b)/i.test(
      `${id} ${name}`,
    )
  ) {
    return true;
  }
  return false;
}

type EnrichedCoin = MarketCoin & {
  mint: string;
  decimals: number;
  dexReserveUsd: number;
  dexVol24Usd: number;
};

/** Compute a 30-day weighted current-mix price curve normalized to 1.0 on day 0, with SOL benchmark. */
function buildMixSeries(
  rows: { id: string; weight: number }[],
  solWeight: number,
  charts: Map<string, [number, number][]>,
  nowMs: number,
): Point[] {
  const DAYS = 31;
  const startDay = Math.floor(nowMs / DAY) * DAY - (DAYS - 1) * DAY;

  // Map each token's prices onto daily buckets [0..DAYS-1] with carry-forward.
  const aligned = new Map<string, number[]>();
  const needed = new Set(rows.map((r) => r.id));
  needed.add("solana");

  for (const id of needed) {
    const raw = charts.get(id) ?? [];
    if (raw.length < 2) continue;
    const buckets: (number | null)[] = new Array(DAYS).fill(null);
    for (const [ts, price] of raw) {
      if (!Number.isFinite(price) || price <= 0) continue;
      const idx = Math.floor((ts - startDay) / DAY);
      if (idx >= 0 && idx < DAYS) buckets[idx] = price;
    }
    // Forward-fill then back-fill small gaps so newly listed tokens don't produce NaN.
    let last: number | null = null;
    for (let i = 0; i < DAYS; i++) {
      if (buckets[i] != null) last = buckets[i];
      else if (last != null) buckets[i] = last;
    }
    const firstValid = buckets.find((x) => x != null) ?? null;
    if (firstValid == null) continue;
    for (let i = 0; i < DAYS; i++) {
      if (buckets[i] == null) buckets[i] = firstValid;
    }
    aligned.set(id, buckets as number[]);
  }

  const parts: { series: number[]; weight: number }[] = [];
  for (const r of rows) {
    const s = aligned.get(r.id);
    if (s) parts.push({ series: s, weight: r.weight });
  }
  const solSeries = aligned.get("solana");
  if (solWeight > 0 && solSeries) {
    parts.push({ series: solSeries, weight: solWeight });
  }
  if (parts.length === 0) return [];

  const totalW = parts.reduce((a, p) => a + p.weight, 0) || 1;
  const out: Point[] = [];
  for (let d = 0; d < DAYS; d++) {
    let val = 0;
    for (const p of parts) {
      val += (p.weight / totalW) * (p.series[d] / p.series[0]);
    }
    const sol = solSeries ? solSeries[d] / solSeries[0] : undefined;
    out.push({ t: startDay + d * DAY, v: val, ...(sol != null ? { sol } : {}) });
  }
  return out;
}

type LlamaProto = {
  name: string;
  category?: string | null;
  gecko_id?: string | null;
  parentProtocol?: string | null;
  tvl?: number | null;
  chainTvls?: Record<string, number>;
};
type LlamaLite = { parentProtocols?: { id: string; gecko_id?: string | null }[] };
type LlamaFeeOverview = {
  protocols?: { name: string; category?: string | null; gecko_id?: string | null; parentProtocol?: string | null; total30d?: number | null }[];
};

const isNonDefiLlamaCategory = (cat?: string | null) =>
  Boolean(cat && (/^(cex|chain)$/i.test(cat.trim()) || /bridge/i.test(cat)));

async function fetchLlamaSolanaMetrics(): Promise<{ tvl: Map<string, number>; fees30d: Map<string, number> }> {
  const [protosRes, liteRes, feesRes] = await Promise.all([
    fetch("https://api.llama.fi/protocols", { signal: AbortSignal.timeout(12_000) })
      .then((r) => (r.ok ? (r.json() as Promise<LlamaProto[]>) : ([] as LlamaProto[])))
      .catch(() => [] as LlamaProto[]),
    fetch("https://api.llama.fi/lite/protocols2", { signal: AbortSignal.timeout(12_000) })
      .then((r) => (r.ok ? (r.json() as Promise<LlamaLite>) : ({} as LlamaLite)))
      .catch(() => ({} as LlamaLite)),
    fetch("https://api.llama.fi/overview/fees/solana?dataType=dailyFees&excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true", { signal: AbortSignal.timeout(12_000) })
      .then((r) => (r.ok ? (r.json() as Promise<LlamaFeeOverview>) : ({} as LlamaFeeOverview)))
      .catch(() => ({} as LlamaFeeOverview)),
  ]);
  const parentGecko = new Map((liteRes.parentProtocols ?? []).map((p) => [p.id, p.gecko_id ?? null]));
  const ownGecko = new Map(protosRes.map((p) => [p.name, p.gecko_id ?? null]));
  const ownCategory = new Map(protosRes.map((p) => [p.name, p.category ?? null]));

  // Aggregate Solana TVL and total TVL per token, excluding CEX custody, L1 chains, and cross-chain bridges.
  const solTvlById = new Map<string, number>();
  const totTvlById = new Map<string, number>();
  for (const p of protosRes) {
    if (isNonDefiLlamaCategory(p.category)) continue;
    const g = (p.parentProtocol && parentGecko.get(p.parentProtocol)) || p.gecko_id || null;
    const solTvl = p.chainTvls?.Solana ?? 0;
    const totTvl = p.tvl ?? 0;
    if (g && solTvl > 0) solTvlById.set(g, (solTvlById.get(g) ?? 0) + solTvl);
    if (g && totTvl > 0) totTvlById.set(g, (totTvlById.get(g) ?? 0) + totTvl);
  }
  // Keep only Solana-primary protocols (≥50% of TVL on Solana) so Solana TVL is comparable to token mcap.
  const tvl = new Map<string, number>();
  for (const [g, sol] of solTvlById) {
    const tot = totTvlById.get(g) ?? sol;
    if (tot > 0 && sol / tot >= 0.5) tvl.set(g, sol);
  }

  const fees30d = new Map<string, number>();
  for (const p of feesRes.protocols ?? []) {
    if (isNonDefiLlamaCategory(p.category ?? ownCategory.get(p.name))) continue;
    const g = (p.parentProtocol && parentGecko.get(p.parentProtocol)) || ownGecko.get(p.name) || p.gecko_id || null;
    const f30 = p.total30d ?? 0;
    if (g && f30 > 0) fees30d.set(g, (fees30d.get(g) ?? 0) + f30);
  }
  return { tvl, fees30d };
}

export async function computeStrategies(
  existingTokens: Record<string, TokenMeta>,
  existingCharts?: Map<string, [number, number][]>,
): Promise<{ views: BasketView[]; tokens: Record<string, TokenMeta> }> {
  const [
    catalog,
    excludedList,
    cachedMemes,
    cachedPumpFun,
    solEco1,
    solEco2,
    solMemes,
    defi,
    depin,
    ai,
    trendingPools,
    llama,
  ] = await Promise.all([
    cachedSolanaCatalog(),
    cachedExcludedIds(),
    cachedMemeIds(),
    cachedPumpFunIds(),
    marketCategory("solana-ecosystem", 150, 1),
    marketCategory("solana-ecosystem", 150, 2).catch(() => [] as MarketCoin[]),
    marketCategory("solana-meme-coins", 250, 1).catch(() => [] as MarketCoin[]),
    marketCategory("decentralized-finance-defi", 250, 1).catch(() => [] as MarketCoin[]),
    marketCategory("depin", 150, 1).catch(() => [] as MarketCoin[]),
    marketCategory("artificial-intelligence", 150, 1).catch(() => [] as MarketCoin[]),
    solanaTrendingPools().catch(() => [] as TrendingPoolRow[]),
    fetchLlamaSolanaMetrics(),
  ]);

  if (solEco1.length === 0) throw new Error("CoinGecko solana-ecosystem feed returned empty");

  const solMints = catalog.mints;
  const nativeIds = new Set(catalog.nativeIds);
  const isSolanaNative = (id: string) => nativeIds.has(id) && Boolean(solMints[id]);

  const excludedIds = new Set(excludedList);
  const memeIds = new Set([...solMemes.map((m) => m.id), ...cachedMemes]);
  const pumpFunIds = new Set(cachedPumpFun);
  const sectorProtocolIds = new Set([...defi, ...depin, ...ai].map((c) => c.id));
  const sol30d = solEco1.find((c) => c.id === "solana")?.price_change_percentage_30d_in_currency ?? 0;

  // Deduplicate Solana-native candidate market coins to batch-check onchain DEX liquidity & SPL decimals.
  // Keep lower volume threshold ($25k) for AI/DePIN so valid sector picks aren't pre-filtered before liquidity checks.
  const candidateMap = new Map<string, MarketCoin & { mint: string }>();
  const addCandidates = (list: MarketCoin[], minVol: number, cap: number) => {
    let added = 0;
    for (const c of list) {
      if (!isSolanaNative(c.id)) continue;
      const mint = solMints[c.id];
      if (!mint || isExcludedAsset(c, excludedIds)) continue;
      if ((c.total_volume ?? 0) < minVol) continue;
      if (!candidateMap.has(c.id)) candidateMap.set(c.id, { ...c, mint });
      if (++added >= cap) break;
    }
  };
  addCandidates([...solEco1, ...solEco2], 250_000, 120);
  addCandidates(solMemes, 50_000, 40);
  addCandidates(defi, 50_000, 40);
  addCandidates(depin, 25_000, 40);
  addCandidates(ai, 25_000, 40);

  const onchainByMint = await solanaTokensMulti([...candidateMap.values()].map((c) => c.mint));

  const enrich = (c: MarketCoin): EnrichedCoin | null => {
    if (!isSolanaNative(c.id)) return null;
    const mint = solMints[c.id];
    if (!mint || isExcludedAsset(c, excludedIds)) return null;
    const oc = onchainByMint[mint];
    const decimals = oc?.decimals ?? existingTokens[c.id]?.decimals ?? null;
    if (decimals == null) return null;
    return {
      ...c,
      symbol: (c.symbol || "").replace(/^\$+/, "").toUpperCase(),
      mint,
      decimals,
      dexReserveUsd: Number(oc?.total_reserve_in_usd ?? 0),
      dexVol24Usd: Number(oc?.volume_usd?.h24 ?? 0),
    };
  };

  const isLiquidSol = (t: EnrichedCoin | null, minRes = 150_000, minVol = 50_000): t is EnrichedCoin =>
    t != null && t.dexReserveUsd >= minRes && t.dexVol24Usd >= minVol;

  const dedupeById = (arr: EnrichedCoin[]) => {
    const seen = new Set<string>();
    return arr.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
  };

  const ecoLiquid = dedupeById(
    [...solEco1, ...solEco2]
      .filter((c) => (c.total_volume ?? 0) >= 500_000)
      .map(enrich)
      .filter((t) => isLiquidSol(t)),
  );

  // Clean liquid trending pools (GeckoTerminal): must be Solana-native, canonical SPL mint, known decimals, non-excluded.
  const cleanPools = trendingPools.filter(
    (p) =>
      isSolanaNative(p.id) &&
      solMints[p.id] === p.mint &&
      !isExcludedAsset(p, excludedIds) &&
      (p.decimals ?? existingTokens[p.id]?.decimals) != null &&
      p.reserveUsd >= 150_000 &&
      p.vol24Usd >= 200_000,
  );

  // Fetch CoinGecko community sentiment for top 18 liquid Solana ecosystem tokens (bounded pool).
  const sentimentCandidates = ecoLiquid.slice(0, 18);
  const sentimentData = await cgPool(sentimentCandidates, 8, async (t) => ({ coin: t, sent: await coinSentiment(t.id) }));

  // Build scored picks for each live strategy.
  const metaPool = new Map<string, TokenMeta & { price: number | null }>();
  const registerCoin = (t: EnrichedCoin) => {
    if (!metaPool.has(t.id)) {
      const smallImg = t.image ? t.image.replace("/large/", "/small/") : null;
      metaPool.set(t.id, {
        symbol: t.symbol,
        name: t.name,
        mint: t.mint,
        decimals: t.decimals,
        image: smallImg ?? existingTokens[t.id]?.image ?? null,
        price: t.current_price ?? null,
      });
    }
  };
  const registerPool = (p: TrendingPoolRow) => {
    const prev = metaPool.get(p.id);
    if (!prev) {
      const mkt = candidateMap.get(p.id);
      const mktImg = mkt?.image ? mkt.image.replace("/large/", "/small/") : null;
      const decimals = p.decimals ?? existingTokens[p.id]?.decimals ?? null;
      if (decimals == null) return;
      metaPool.set(p.id, {
        symbol: (mkt?.symbol ?? p.symbol).replace(/^\$+/, "").toUpperCase(),
        name: mkt?.name ?? p.name,
        mint: p.mint,
        decimals,
        image: p.image ?? mktImg ?? existingTokens[p.id]?.image ?? null,
        price: p.price ?? mkt?.current_price ?? null,
      });
    }
  };

  const scoredByStrategy = new Map<string, Scored[]>();

  // 1. Trending on Solana (GeckoTerminal liquid DEX volume)
  {
    const scored: Scored[] = [];
    for (const p of cleanPools) {
      registerPool(p);
      scored.push({
        id: p.id,
        score: p.vol24Usd,
        receipt: `${usdCompact(p.vol24Usd)} 24h DEX vol · ${usdCompact(p.reserveUsd)} pool liq`,
      });
    }
    scoredByStrategy.set("trending-solana", scored);
  }

  // 2. Crowd Bullish (CoinGecko community sentiment * log10(watchlist))
  {
    const scored: Scored[] = [];
    for (const { coin, sent } of sentimentData) {
      if (!sent || sent.upPct == null || sent.upPct < 55) continue;
      registerCoin(coin);
      const watchK = sent.watchlist >= 1000 ? `${Math.round(sent.watchlist / 1000)}k` : `${sent.watchlist}`;
      scored.push({
        id: coin.id,
        score: sent.upPct * Math.log10(Math.max(10, sent.watchlist)),
        receipt: `${Math.round(sent.upPct)}% bullish · ${watchK} watchlists`,
      });
    }
    scoredByStrategy.set("crowd-sentiment", scored);
  }

  // 3. Relative Strength (30d excess return vs SOL, mcap >= $25M)
  {
    const scored: Scored[] = [];
    for (const t of ecoLiquid) {
      const r30 = t.price_change_percentage_30d_in_currency;
      if ((t.market_cap ?? 0) < 25_000_000 || r30 == null) continue;
      const spread = r30 - sol30d;
      if (spread <= 0) continue;
      registerCoin(t);
      scored.push({
        id: t.id,
        score: spread,
        receipt: `${signedPct(r30)} in 30d · +${Math.round(spread)}pp vs SOL`,
      });
    }
    scoredByStrategy.set("solana-momentum", scored);
  }

  // 4. Net Buyer Flow (GeckoTerminal onchain 24h buy-ratio > 50%, >= 500 trades)
  {
    const scored: Scored[] = [];
    for (const p of cleanPools) {
      const txs = p.buys24 + p.sells24;
      if (txs < 500 || p.buyRatio <= 0.5) continue;
      registerPool(p);
      scored.push({
        id: p.id,
        score: (p.buyRatio - 0.5) * 100,
        receipt: `${(p.buyRatio * 100).toFixed(1)}% buys · ${p.buys24.toLocaleString("en-US")}B / ${p.sells24.toLocaleString("en-US")}S`,
      });
    }
    scoredByStrategy.set("buyer-flow", scored);
  }

  // 5. Fair Float (non-meme Solana tokens, >= 70% circulating of FDV, weighted by mcap)
  {
    const scored: Scored[] = [];
    for (const t of ecoLiquid) {
      const isUncategorizedPumpMeme = pumpFunIds.has(t.id) && !sectorProtocolIds.has(t.id);
      if (memeIds.has(t.id) || isUncategorizedPumpMeme || !t.market_cap || !t.fully_diluted_valuation || t.fully_diluted_valuation <= 0) {
        continue;
      }
      const fl = t.market_cap / t.fully_diluted_valuation;
      if (fl < 0.7 || fl > 1.05) continue;
      registerCoin(t);
      scored.push({
        id: t.id,
        score: t.market_cap,
        receipt: `${Math.min(100, Math.round(fl * 100))}% unlocked · ${usdCompact(t.market_cap)} mcap`,
      });
    }
    scoredByStrategy.set("fair-float", scored);
  }

  // 5b. TVL Value (DefiLlama Solana TVL / CoinGecko mcap, $5M+ Solana TVL)
  {
    const scored: Scored[] = [];
    for (const t of ecoLiquid) {
      const tvl = llama.tvl.get(t.id) ?? 0;
      if (tvl < 5_000_000 || !t.market_cap || t.market_cap < 10_000_000) continue;
      const ratio = tvl / t.market_cap;
      registerCoin(t);
      scored.push({
        id: t.id,
        score: ratio,
        receipt: `${ratio.toFixed(ratio < 10 ? 2 : 1)}× TVL/mcap · ${usdCompact(tvl)} TVL`,
      });
    }
    scoredByStrategy.set("tvl-value", scored);
  }

  // 5c. Capital Efficiency (DefiLlama annualized 30d Solana fees / Solana TVL, $5M+ TVL)
  {
    const scored: Scored[] = [];
    for (const t of ecoLiquid) {
      const tvl = llama.tvl.get(t.id) ?? 0;
      const f30 = llama.fees30d.get(t.id) ?? 0;
      if (tvl < 5_000_000 || f30 < 100_000) continue;
      const annRatio = ((f30 * 365) / 30 / tvl) * 100;
      registerCoin(t);
      scored.push({
        id: t.id,
        score: annRatio,
        receipt: `${annRatio.toFixed(annRatio < 10 ? 1 : 0)}% fee yield on TVL · ${usdCompact(tvl)} TVL`,
      });
    }
    scoredByStrategy.set("capital-efficiency", scored);
  }

  // 6. Solana DeFi (CoinGecko DeFi category with verified onchain Solana DEX liquidity)
  {
    const scored: Scored[] = [];
    const list = dedupeById(defi.map(enrich).filter((t) => isLiquidSol(t)));
    for (const t of list) {
      if (!t.market_cap) continue;
      registerCoin(t);
      scored.push({
        id: t.id,
        score: t.market_cap,
        receipt: `${usdCompact(t.market_cap)} mcap · ${usdCompact(t.dexReserveUsd)} DEX liq`,
      });
    }
    scoredByStrategy.set("solana-defi", scored);
  }

  // 7. Solana AI & DePIN (CoinGecko AI + DePIN categories, Solana-native non-meme tokens with active SPL pools)
  {
    const scored: Scored[] = [];
    const list = dedupeById([...depin, ...ai].map(enrich).filter((t) => isLiquidSol(t, 100_000, 25_000)));
    for (const t of list) {
      if (!t.market_cap || memeIds.has(t.id)) continue;
      registerCoin(t);
      scored.push({
        id: t.id,
        score: t.market_cap,
        receipt: `${usdCompact(t.market_cap)} mcap · ${usdCompact(t.dexReserveUsd)} DEX liq`,
      });
    }
    scoredByStrategy.set("solana-ai-depin", scored);
  }

  // 8. Solana Memes (CoinGecko Solana Meme category with deep onchain liquidity)
  {
    const scored: Scored[] = [];
    const list = dedupeById(solMemes.map(enrich).filter((t) => isLiquidSol(t)));
    for (const t of list) {
      if (!t.market_cap) continue;
      registerCoin(t);
      scored.push({
        id: t.id,
        score: t.market_cap,
        receipt: `${usdCompact(t.market_cap)} mcap · ${usdCompact(t.total_volume ?? 0)} 24h vol`,
      });
    }
    scoredByStrategy.set("solana-memes", scored);
  }

  // Resolve target weights for every strategy and collect unique token IDs for 30d mix charts.
  const built: { def: StrategyDef; rows: Row[]; sol: number }[] = [];
  const chartIds = new Set<string>(["solana"]);
  const tokens: Record<string, TokenMeta> = {};

  for (const def of STRATEGIES) {
    const scored = scoredByStrategy.get(def.id) ?? [];
    const target = targetWeights(scored);
    if (target.holdings.length === 0) continue;
    const rows: Row[] = [];
    for (const h of target.holdings) {
      const m = metaPool.get(h.id);
      if (!m) continue;
      tokens[h.id] = {
        symbol: m.symbol,
        name: m.name,
        mint: m.mint,
        decimals: m.decimals,
        image: m.image,
      };
      rows.push({
        id: h.id,
        symbol: m.symbol,
        name: m.name,
        mint: m.mint,
        decimals: m.decimals,
        image: m.image,
        weight: h.weight,
        receipt: h.receipt,
        price: m.price,
      });
      chartIds.add(h.id);
    }
    if (target.sol > 0) chartIds.add("solana");
    if (rows.length > 0) built.push({ def, rows, sol: target.sol });
  }

  // Fetch 31-day daily price charts (6h cached) once per unique token not already present in existingCharts.
  const nowMs = Date.now();
  const from30d = nowMs - 31 * DAY;
  const charts = new Map<string, [number, number][]>(existingCharts ?? []);
  const toFetch = [...chartIds].filter((id) => !charts.has(id));
  await cgPool(toFetch, 8, async (id) => {
    try {
      charts.set(id, await dailyPrices(id, from30d));
    } catch {
      // Missing chart leaves token out of the reference curve without breaking the strategy.
    }
  });

  const todayIso = new Date(nowMs).toISOString().slice(0, 10);
  const views: BasketView[] = built.map(({ def, rows, sol }) => {
    const series = buildMixSeries(rows, sol, charts, nowMs);
    const liveFrom = series[0]?.t ?? nowMs;
    return {
      id: def.id,
      kind: "strategy",
      group: def.group,
      cadence: def.cadence,
      source: def.source,
      name: def.name,
      subtitle: def.subtitle,
      sentence: def.sentence,
      month: todayIso,
      rows,
      sol,
      out: [],
      series,
      liveFrom,
      test: null,
      live: null,
    };
  });

  return { views, tokens };
}
