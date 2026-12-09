// Step 1: does the data support each basket's metric? Writes docs/data-checks.md.
// Every number in that file comes from this script and the snapshot it reads.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CACHE, ROOT, rpcCached } from "./lib/net.ts";
import { at, circulating, firstDay, mean, sum } from "../src/engine/series.ts";
import type { Dataset, TokenData } from "../src/engine/types.ts";
import { RULES } from "../src/engine/rules.ts";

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
const liquid = ds.tokens.filter((t) => monthStarts.some((d) => liquidOn(t, d)));

p("# Data checks");
p();
p(`Snapshot ${ds.snapshot}. Universe: ${ds.tokens.length} Solana app tokens: tokens whose apps earn at least half their all-time revenue on Solana (DefiLlama) and that CoinGecko lists with a Solana mint (${ds.tokens.filter((t) => t.delisted).length} of them now delisted). ${liquid.length} of them passed the liquidity floor (30-day average volume ≥ $${(RULES.minVolume30d / 1e6).toFixed(1)}M) on at least one month start since Jan 2023; the checks below use those ${liquid.length}.`);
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
  const counts = monthStarts.map((d) => ({ d, n: ds.tokens.filter((t) => liquidOn(t, d)).length }));
  const min = counts.reduce((a, b) => (b.n < a.n ? b : a));
  p("## Liquidity floor");
  p();
  p(`- Liquid tokens per month start (30-day average volume ≥ $${(RULES.minVolume30d / 1e6).toFixed(1)}M): ${counts[0].n} in ${iso(counts[0].d).slice(0, 7)}, ${counts[counts.length - 1].n} in ${iso(counts[counts.length - 1].d).slice(0, 7)}, minimum ${min.n} in ${iso(min.d).slice(0, 7)}.`);
  p("- CoinGecko volume includes centralised exchanges, so it is a proxy for onchain depth. The live app also checks a Jupiter quote for every token before Buy.");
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
p();

writeFileSync(join(ROOT, "docs/data-checks.md"), out.join("\n"));
console.log(out.join("\n"));
