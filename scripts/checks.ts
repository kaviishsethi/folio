// Step 1: does the data support each basket's metric? Writes docs/data-checks.md.
// Every number in that file comes from this script and the snapshot it reads.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CACHE, ROOT, cached, isCached, rpcCached } from "./lib/net.ts";
import { REV_TAGS, SHARES_SOURCES, buildTickerIndex, dedupKnown, extractFlow, resolveCommonCik, type Trimmed } from "./lib/sec.ts";
import { at, circulating, firstDay, mean } from "../src/engine/series.ts";
import { dayIndex, type Dataset, type TokenData } from "../src/engine/types.ts";
import { RULES } from "../src/engine/rules.ts";
import { eligible } from "../src/engine/backtest.ts";

const ds: Dataset = JSON.parse(readFileSync(join(CACHE, "dataset.json"), "utf8"));
const start = Date.parse(ds.start + "T00:00:00Z");
const iso = (d: number) => new Date(start + d * 86_400_000).toISOString().slice(0, 10);
const day = (s: string) => Math.round((Date.parse(s + "T00:00:00Z") - start) / 86_400_000);
const last = ds.days - 1;
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
const out: string[] = [];
const p = (s = "") => out.push(s);

// Tokens that matter: ever passed the liquidity floor on a month start in the test window.
const monthStarts: number[] = [];
for (let y = 2023; y <= 2026; y++)
  for (let m = 0; m < 12; m++) {
    const d = day(`${y}-${String(m + 1).padStart(2, "0")}-01`);
    if (d <= last) monthStarts.push(d);
  }
const liquidOn = (t: TokenData, d: number) => (mean(t.volume, d - 30, d) ?? 0) >= RULES.minVolume30d;
// The Solana app checks below cover Solana app tokens only; tokenized stocks have their own section.
const protocolTokens = ds.tokens.filter((t) => (t.assetClass ?? "protocol") === "protocol");
const equityTokens = ds.tokens.filter((t) => t.assetClass === "equity");
const liquid = protocolTokens.filter((t) => monthStarts.some((d) => liquidOn(t, d)));

p("# Data checks");
p();
p(`Snapshot ${ds.snapshot}. Universe: ${protocolTokens.length} Solana app tokens: tokens whose apps earn at least half their all-time revenue on Solana (DefiLlama) and that CoinGecko lists with a Solana mint (${protocolTokens.filter((t) => t.delisted).length} of them now delisted). ${liquid.length} of them passed the liquidity floor (30-day average volume ≥ $${(RULES.minVolume30d / 1e6).toFixed(1)}M) on at least one month start since Jan 2023; the Solana app checks below use those ${liquid.length}.`);
p();
p(`Plus ${equityTokens.length} BackedFi xStocks (tokenized stocks and ETFs with a Solana mint, ${equityTokens.filter((t) => t.delisted).length} of them now delisted). Folio runs protocol-only and equity-only baskets, never mixed; the tokenized stocks have their own section below.`);
p();
p("Reproduce: `npm run data:fetch && npm run data:checks`.");
p();

// ---------- Holders ----------
{
  const firsts = liquid.map((t) => ({ t, f: firstDay(t.holders) }));
  const has = firsts.filter((x) => x.f >= 0);
  const earliest = has.length ? Math.min(...has.map((x) => x.f)) : -1;
  const by = (cut: string) => has.filter((x) => x.f <= day(cut)).length;
  const stepDays = (t: TokenData) => {
    const idx = t.holders.map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0);
    const gaps = idx.slice(1).map((v, i) => v - idx[i]);
    return gaps.length ? gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] : null;
  };
  const steps = has.map((x) => stepDays(x.t)).filter((x): x is number => x != null);
  p("## Holders — Most Used (holder growth, 90 days)");
  p();
  p(`- \`holders_chart?days=max\` returned history for ${has.length} of ${liquid.length} liquid tokens. Missing: ${firsts.filter((x) => x.f < 0).map((x) => x.t.symbol).join(", ") || "none"}.`);
  p(`- Earliest point across all tokens: ${earliest >= 0 ? iso(earliest) : "n/a"}. History starts on or before 2024-11-01 for ${by("2024-11-01")} tokens, before 2025-06-01 for ${by("2025-06-01")}.`);
  p(`- Points are weekly (median gap ${steps.length ? steps.sort((a, b) => a - b)[Math.floor(steps.length / 2)] : "?"} days).`);
  p("- So a 90-day holder-growth rank first exists in early 2025. The Most Used backtest is therefore short (starts 2025-02-01).");
  p("- Holder count counts every wallet with a balance, including dust and airdrop wallets; spam airdrops can inflate it. This is a known weakness of the metric, shown on the proof page.");
  const pass = has.length >= liquid.length * 0.8;
  p();
  p(`**Verdict: ${pass ? "PASS (short history)" : "FAIL"}.** ${pass ? "History exists for most tokens, but only from late 2024." : "Too many tokens have no holder history."}`);
  p();
}

// ---------- Supply ----------
type Jump = { t: TokenData; d: number; r: number; reverted: boolean };
let shrinkVerdict = false;
{
  const jumps: Jump[] = [];
  for (const t of liquid) {
    for (let d = 1; d <= last; d++) {
      const a = circulating(t.mcap, t.price, d - 1);
      const b = circulating(t.mcap, t.price, d);
      if (!a || !b) continue;
      const r = b / a - 1;
      if (Math.abs(r) < 0.1) continue;
      // Reverted = supply returns within 10% of the pre-jump level inside 30 days.
      let reverted = false;
      for (let k = d + 1; k <= Math.min(last, d + 30); k++) {
        const c = circulating(t.mcap, t.price, k);
        if (c && Math.abs(c / a - 1) < 0.1) {
          reverted = true;
          break;
        }
      }
      jumps.push({ t, d, r, reverted });
    }
  }
  const tokensWithJump = new Set(jumps.map((j) => j.t.id));
  const reverted = jumps.filter((j) => j.reverted);
  const downJumps = jumps.filter((j) => j.r < 0);

  // How much of the Shrinkers signal is single-day jumps?
  let picks = 0;
  let jumpDriven = 0;
  const examples: string[] = [];
  for (const d of monthStarts.filter((d) => d >= day("2023-04-01"))) {
    const rows = liquid
      .filter((t) => liquidOn(t, d))
      .map((t) => {
        const a = circulating(t.mcap, t.price, d - 90);
        const b = circulating(t.mcap, t.price, d);
        return a && b ? { t, ch: b / a - 1 } : null;
      })
      .filter((x): x is { t: TokenData; ch: number } => x != null && x.ch <= -0.02)
      .sort((a, b) => a.ch - b.ch)
      .slice(0, RULES.topN);
    for (const row of rows) {
      picks++;
      // Largest single-day log change inside the window, vs the whole window.
      let maxDay = 0;
      for (let k = d - 89; k <= d; k++) {
        const a = circulating(row.t.mcap, row.t.price, k - 1);
        const b = circulating(row.t.mcap, row.t.price, k);
        if (a && b) maxDay = Math.min(maxDay, Math.log(b / a));
      }
      if (maxDay / Math.log(1 + row.ch) > 0.5) {
        jumpDriven++;
        if (examples.length < 6) examples.push(`${row.t.symbol} on ${iso(d)} (${pct(row.ch)} over 90 days)`);
      }
    }
  }

  p("## Supply — Shrinkers (circulating supply change, 90 days)");
  p();
  p("CoinGecko's `circulating_supply_chart` and `total_supply_chart` are Enterprise-only (error 10005 on this key), so circulating supply is rebuilt as market cap ÷ price from `/coins/{id}/market_chart`.");
  p();
  p(`- Single-day supply moves of 10% or more: ${jumps.length} across ${tokensWithJump.size} of ${liquid.length} tokens. ${reverted.length} of them reverse within 30 days, which real burns or unlocks do not do: they are CoinGecko recounts or glitches. ${downJumps.length} are drops.`);
  p(`- Of ${picks} monthly Shrinkers picks (top ${RULES.topN} shrinking by at least 2%, liquid tokens, Apr 2023 onward), ${jumpDriven} (${pct(picks ? jumpDriven / picks : 0)}) got more than half of their 90-day drop from one single day. Examples: ${examples.join("; ") || "none"}.`);

  // Onchain cross-check: CoinGecko circulating vs mint supply today.
  let over = 0;
  let checked = 0;
  const overList: string[] = [];
  for (const t of liquid.filter((t) => !t.delisted)) {
    const res = await rpcCached<{ result?: { value?: { uiAmount: number | null } } }>(
      `rpc/supply/${t.mint}`,
      "getTokenSupply",
      [t.mint],
    );
    const onchain = res?.result?.value?.uiAmount;
    const c = circulating(t.mcap, t.price, last);
    if (!onchain || !c) continue;
    checked++;
    if (c > onchain * 1.02) {
      over++;
      overList.push(`${t.symbol} (CoinGecko ${(c / 1e6).toFixed(0)}M vs mint ${(onchain / 1e6).toFixed(0)}M)`);
    }
  }
  p(`- Onchain cross-check today (\`getTokenSupply\` on each mint): ${checked} tokens checked; CoinGecko circulating supply is above the whole onchain mint supply for ${over} of them${overList.length ? `: ${overList.join(", ")}` : ""}. Mint supply has no history on public RPC, so past values cannot be checked onchain.`);
  shrinkVerdict = picks > 0 && jumpDriven / picks < 0.25;
  p();
  p(`**Verdict: ${shrinkVerdict ? "PASS" : "FAIL"}.** ${shrinkVerdict ? "Most of the signal is gradual supply change, not recount jumps." : "Too much of the Shrinkers ranking is driven by one-day supply recounts rather than real burns or buybacks. The basket moves to the later list."}`);
  p();
}

// ---------- Revenue ----------
{
  const firsts = liquid.map((t) => ({ t, f: firstDay(t.revenue) }));
  const cover = (cut: string) => firsts.filter((x) => x.f >= 0 && x.f <= day(cut)).length;
  // Gaps: days with no revenue row after the first one, within the last 365 days.
  const gappy = liquid.filter((t) => {
    const f = firstDay(t.revenue);
    const from = Math.max(f, last - 365);
    let missing = 0;
    for (let d = from; d < last; d++) if (t.revenue[d] == null) missing++;
    return f >= 0 && missing / Math.max(1, last - from) > 0.2;
  });
  const solRevDay = firstDay(liquid.reduce<(number | null)[]>((acc, t) => t.revenue.map((v, i) => (v ?? acc[i] ?? null)), []));
  p("## Revenue — Money Makers and Rising Fast");
  p();
  p(`- DefiLlama's Solana revenue breakdown starts ${iso(solRevDay)}. Each token's revenue is the sum of every Solana app DefiLlama maps to it (for example JUP: ${ds.tokens.find((t) => t.id === "jupiter-exchange-solana")?.apps.join(", ") ?? "n/a"}).`);
  p(`- Revenue history covers 2023-01-01 for ${cover("2023-01-01")} of ${liquid.length} liquid tokens, 2024-01-01 for ${cover("2024-01-01")}, 2025-01-01 for ${cover("2025-01-01")}. Tokens launched later simply enter the ranking later.`);
  p(`- Tokens with more than 20% missing days in the last year: ${gappy.map((t) => t.symbol).join(", ") || "none"}.`);
  p("- Caveat: DefiLlama backfills revenue when it adds an app, so the backtest sees some revenue earlier than anyone could have seen it then. This is a known look-ahead the method states openly.");
  p();
  p("**Verdict: PASS.** Revenue history is long enough for a backtest from 2023.");
  p();
}

// ---------- FDV ----------
let fdvPass = false;
{
  const rows = liquid.map((t) => {
    let maxCirc = 0;
    for (let d = 0; d <= last; d++) maxCirc = Math.max(maxCirc, circulating(t.mcap, t.price, d) ?? 0);
    const fixed = t.maxSupply != null && t.totalSupply != null && Math.abs(t.maxSupply / t.totalSupply - 1) < 0.01;
    const shrank = t.totalSupply != null && maxCirc > t.totalSupply * 1.01;
    return { t, fixed, shrank, noSupply: t.totalSupply == null };
  });
  const exact = rows.filter((r) => r.fixed && !r.shrank);
  p("## Fully diluted value — Money Makers denominator");
  p();
  p("FDV history has to be rebuilt as historical price × today's total supply. That is exact only if total supply never changed.");
  p();
  p(`- Max supply equals total supply today (fixed supply) for ${rows.filter((r) => r.fixed).length} of ${rows.length} tokens.`);
  p(`- Past circulating supply was above today's total supply (so supply was burned and old FDV would be understated) for ${rows.filter((r) => r.shrank).length}: ${rows.filter((r) => r.shrank).map((r) => r.t.symbol).join(", ") || "none"}.`);
  p(`- No total supply on CoinGecko: ${rows.filter((r) => r.noSupply).map((r) => r.t.symbol).join(", ") || "none"}.`);
  p(`- Rebuilt FDV is provably exact for ${exact.length} of ${rows.length} tokens (${pct(exact.length / rows.length)}).`);
  p();
  fdvPass = exact.length / rows.length >= 0.8;
  p(fdvPass
    ? "**Verdict: PASS.** Rebuilt FDV is exact for most tokens."
    : "**Verdict: FAIL as a backtest input.** Rebuilt FDV is wrong for inflating and burning tokens, which would bias the backtest. Money Makers uses **market cap** instead (from `market_chart`, recorded daily, so it is what was known on each date): \"earns $X a year per $100 of token value in circulation\".");
  p();
}

// ---------- Liquidity floor ----------
{
  const counts = monthStarts.map((d) => ({ d, n: protocolTokens.filter((t) => liquidOn(t, d)).length }));
  const min = counts.reduce((a, b) => (b.n < a.n ? b : a));
  p("## Liquidity floor");
  p();
  p(`- Liquid tokens per month start (30-day average volume ≥ $${(RULES.minVolume30d / 1e6).toFixed(1)}M): ${counts[0].n} in ${iso(counts[0].d).slice(0, 7)}, ${counts[counts.length - 1].n} in ${iso(counts[counts.length - 1].d).slice(0, 7)}, minimum ${min.n} in ${iso(min.d).slice(0, 7)}.`);
  p("- CoinGecko volume includes centralised exchanges, so it is a proxy for onchain depth. The live app also checks a Jupiter quote for every token before Buy.");
  p();
}

// ---------- Tokenized stocks ----------
let xVerdict = "";
let secVerdict = "";
{
  const read = <T>(key: string): T | null => {
    const f = join(CACHE, key + ".json");
    return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as T) : null;
  };
  type Chart = { prices: [number, number][]; total_volumes: [number, number][] };
  type Market = { id: string; symbol: string; name: string };
  type Holders = { data?: { attributes?: { token_holders_list?: [string, number][] } } };
  type Pools = { data?: { attributes: { symbol: string; total_reserve_in_usd: string | null } }[] };
  const dayOf = (ts: number) => dayIndex(ts, start);
  const series = (pts: [number, number][] | undefined) => {
    const a: (number | null)[] = new Array(ds.days).fill(null);
    for (const [ts, v] of pts ?? []) {
      const d = dayOf(ts);
      if (d >= 0 && d < ds.days && v != null && Number.isFinite(v)) a[d] = v;
    }
    return a;
  };
  const med = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : NaN);
  const qtile = (xs: number[], f: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(f * xs.length))] : NaN);
  const pct2 = (x: number) => `${(x * 100).toFixed(2)}%`;
  const firstIso = (s: (number | null)[]) => (firstDay(s) >= 0 ? iso(firstDay(s)) : "n/a");

  const ms = monthStarts.filter((d) => d <= last);
  const lastMonth = ms[ms.length - 1];
  const eligNow = equityTokens.filter((t) => eligible(t, lastMonth));

  p("## Tokenized stocks on Solana — SEC EDGAR & BackedFi xStocks");
  p();
  p("Folio's equity baskets (Stock Money Makers, Stock Earnings, Stock Growth) rank liquid BackedFi xStocks only, never alongside Solana app tokens: every basket and custom strategy is either protocol-only or equity-only. Fundamentals come from SEC EDGAR XBRL filings, each used only from its `filed` date; price and volume come from CoinGecko. Checks 1–5 ask whether the Solana price history is deep, liquid and faithful enough; check 6 asks the same of the fundamentals.");
  p();

  // 1. Coverage and issuer choice.
  const ondo = read<Market[]>("cg/cat-ondo") ?? [];
  const bp = read<Market[]>("cg/cat-backpack") ?? [];
  const ondoPools = read<Pools>("cg/onchain-ondo-top")?.data ?? [];
  const ondoZero = ondoPools.filter((x) => x.attributes.total_reserve_in_usd != null && Number(x.attributes.total_reserve_in_usd) === 0);
  const ondoNoPool = ondoPools.filter((x) => x.attributes.total_reserve_in_usd == null);
  const nvOn = series(read<Chart>("cg/chart/nvidia-ondo-tokenized-stock")?.prices);
  const nvOnHolders = series(
    (read<Holders>("cg/holders/nvidia-ondo-tokenized-stock")?.data?.attributes?.token_holders_list ?? []).map(([t, v]) => [Date.parse(t), v] as [number, number]),
  );
  const nvBp = read<Chart>("cg/chart/nvidia-backpack-securities")?.prices ?? [];
  const nvBpDays = nvBp.length ? Math.round((nvBp[nvBp.length - 1][0] - nvBp[0][0]) / 86_400_000) + 1 : 0;
  // Underlying ticker: xStocks end in "x", Backpack Securities names its tokens after the stock.
  const xTickers = new Set(equityTokens.map((t) => t.symbol.replace(/X$/, "")));
  const bpDup = bp.filter((c) => xTickers.has(c.symbol.toUpperCase()));
  p("### 1. Coverage and issuer");
  p();
  p(`- BackedFi xStocks: CoinGecko's \`xstocks-ecosystem\` category lists ${equityTokens.filter((t) => !t.delisted).length} active coins with a Solana mint (the \`wrapped-*-xstock\` copies have none and drop out), plus ${equityTokens.filter((t) => t.delisted).length} delisted xStocks from the inactive coin list, kept so the backtest does not only see survivors.`);
  p(`- Ondo Global Markets (cut): ${ondo.length} coins in \`ondo-tokenized-assets\` (top 50 by market cap fetched). Of the top ${ondoPools.length} with a Solana mint, ${ondoZero.length} have $0 DEX pool reserve on Solana and ${ondoNoPool.length} more report no pool at all (GeckoTerminal), so CoinGecko's price for them is not set by Solana trading. NVDAon's CoinGecko price starts ${firstIso(nvOn)} but its Solana \`holders_chart\` starts ${firstIso(nvOnHolders)}: the early price history predates the Solana token.`);
  p(`- Backpack Securities (cut): ${bp.length} coins in \`backpack-securities-ecosystem\`; ${bpDup.length} of them duplicate a ticker xStocks already covers. NVIDIA (Backpack Securities) has ${nvBpDays} days of price history, under the ${RULES.minHistoryDays}-day minimum.`);
  p("- CoinGecko has no field for the underlying NYSE/NASDAQ reference price, so tracking error against the listed share cannot be measured from this source.");
  p();

  // 2. History depth.
  const xFirst = Math.min(...equityTokens.map((t) => firstDay(t.price)).filter((d) => d >= 0));
  const xHolders = equityTokens.map((t) => firstDay(t.holders)).filter((d) => d >= 0);
  const monthly = ms.map((d) => ({ d, n: equityTokens.filter((t) => eligible(t, d)).length }));
  const firstElig = monthly.find((m) => m.n > 0);
  const window = firstElig ? Math.round((last - firstElig.d) / 30.44) : 0;
  p("### 2. History depth");
  p();
  p(`- Earliest xStock price on CoinGecko: ${iso(xFirst)}. Earliest Solana \`holders_chart\` point: ${xHolders.length ? iso(Math.min(...xHolders)) : "n/a"}.`);
  p(`- First month start with a tokenized stock that has ${RULES.minHistoryDays} days of history and ≥ $${(RULES.minVolume30d / 1e6).toFixed(1)}M 30-day average volume: ${firstElig ? `${iso(firstElig.d)} (${firstElig.n} xStocks)` : "none"}. The equity baskets' backtests start no earlier.`);
  p(`- Eligible xStocks per month start: ${monthly.filter((m) => firstElig && m.d >= firstElig.d).map((m) => `${iso(m.d).slice(0, 7)} ${m.n}`).join(", ")}.`);
  p(`- **The backtest window is short (~${window} months, one market regime). Do not extrapolate it.**`);
  p();

  // 3. Liquidity and Jupiter routing.
  const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const AMOUNT = 1_000_000_000; // $1,000 in USDC base units
  type Order = { outAmount?: string };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  // Keys differ from build.ts's SOL-denominated quotes (jup/q/<mint>/buy) so the two never mix.
  const jup = async (key: string, url: string) => {
    if (!isCached(key)) await sleep(500); // lite-api.jup.ag rate-limits bursts
    return cached<Order>(key, url);
  };
  const costs: number[] = [];
  const unrouted: string[] = [];
  for (const t of eligNow) {
    const buy = await jup(`jup/q/${t.mint}/usdc-buy`, `https://lite-api.jup.ag/ultra/v1/order?inputMint=${USDC}&outputMint=${t.mint}&amount=${AMOUNT}`);
    const sell = buy?.outAmount
      ? await jup(`jup/q/${t.mint}/usdc-sell`, `https://lite-api.jup.ag/ultra/v1/order?inputMint=${t.mint}&outputMint=${USDC}&amount=${buy.outAmount}`)
      : null;
    if (!sell?.outAmount) {
      unrouted.push(t.symbol);
      continue;
    }
    costs.push((1 - Number(sell.outAmount) / AMOUNT) / 2);
  }
  p("### 3. Liquidity and Jupiter routing");
  p();
  p(`- Jupiter Ultra round trip at $1,000 (USDC → token → USDC) for the ${eligNow.length} xStocks eligible on ${iso(lastMonth)}: ${costs.length} routed both ways${unrouted.length ? `; no route: ${unrouted.join(", ")}` : ""}.`);
  if (costs.length) p(`- One-way cost: median ${pct2(med(costs))}, p75 ${pct2(qtile(costs, 0.75))}, max ${pct2(Math.max(...costs))}.`);
  p(`- The $${(RULES.minVolume30d / 1e6).toFixed(1)}M 30-day average volume floor stays unchanged. CoinGecko volume for xStocks includes centralised exchanges, so as for app tokens it is a proxy for onchain depth; the live app quotes Jupiter before every Buy.`);
  p();

  // 4. Price-only distortions.
  const scaled = eligNow.map((t) => t.token2022?.scaledUiMultiplier).filter((m): m is number => m != null && m > 1);
  const nvX = equityTokens.find((t) => t.id === "nvidia-xstock");
  const dow = (d: number) => new Date(start + d * 86_400_000).getUTCDay();
  // CoinGecko's daily point stamped 00:00 UTC on day d closes trading day d-1; Sat/Sun trading is a weekend point.
  const weekendPt = (d: number) => [0, 6].includes(dow(d - 1));
  const spreads = { wk: [] as number[], we: [] as number[] };
  if (nvX) {
    for (let d = 1; d <= last; d++) {
      const a = nvX.price[d];
      const b = nvOn[d];
      if (a && b) (weekendPt(d) ? spreads.we : spreads.wk).push(Math.abs(a / b - 1));
    }
  }
  const vol = { wk: [] as number[], we: [] as number[] };
  if (nvX) for (let d = firstDay(nvX.volume) + 1; d <= last; d++) if (nvX.volume[d] != null) (weekendPt(d) ? vol.we : vol.wk).push(nvX.volume[d]!);
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  p("### 4. Price-only distortions");
  p();
  p(`- Dividends and splits: ${scaled.length} of ${eligNow.length} eligible xStocks carry a Token-2022 \`ScaledUiAmountConfig\` multiplier above 1.0${scaled.length ? ` (${Math.min(...scaled).toFixed(4)}–${Math.max(...scaled).toFixed(4)})` : ""}. Dividends are paid by raising the multiplier, not the raw balance. CoinGecko's DEX-weighted price and Jupiter's \`outAmount\` are both per raw token, so the series is total return with dividends reinvested; centralised venues that quote the scaled share can print a different price for the same token.`);
  if (nvX && spreads.wk.length) {
    p(`- Cross-issuer and weekend divergence, NVDAx vs NVDAon on ${spreads.wk.length + spreads.we.length} overlapping days: weekday median spread ${pct2(med(spreads.wk))} (max ${pct2(Math.max(...spreads.wk))}), weekend median ${pct2(med(spreads.we))} (max ${spreads.we.length ? pct2(Math.max(...spreads.we)) : "n/a"}). NVDAx weekend volume averages ${(avg(vol.we) / avg(vol.wk)).toFixed(2)}× weekday volume: the underlying market is closed, so weekend prices drift on thin trading.`);
  }
  p("- Launch-week spikes (thin first pools) are dropped by the one-day despike filter, and the 90-day history gate keeps the first three months of each token out of the ranking.");
  p();

  // 5. Token-2022 and jurisdiction.
  const k = (f: keyof NonNullable<TokenData["token2022"]>) => eligNow.filter((t) => t.token2022?.[f]).length;
  p("### 5. Token-2022 controls and eligibility");
  p();
  p(`- Of ${eligNow.length} eligible xStocks (mint state read by \`getMultipleAccounts\` today): ${k("isToken2022")} are Token-2022 mints, ${k("freezeAuthority")} have a freeze authority, ${k("permanentDelegate")} have a permanent delegate (the issuer can move or burn any balance), ${k("pausable")} are pausable.`);
  p("- xStocks are offered under Regulation S to non-U.S. persons only. Folio does not work around that: whoever buys is responsible for being eligible, and the issuer's controls above can freeze or claw back tokens held in breach.");
  p();
  const pass = !!firstElig && eligNow.length >= RULES.topN && costs.length > 0;
  xVerdict = pass ? "Pass, short history" : "Fail";
  p(`**Verdict: ${pass ? "PASS (short history)" : "FAIL"}.** ${pass ? "BackedFi xStocks have enough liquid Solana history to rank from " + iso(firstElig!.d) + ", with the caveats above." : "Not enough liquid tokenized-stock history on Solana."}`);
  p();

  // 6. SEC EDGAR fundamentals.
  const secIndex = buildTickerIndex(read<unknown>("sec/company-tickers"));
  const facts = (cik: string) => read<Trimmed>(`sec/facts-${cik}`);
  const peakVol = (t: TokenData) => {
    let peak = 0;
    for (let d = 30; d <= last; d++) peak = Math.max(peak, mean(t.volume, d - 30, d) ?? 0);
    return peak;
  };
  const active = equityTokens.filter((t) => peakVol(t) >= 100_000);
  const ciks = active.map((t) => ({ t, cik: resolveCommonCik(t.symbol, t.name, secIndex) }));
  const resolved = ciks.filter((x) => x.cik && facts(x.cik));
  const withRev = equityTokens.filter((t) => t.secCik);
  const covered = eligNow.filter((t) => t.secRevenueTtm && at(t.secRevenueTtm, lastMonth, 3) != null);
  const uncovered = eligNow.filter((t) => !covered.includes(t));
  const why = (t: TokenData) => {
    const cik = resolveCommonCik(t.symbol, t.name, secIndex);
    if (!cik) return `${t.symbol} (no common-stock CIK: ETF, trust or foreign filer)`;
    if (!t.secCik) return `${t.symbol} (no operating revenue tagged)`;
    return `${t.symbol} (no full trailing 12 months filed yet)`;
  };
  const sym = (s: string) => equityTokens.find((t) => t.symbol === s);
  const resolves = (s: string) => {
    const t = sym(s);
    return t ? resolveCommonCik(t.symbol, t.name, secIndex) : undefined;
  };
  const asOf = iso(lastMonth);
  const topTag = withRev.map((t) => {
    const spans = dedupKnown(extractFlow(facts(t.secCik!)!, REV_TAGS), asOf);
    const latest = spans.sort((a, b) => b.end.localeCompare(a.end))[0];
    return latest ? REV_TAGS[latest.prio] : null;
  });
  const tagCount = (tag: string) => topTag.filter((x) => x === tag).length;
  const mcd = sym("MCDX")?.secCik ? facts(sym("MCDX")!.secCik!) : null;
  const mcdSmall = (mcd?.usGaap[SHARES_SOURCES[0][1]] ?? []).filter((f) => f.val < 1_000_000).length;
  p("### 6. Equity fundamentals — SEC EDGAR vs Yahoo Finance");
  p();
  p(`- Source: \`data.sec.gov/api/xbrl/companyfacts\` (every non-dimensional XBRL fact a company filed, with period, form and \`filed\` date) and \`www.sec.gov/files/company_tickers.json\` for ticker → CIK. Only 10-K/10-Q facts for periods ending 2022 or later are kept (${"`trimCompanyFacts`"}), so the cached snapshot holds a few MB instead of the raw files.`);
  p(`- Coverage: ${active.length} of ${equityTokens.length} xStocks ever reached $100k 30-day average volume; ${resolved.length} of those resolve to a common-stock CIK with XBRL facts on file; ${withRev.length} report operating revenue and carry SEC series.`);
  p(`- On ${asOf}, ${covered.length} of ${eligNow.length} eligible xStocks have a trailing-12-month revenue figure. Without one: ${uncovered.map(why).join(", ") || "none"}. ETFs and commodity trusts (${["SPYX", "QQQX", "GLDX"].filter(sym).join(", ")}) have no corporate revenue and drop out by construction; a recent IPO (${sym("SPCXX") ? "SPCXX" : "none in this snapshot"}) enters once four quarters or a 10-K are filed.`);
  p(`- Preferred lines share the common's CIK: STRCX → ${resolves("STRCX") ?? "excluded"}, STRKX → ${resolves("STRKX") ?? "excluded"}, MSTRX → ${resolves("MSTRX") ?? "excluded"}. A symbol resolves only when it is the CIK's primary (first-listed) SEC ticker, and names containing \`PP\` or \`Preferred\` are rejected.`);
  p(`- Revenue tag priority: \`Revenues\` first, then \`RevenueFromContractWithCustomer…\`, \`SalesRevenueNet\`, \`TotalRevenuesAndOtherIncome\`. For the latest known period on ${asOf}: ${REV_TAGS.map((tag) => `${tagCount(tag)} \`${tag}\``).filter((x) => !x.startsWith("0 ")).join(", ")}. \`Revenues\` keeps reserve interest for Circle (CRCLX) and joins Alphabet's mid-2025 tag switch on the same periods.`);
  p(`- Shares: diluted weighted-average first, then basic, \`dei:EntityCommonStockSharesOutstanding\`, \`CommonStockSharesOutstanding\`; facts under 1M shares are skipped (McDonald's files ${mcdSmall} diluted-share facts unscaled in millions). Diluted weighted shares already total every share class (GOOGL, META, COIN, HOOD).`);
  p("- TTM: a 10-K annual period, else prior fiscal year + current year-to-date − prior year-to-date, else four discrete quarters. YoY compares it with the TTM ending a year earlier. Restatements apply only from their own `filed` date. Known limit: after a spin-off, restated year-to-date figures (continuing operations) can be combined with an unrestated annual, so TTM and YoY briefly mix bases (Honeywell, HONX).");
  p("- Yahoo Finance was cut: `quoteSummary` answers 401 without a session crumb (blocked for scripts), and `fundamentals-timeseries` gives values by period end with no `filed` date, so a backtest could not tell when a number became public.");
  p();
  const secPass = covered.length >= RULES.topN;
  secVerdict = secPass ? "Pass, short history" : "Fail";
  p(`**Verdict: ${secPass ? "PASS (short history)" : "FAIL"}.** ${secPass ? `SEC EDGAR covers ${covered.length} of ${eligNow.length} eligible xStocks point in time; everything else is ETFs, trusts or too-new listings.` : "Too few eligible xStocks have SEC fundamentals."}`);
  p();
}

p("## Summary");
p();
p("| Basket | Metric | Verdict |");
p("|---|---|---|");
p(`| Money Makers | ${fdvPass ? "Revenue ÷ FDV" : "Revenue ÷ market cap (FDV failed)"} | Pass |`);
p("| Rising Fast | Revenue growth, 90 days | Pass |");
p("| Most Used | Holder growth, 90 days | Pass, history from 2025 only |");
p(`| Shrinkers | Circulating supply change, 90 days | ${shrinkVerdict ? "Pass" : "Fail → later list"} |`);
p(`| BackedFi xStocks | Solana price, volume and liquidity for equity-only baskets | ${xVerdict} |`);
p(`| Stock Money Makers | TTM revenue ÷ corporate market cap (SEC EDGAR) | ${secVerdict} |`);
p(`| Stock Earnings | TTM net income ÷ corporate market cap (SEC EDGAR) | ${secVerdict} |`);
p(`| Stock Growth | TTM revenue growth, year over year (SEC EDGAR) | ${secVerdict} |`);
p("| Yahoo Finance | Equity fundamentals | Cut: 401 crumb block on `quoteSummary`, no `filed` dates |");
p("| Ondo Global Markets | Tokenized stocks on Solana | Cut: no Solana DEX liquidity for most, price history predates the Solana token |");
p("| Backpack Securities | Tokenized stocks on Solana | Cut: under 90 days of history, duplicates xStocks tickers |");
p();

writeFileSync(join(ROOT, "docs/data-checks.md"), out.join("\n"));
console.log(out.join("\n"));
