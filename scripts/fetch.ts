// Step 1 of the pipeline: pull raw data into one immutable snapshot and
// normalise it into data/cache/<snapshot>/dataset.json (engine input).
//
// Two universes, never mixed in one basket:
// - protocol: every token whose app has Solana revenue tracked by DefiLlama, that
//   CoinGecko lists (active or delisted) with a Solana mint;
// - equity: BackedFi xStocks (tokenized stocks & ETFs on Solana, active and
//   delisted) with point-in-time SEC EDGAR XBRL fundamentals.
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { CACHE, SNAPSHOT, cached, cg, pool, rpcCached, secCached, sha256 } from "./lib/net.ts";
import { buildSecDailySeries, buildTickerIndex, resolveCommonCik, trimCompanyFacts, type StockSplit } from "./lib/sec.ts";
import { mean } from "../src/engine/series.ts";
import { dayIndex, type Dataset, type TokenData } from "../src/engine/types.ts";

type Overview = {
  protocols: {
    name: string;
    displayName: string;
    category?: string | null;
    gecko_id?: string | null;
    parentProtocol?: string;
    totalAllTime?: number | null;
  }[];
  totalDataChartBreakdown: [number, Record<string, number>][];
};
type Lite = {
  parentProtocols: { id: string; name: string; gecko_id: string | null }[];
};
type CoinListItem = { id: string; symbol: string; name: string; platforms: Record<string, string | null> };
type Chart = { prices: [number, number][]; market_caps: [number, number][]; total_volumes: [number, number][] };
type Coin = {
  id: string; symbol: string; name: string; image?: { small?: string };
  detail_platforms?: Record<string, { decimal_place: number | null; contract_address: string }>;
  market_data?: { total_supply: number | null; max_supply: number | null; circulating_supply: number | null };
};
type Holders = { data?: { attributes?: { token_holders_list?: [string, number][] } } };
type Market = { id: string; symbol: string; name: string };
type MintExt = { extension: string; state?: { multiplier?: string; newMultiplier?: string; newMultiplierEffectiveTimestamp?: number } };
type MintAccount = { owner: string; data?: { parsed?: { info?: { decimals?: number; freezeAuthority?: string | null; extensions?: MintExt[] } } } } | null;

const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const ISSUER = "BackedFi xStocks";

const START = Date.UTC(2022, 0, 1);

async function main() {
  console.log(`snapshot ${SNAPSHOT} → ${CACHE}`);

  // 1. Revenue, total fees, and holders revenue by token (sum of every Solana sub-protocol that maps to the token).
  const ov = await cached<Overview>(
    "llama/revenue-solana",
    "https://api.llama.fi/overview/fees/solana?dataType=dailyRevenue&excludeTotalDataChart=true&excludeTotalDataChartBreakdown=false",
  );
  const feesOv = await cached<Overview>(
    "llama/fees-solana",
    "https://api.llama.fi/overview/fees/solana?dataType=dailyFees&excludeTotalDataChart=true&excludeTotalDataChartBreakdown=false",
  );
  const holdRevOv = await cached<Overview>(
    "llama/holders-revenue-solana",
    "https://api.llama.fi/overview/fees/solana?dataType=dailyHoldersRevenue&excludeTotalDataChart=true&excludeTotalDataChartBreakdown=false",
  );
  const lite = await cached<Lite>("llama/protocols2", "https://api.llama.fi/lite/protocols2");
  const parentGecko = new Map(lite.parentProtocols.map((p) => [p.id, p.gecko_id]));
  const all = await cached<{ name: string; category?: string | null; gecko_id: string | null }[]>("llama/protocols", "https://api.llama.fi/protocols");
  const ownGecko = new Map(all.map((p) => [p.name, p.gecko_id]));
  const ownCategory = new Map(all.map((p) => [p.name, p.category ?? null]));
  const isNonAppCategory = (cat?: string | null) =>
    Boolean(cat && (/^(cex|chain)$/i.test(cat.trim()) || /bridge/i.test(cat)));
  const geckoOf = new Map<string, string>();
  const appsOf = new Map<string, Set<string>>();
  for (const src of [ov, feesOv, holdRevOv]) {
    for (const p of src.protocols) {
      if (isNonAppCategory(p.category ?? ownCategory.get(p.name))) continue;
      const g = (p.parentProtocol && parentGecko.get(p.parentProtocol)) || ownGecko.get(p.name) || p.gecko_id || null;
      if (!g) continue;
      geckoOf.set(p.displayName, g);
      geckoOf.set(p.name, g);
    }
  }
  const collectDaily = (src: Overview, trackApps = false) => {
    const map = new Map<string, Map<number, number>>();
    for (const [ts, row] of src.totalDataChartBreakdown) {
      const d = dayIndex(ts * 1000, START);
      if (d < 0) continue;
      for (const [name, v] of Object.entries(row)) {
        const g = geckoOf.get(name);
        if (!g) continue;
        if (!map.has(g)) map.set(g, new Map());
        const m = map.get(g)!;
        m.set(d, (m.get(d) ?? 0) + v);
        if (trackApps) {
          if (!appsOf.has(g)) appsOf.set(g, new Set());
          appsOf.get(g)!.add(name);
        }
      }
    }
    return map;
  };
  const revenue = collectDaily(ov, true);
  const fees = collectDaily(feesOv, true);
  const holdersRevenue = collectDaily(holdRevOv, true);

  // 2. Solana mints for active and delisted CoinGecko coins.
  const active = await cg<CoinListItem[]>("cg/coins-list-active", "/coins/list?include_platform=true");
  const inactive = await cg<CoinListItem[]>("cg/coins-list-inactive", "/coins/list?include_platform=true&status=inactive");
  const listed = new Map<string, CoinListItem & { delisted: boolean }>();
  for (const c of active) listed.set(c.id, { ...c, delisted: false });
  for (const c of inactive) if (!listed.has(c.id)) listed.set(c.id, { ...c, delisted: true });

  // A Solana app token: the token's apps earn at least half their all-time
  // Solana-tracked revenue (or fees, if revenue is 0) on Solana, and is not a deprecated [OLD] entry.
  const [allChainsRev, allChainsFees] = await Promise.all([
    cached<Overview>(
      "llama/revenue-all",
      "https://api.llama.fi/overview/fees?dataType=dailyRevenue&excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true",
    ),
    cached<Overview>(
      "llama/fees-all",
      "https://api.llama.fi/overview/fees?dataType=dailyFees&excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true",
    ),
  ]);
  const revTotal = (o: Overview) => {
    const m = new Map<string, number>();
    for (const p of o.protocols) {
      if (isNonAppCategory(p.category ?? ownCategory.get(p.name))) continue;
      const g = (p.parentProtocol && parentGecko.get(p.parentProtocol)) || ownGecko.get(p.name) || p.gecko_id;
      if (g) m.set(g, (m.get(g) ?? 0) + (p.totalAllTime ?? 0));
    }
    return m;
  };
  const solRevTotal = revTotal(ov);
  const allRevTotal = revTotal(allChainsRev);
  const solFeeTotal = revTotal(feesOv);
  const allFeeTotal = revTotal(allChainsFees);
  const solShare = (g: string) => {
    const ar = allRevTotal.get(g) ?? 0;
    if (ar > 0) return (solRevTotal.get(g) ?? 0) / ar;
    const af = allFeeTotal.get(g) ?? 0;
    return af > 0 ? (solFeeTotal.get(g) ?? 0) / af : 0;
  };

  const allKeys = [...new Set([...revenue.keys(), ...fees.keys(), ...holdersRevenue.keys()])];
  const isDeprecated = (g: string) => /\[old\]|\(old\)|deprecated/i.test(listed.get(g)?.name ?? "");
  const noMint = allKeys.filter((g) => !listed.get(g)?.platforms?.solana);
  const elsewhere = allKeys.filter((g) => listed.get(g)?.platforms?.solana && solShare(g) < 0.5);
  const ids = allKeys.filter((g) => listed.get(g)?.platforms?.solana && !isDeprecated(g) && solShare(g) >= 0.5);
  console.log(`tokens with Solana fees/revenue: ${allKeys.length}; Solana app tokens: ${ids.length}`);
  console.log(`excluded, no Solana mint: ${noMint.join(", ")}`);
  console.log(`excluded, most revenue on other chains: ${elsewhere.map((g) => `${g} (${(solShare(g) * 100).toFixed(0)}%)`).join(", ")}`);

  // 3. Per-token history.
  const lastTs = Date.parse(SNAPSHOT + "T00:00:00Z");
  const days = dayIndex(lastTs, START) + 1;
  const toArr = (pts: [number, number][] | undefined, mode: "last" | "sum" = "last") => {
    const a: (number | null)[] = new Array(days).fill(null);
    for (const [ts, v] of pts ?? []) {
      const d = dayIndex(ts, START);
      if (d < 0 || d >= days || v == null || !Number.isFinite(v)) continue;
      a[d] = mode === "sum" ? (a[d] ?? 0) + v : v;
    }
    return a;
  };

  // One-day glitches: a point at least 1.8x away from both neighbours, whose
  // neighbours agree within 30%, is dropped (the day before is used instead).
  const despike = (a: (number | null)[]) => {
    const out = a.slice();
    for (let d = 1; d < a.length - 1; d++) {
      const [p, v, n] = [a[d - 1], a[d], a[d + 1]];
      if (!p || !v || !n) continue;
      const far = (x: number) => x > 1.8 || x < 1 / 1.8;
      if (far(v / p) && far(v / n) && v / p > 1 === v / n > 1 && Math.abs(Math.log(p / n)) < Math.log(1.3)) out[d] = null;
    }
    return out;
  };

  const tokens = (await pool(ids, 8, async (id): Promise<TokenData | null> => {
    const li = listed.get(id)!;
    const mint = li.platforms.solana!;
    const chart = await cg<Chart | null>(`cg/chart/${id}`, `/coins/${id}/market_chart?vs_currency=usd&days=max&interval=daily`);
    const coin = await cg<Coin | null>(
      `cg/coin/${id}`,
      `/coins/${id}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`,
    );
    const holders = await cg<Holders | null>(`cg/holders/${id}`, `/onchain/networks/solana/tokens/${mint}/holders_chart?days=max`);
    if (!chart || !("prices" in chart) || chart.prices.length === 0) return null;
    const hl = holders?.data?.attributes?.token_holders_list ?? [];
    const toLlamaArr = (m: Map<number, number> | undefined): (number | null)[] => {
      const arr: (number | null)[] = new Array(days).fill(null);
      if (!m || m.size === 0) return arr;
      const first = Math.min(...m.keys());
      for (let d = first; d < days; d++) arr[d] = m.get(d) ?? 0;
      return arr;
    };
    const revArr = toLlamaArr(revenue.get(id));
    const feesArr = toLlamaArr(fees.get(id));
    const holdRevArr = toLlamaArr(holdersRevenue.get(id));
    return {
      id,
      symbol: (coin?.symbol ?? li.symbol).toUpperCase(),
      name: coin?.name ?? li.name,
      mint,
      decimals: coin?.detail_platforms?.solana?.decimal_place ?? null,
      image: coin?.image?.small ?? null,
      delisted: li.delisted,
      apps: [...(appsOf.get(id) ?? [])].sort(),
      totalSupply: coin?.market_data?.total_supply ?? null,
      maxSupply: coin?.market_data?.max_supply ?? null,
      price: despike(toArr(chart.prices)),
      mcap: despike(toArr(chart.market_caps)),
      volume: toArr(chart.total_volumes),
      revenue: revArr,
      fees: feesArr,
      holdersRevenue: holdRevArr,
      holders: toArr(hl.map(([t, v]) => [Date.parse(t), v] as [number, number])),
      assetClass: "protocol",
    };
  })).filter((t): t is TokenData => t !== null);

  // Verify SPL decimals onchain for protocol tokens so CoinGecko metadata glitches never corrupt swap amounts.
  for (let ci = 0; ci * 50 < tokens.length; ci++) {
    const chunk = tokens.slice(ci * 50, ci * 50 + 50);
    const res = await rpcCached<{ result?: { value?: MintAccount[] } }>(
      `rpc/mints-protocol-${ci}`, "getMultipleAccounts", [chunk.map((t) => t.mint), { encoding: "jsonParsed" }],
    );
    const accts = res?.result?.value ?? [];
    chunk.forEach((t, i) => {
      const dec = accts[i]?.data?.parsed?.info?.decimals;
      if (typeof dec === "number") t.decimals = dec;
    });
  }

  // 4. Tokenized stocks: BackedFi xStocks with a Solana mint, active and delisted
  // (delisted ones stay in so the backtest does not only see survivors).
  const appIds = new Set(ids);
  const xActive = await cg<Market[]>("cg/cat-xstocks", "/coins/markets?vs_currency=usd&category=xstocks-ecosystem&order=market_cap_desc&per_page=250&page=1");
  const xIds = [
    ...new Set([
      ...xActive.filter((c) => listed.get(c.id)?.platforms?.solana).map((c) => c.id),
      ...inactive.filter((c) => (/-xstocks?$/.test(c.id) || /xstock/i.test(c.name)) && c.platforms?.solana).map((c) => c.id),
    ]),
  ].filter((id) => !appIds.has(id));
  const empty = () => new Array<number | null>(days).fill(null);
  const equities = (await pool(xIds, 8, async (id): Promise<TokenData | null> => {
    const li = listed.get(id)!;
    const mint = li.platforms.solana!;
    const chart = await cg<Chart | null>(`cg/chart/${id}`, `/coins/${id}/market_chart?vs_currency=usd&days=max&interval=daily`);
    const coin = await cg<Coin | null>(
      `cg/coin/${id}`,
      `/coins/${id}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`,
    );
    const holders = await cg<Holders | null>(`cg/holders/${id}`, `/onchain/networks/solana/tokens/${mint}/holders_chart?days=max`);
    if (!chart?.prices?.length) return null;
    const hl = holders?.data?.attributes?.token_holders_list ?? [];
    return {
      id,
      symbol: (coin?.symbol ?? li.symbol).toUpperCase(),
      name: coin?.name ?? li.name,
      mint,
      decimals: coin?.detail_platforms?.solana?.decimal_place ?? null,
      image: coin?.image?.small ?? null,
      delisted: li.delisted,
      apps: [],
      totalSupply: coin?.market_data?.total_supply ?? null,
      maxSupply: coin?.market_data?.max_supply ?? null,
      price: despike(toArr(chart.prices)),
      mcap: despike(toArr(chart.market_caps)),
      volume: toArr(chart.total_volumes),
      revenue: empty(),
      fees: empty(),
      holdersRevenue: empty(),
      holders: toArr(hl.map(([t, v]) => [Date.parse(t), v] as [number, number])),
      assetClass: "equity",
      issuer: ISSUER,
    };
  })).filter((t): t is TokenData => t !== null);

  // Token-2022 mint state today (true onchain decimals + extensions that can freeze, seize, pause or rescale balances).
  const splitById = new Map<string, StockSplit & { splitDay: number }>();
  const medianOf = (xs: number[]) => {
    if (xs.length === 0) return null;
    const s = xs.slice().sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  for (let ci = 0; ci * 50 < equities.length; ci++) {
    const chunk = equities.slice(ci * 50, ci * 50 + 50);
    const res = await rpcCached<{ result?: { value?: MintAccount[] } }>(
      `rpc/mints-xstocks-${ci}`, "getMultipleAccounts", [chunk.map((t) => t.mint), { encoding: "jsonParsed" }],
    );
    const accts = res?.result?.value ?? [];
    chunk.forEach((t, i) => {
      const acct = accts[i];
      if (!acct) return;
      const info = acct.data?.parsed?.info;
      if (typeof info?.decimals === "number") t.decimals = info.decimals;
      const ext = info?.extensions ?? [];
      const sc = ext.find((e) => e.extension === "scaledUiAmountConfig")?.state;
      // A scheduled multiplier change counts once its effective time has passed.
      const baseMult = Number(sc?.multiplier ?? 1);
      const effTs = sc?.newMultiplierEffectiveTimestamp ?? 0;
      const effective = Boolean(effTs && effTs * 1000 <= lastTs);
      const raw = effective ? sc?.newMultiplier : sc?.multiplier;
      const mult = Number(raw);
      t.token2022 = {
        isToken2022: acct.owner === TOKEN_2022,
        freezeAuthority: Boolean(info?.freezeAuthority),
        permanentDelegate: ext.some((e) => e.extension === "permanentDelegate"),
        pausable: ext.some((e) => e.extension === "pausableConfig"),
        scaledUiMultiplier: sc && Number.isFinite(mult) ? mult : null,
      };
      // Stock split (ratio >= 1.5x vs ~1-3% dividend rescaling): keep prices continuous and scale pre-split SEC shares.
      if (effective && Number.isFinite(baseMult) && baseMult > 0 && Number.isFinite(mult) && mult / baseMult >= 1.5) {
        const ratio = mult / baseMult;
        const splitDay = dayIndex(effTs * 1000, START);
        const effectiveIso = new Date(effTs * 1000).toISOString().slice(0, 10);
        splitById.set(t.id, { ratio, effectiveIso, splitDay });
        const preMed = medianOf(t.price.slice(Math.max(0, splitDay - 14), Math.max(0, splitDay)).filter((v): v is number => v != null && v > 0));
        const postMed = medianOf(t.price.slice(splitDay + 1, Math.min(days, splitDay + 15)).filter((v): v is number => v != null && v > 0));
        if (postMed) {
          // If CoinGecko kept pre-split prices unadjusted (e.g. CRWDX), divide pre-split history by ratio.
          if (preMed && preMed / postMed > ratio * 0.65) {
            for (let d = 0; d < splitDay; d++) if (t.price[d] != null) t.price[d] = t.price[d]! / ratio;
          }
          // Smooth any unscaled raw-token print glitches within ±10..14 days of the split (e.g. NFLXX).
          for (let d = Math.max(0, splitDay - 10); d < Math.min(days, splitDay + 15); d++) {
            if (t.price[d] != null && t.price[d]! / postMed > ratio * 0.65) t.price[d] = t.price[d]! / ratio;
          }
        }
      }
    });
  }
  console.log(`BackedFi xStocks on Solana: ${equities.length} (${equities.filter((t) => t.delisted).length} delisted)`);

  // 5. SEC EDGAR fundamentals for xStocks that ever traded (peak 30-day average volume ≥ $100k).
  // Cached trimmed (trimCompanyFacts): the raw companyfacts files are ~100x larger.
  const secIndex = buildTickerIndex(await secCached("sec/company-tickers", "https://www.sec.gov/files/company_tickers.json"));
  const SEC_FROM = dayIndex(Date.UTC(2025, 0, 1), START);
  const peakVol = (t: TokenData) => {
    let peak = 0;
    for (let d = 30; d < days; d++) peak = Math.max(peak, mean(t.volume, d - 30, d) ?? 0);
    return peak;
  };
  let secTried = 0;
  for (const t of equities) {
    if (peakVol(t) < 100_000) continue;
    const cik = resolveCommonCik(t.symbol, t.name, secIndex);
    if (!cik) continue;
    secTried++;
    const facts = await secCached(`sec/facts-${cik}`, `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, trimCompanyFacts);
    const s = facts ? buildSecDailySeries(facts, START, days, SEC_FROM, splitById.get(t.id)) : null;
    if (!s) continue;
    t.secCik = cik;
    Object.assign(t, s);
  }
  console.log(`SEC EDGAR: ${secTried} liquid xStocks resolved to a common-stock CIK; ${equities.filter((t) => t.secCik).length} with operating revenue`);

  // Evidence for the issuer choice in checks.ts (Ondo Global Markets, Backpack Securities), cached in this snapshot.
  const ondo = await cg<Market[]>("cg/cat-ondo", "/coins/markets?vs_currency=usd&category=ondo-tokenized-assets&order=market_cap_desc&per_page=50&page=1");
  await cg<Market[]>("cg/cat-backpack", "/coins/markets?vs_currency=usd&category=backpack-securities-ecosystem&order=market_cap_desc&per_page=50&page=1");
  const ondoMints = ondo.map((c) => listed.get(c.id)?.platforms?.solana).filter((m): m is string => !!m).slice(0, 30);
  if (ondoMints.length) await cg("cg/onchain-ondo-top", `/onchain/networks/solana/tokens/multi/${ondoMints.join(",")}`);
  const nvdaOn = "nvidia-ondo-tokenized-stock";
  await cg(`cg/chart/${nvdaOn}`, `/coins/${nvdaOn}/market_chart?vs_currency=usd&days=max&interval=daily`);
  const nvdaOnMint = listed.get(nvdaOn)?.platforms?.solana;
  if (nvdaOnMint) await cg(`cg/holders/${nvdaOn}`, `/onchain/networks/solana/tokens/${nvdaOnMint}/holders_chart?days=max`);
  await cg("cg/chart/nvidia-backpack-securities", "/coins/nvidia-backpack-securities/market_chart?vs_currency=usd&days=max&interval=daily");

  const solChart = await cg<Chart>("cg/chart/solana", "/coins/solana/market_chart?vs_currency=usd&days=max&interval=daily");

  const dataset: Dataset = {
    snapshot: SNAPSHOT,
    start: new Date(START).toISOString().slice(0, 10),
    days,
    sol: toArr(solChart.prices),
    tokens: [...tokens, ...equities].sort((a, b) => a.id.localeCompare(b.id)),
  };
  const json = JSON.stringify(dataset);
  writeFileSync(join(CACHE, "dataset.json"), json);

  // 6. Manifest: hash of every raw response, so a run can be reproduced exactly.
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f !== "dataset.json") files[relative(CACHE, p)] = sha256(readFileSync(p, "utf8"));
    }
  };
  walk(CACHE);
  writeFileSync(
    join(CACHE, "manifest.json"),
    JSON.stringify({ snapshot: SNAPSHOT, dataset: sha256(json), files }, null, 1),
  );
  console.log(`tokens: ${tokens.length} apps + ${equities.length} xStocks, days: ${days}, dataset ${(json.length / 1e6).toFixed(1)} MB`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
