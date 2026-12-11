// Shared pure valuation, drift detection, and rebalance leg planning.
// Imported by both client screens and the server rebalancer so every view agrees.
import type { TokenMeta } from "@/data/schema";
import { weightPct } from "@/lib/format";
import { REBALANCE_INTERVALS, type RebalanceInterval } from "@/lib/rebalance-types";

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const LAMPORTS = 1e9;
export const SOL_RESERVE_LAMPORTS = 20_000_000; // 0.02 SOL floor for fees/rent
export const NEW_ACCOUNT_LAMPORTS = 2_039_280; // rent deposit per new ATA
export const TX_LAMPORTS = 10_000; // signature + priority per swap
export const SAFETY_LAMPORTS = 5_000_000; // 0.005 SOL buffer for server auto-rebalance
export const DUST_USD = 0.5;

export const defaultDriftPct = (kind: "fundamental" | "strategy") => (kind === "strategy" ? 4 : 2);
export const defaultInterval = (kind: "fundamental" | "strategy"): RebalanceInterval => (kind === "strategy" ? "daily" : "monthly");

const INTERVAL_MS = Object.fromEntries(REBALANCE_INTERVALS.map((i) => [i.id, i.ms])) as Record<RebalanceInterval, number>;
const CLOCK_GRACE_MS = 60_000;

/** Returns whether a scheduled cron check is due for this enrollment's chosen interval. */
export function isIntervalDue(
  enrollment: { interval?: RebalanceInterval; lastMonth: string; lastRebalancedAt?: string; lastCheckedAt?: string; enrolledAt: string },
  view: { kind: "fundamental" | "strategy"; month: string },
  nowMs = Date.now(),
): { due: boolean; nextDueAt?: string } {
  const interval = enrollment.interval ?? defaultInterval(view.kind);
  // Monthly fundamentals follow the 1st-of-month snapshot cycle directly.
  if (view.kind === "fundamental" && interval === "monthly") {
    return { due: enrollment.lastMonth < view.month };
  }
  // A no-drift check consumes the interval too. A fill may be newer if the process stopped before recording its summary.
  const anchorMs = Math.max(...[enrollment.lastCheckedAt, enrollment.lastRebalancedAt, enrollment.enrolledAt]
    .filter((value): value is string => !!value).map(value => Date.parse(value)));
  if (!Number.isFinite(anchorMs)) return { due: true };
  const period = INTERVAL_MS[interval] ?? INTERVAL_MS.daily;
  if (nowMs - anchorMs >= period - CLOCK_GRACE_MS) return { due: true };
  return { due: false, nextDueAt: new Date(anchorMs + period).toISOString() };
}

export const addRaw = (a: string | undefined, b: string | bigint) => (BigInt(a ?? "0") + BigInt(b)).toString();
export const subRaw = (a: string | undefined, b: string | bigint) => {
  const r = BigInt(a ?? "0") - BigInt(b);
  return (r > 0n ? r : 0n).toString();
};

export const shortAddr = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e ?? "Unknown error"));

export function readableSwapError(e: string, maxLen = 100): string {
  const s = e.toLowerCase();
  if (s.includes("insufficient")) return "Not enough balance";
  if (s.includes("slippage") || s.includes("0x1771")) return "Price moved";
  if (s.includes("expired") || s.includes("blockhash")) return "Took too long";
  if (s.includes("route")) return "No route right now";
  return e.length > maxLen ? `${e.slice(0, maxLen - 1)}…` : e;
}

/** Return over the last `days` of a point series; null when too short or invalid. */
export function retWindow(series: { t: number; v: number }[], days: number, requireFullSpan = false): number | null {
  if (series.length < 2) return null;
  const end = series[series.length - 1];
  const cutoff = end.t - days * 86_400_000;
  if (requireFullSpan && series[0].t > cutoff) return null;
  const start = series.find((p) => p.t >= cutoff) ?? series[0];
  if (!start || start === end || !(start.v > 0) || !Number.isFinite(end.v)) return null;
  return end.v / start.v - 1;
}

export type MintMeta = {
  id: string;
  symbol: string;
  name: string;
  mint: string;
  decimals: number | null;
  image: string | null;
};

export type SavedMetaInput = {
  id: string;
  symbol: string;
  name?: string;
  decimals: number;
  image?: string | null;
};

export type WalletBalances = {
  sol: number;
  tokens: Record<string, { amount: string; decimals: number }>;
};

export type HeldLine = {
  mint: string;
  raw: bigint;
  value: number;
  symbol: string;
  name: string;
};

export type PlannedLeg = {
  key: string;
  inputMint: string;
  outputMint: string;
  amount: bigint;
  usd: number;
  label: string;
};

export type PlanChange = {
  sign: "+" | "−" | "";
  text: string;
  why: string;
};

export type RebalancePlan = {
  needsRebalance: boolean;
  reasons: string[];
  changes: PlanChange[];
  legs: PlannedLeg[];
  swapUsd: number;
};

const SOL_META: MintMeta = { id: "solana", symbol: "SOL", name: "Solana", mint: SOL_MINT, decimals: 9, image: null };

/** Build mint -> token metadata lookup from saved position snapshots, live token table, and current rows. */
export function buildMintIndex(opts: {
  saved?: Record<string, SavedMetaInput>[];
  tokens?: Record<string, TokenMeta>;
  rows?: { id: string; mint: string; symbol: string; name: string; decimals: number | null; image: string | null }[];
}): Record<string, MintMeta> {
  const m: Record<string, MintMeta> = { [SOL_MINT]: SOL_META };
  for (const bag of opts.saved ?? []) {
    for (const [mint, saved] of Object.entries(bag)) {
      m[mint] = {
        id: saved.id,
        symbol: saved.symbol,
        name: saved.name ?? saved.symbol,
        mint,
        decimals: saved.decimals,
        image: saved.image ?? null,
      };
    }
  }
  for (const [id, t] of Object.entries(opts.tokens ?? {})) {
    if (t.mint) m[t.mint] = { id, symbol: t.symbol, name: t.name, mint: t.mint, decimals: t.decimals, image: t.image };
  }
  for (const r of opts.rows ?? []) {
    m[r.mint] = {
      id: r.id,
      symbol: r.symbol,
      name: r.name,
      mint: r.mint,
      decimals: r.decimals ?? m[r.mint]?.decimals ?? 6,
      image: r.image ?? m[r.mint]?.image ?? null,
    };
  }
  return m;
}

/** Value a basket's recorded amounts clamped to what the wallet actually still holds. */
export function valueHoldings(opts: {
  amounts: Record<string, string> | undefined;
  byMint: Record<string, MintMeta>;
  prices: Record<string, number> | null;
  solPrice: number;
  bal: WalletBalances | null;
  fallbackPrices?: Record<string, number | null | undefined>;
}) {
  const { amounts, byMint, prices, solPrice, bal, fallbackPrices } = opts;
  const priceOf = (mint: string) =>
    mint === SOL_MINT
      ? (prices?.solana ?? solPrice)
      : (prices?.[byMint[mint]?.id] ?? fallbackPrices?.[mint] ?? 0);
  const decimalsOf = (mint: string) =>
    mint === SOL_MINT ? 9 : (bal?.tokens[mint]?.decimals ?? byMint[mint]?.decimals ?? 6);
  const heldRaw = (mint: string) => {
    const mine = BigInt(amounts?.[mint] ?? "0");
    if (!bal) return mine;
    const inWallet = mint === SOL_MINT ? BigInt(bal.sol) : BigInt(bal.tokens[mint]?.amount ?? "0");
    return mine < inWallet ? mine : inWallet;
  };
  const lines: HeldLine[] = Object.keys(amounts ?? {}).map((mint) => {
    const raw = heldRaw(mint);
    const value = (Number(raw) / 10 ** decimalsOf(mint)) * priceOf(mint);
    return {
      mint,
      raw,
      value,
      symbol: byMint[mint]?.symbol ?? mint.slice(0, 4),
      name: byMint[mint]?.name ?? "",
    };
  });
  const value = lines.reduce((a, l) => a + l.value, 0);
  const owned = !!amounts && lines.some((l) => l.raw > 0n);
  return { lines, value, owned, heldRaw, priceOf, decimalsOf };
}

/**
 * Compute target-vs-current drift and greedy direct excess→deficit swap legs.
 * Tracks remaining raw balance per excess mint so multi-leg splits never over-allocate.
 */
export function planRebalance(opts: {
  kind: "fundamental" | "strategy";
  basketMonth: string;
  positionMonth: string;
  rows: { mint: string; weight: number; symbol?: string; receipt?: string }[];
  solWeight: number;
  lines: HeldLine[];
  value: number;
  byMint: Record<string, MintMeta>;
  priceOf: (mint: string) => number;
  decimalsOf: (mint: string) => number;
  driftThresholdPct?: number;
  outByMint?: Record<string, string>;
  /** Fundamentals only show manual rebalance prompts once a newer monthly snapshot arrives. */
  gateFundamentalMonth?: boolean;
}): RebalancePlan {
  const empty: RebalancePlan = { needsRebalance: false, reasons: [], changes: [], legs: [], swapUsd: 0 };
  const { kind, basketMonth, positionMonth, rows, solWeight, lines, value, byMint, priceOf, decimalsOf, outByMint } = opts;
  if (!(value >= DUST_USD)) return empty;
  if (opts.gateFundamentalMonth && kind === "fundamental" && positionMonth >= basketMonth) return empty;

  const threshold = (opts.driftThresholdPct && opts.driftThresholdPct > 0 ? opts.driftThresholdPct : defaultDriftPct(kind)) / 100;
  const target = new Map(rows.map((r) => [r.mint, r.weight]));
  if (solWeight > 0) target.set(SOL_MINT, (target.get(SOL_MINT) ?? 0) + solWeight);

  const byLine = new Map(lines.map((l) => [l.mint, l]));
  const rowByMint = new Map(rows.map((r) => [r.mint, r]));
  const reasons: string[] = [];
  if (kind === "fundamental" && positionMonth < basketMonth) reasons.push(`new picks for ${basketMonth.slice(0, 7)}`);

  const excess: { mint: string; usd: number }[] = [];
  const deficit: { mint: string; usd: number }[] = [];
  const changes: PlanChange[] = [];
  const shortReceipt = (r: string) => r.split(" · ")[0];

  for (const mint of new Set([...target.keys(), ...lines.map((l) => l.mint)])) {
    const cur = byLine.get(mint)?.value ?? 0;
    const w = target.get(mint) ?? 0;
    const d = w * value - cur;
    if (d > DUST_USD) deficit.push({ mint, usd: d });
    if (d < -DUST_USD) excess.push({ mint, usd: -d });

    const row = rowByMint.get(mint);
    const sym = row?.symbol ?? byMint[mint]?.symbol ?? mint.slice(0, 4);
    if (w > 0 && cur < 0.01) {
      reasons.push(`+${sym}`);
      if (row) changes.push({ sign: "+", text: `${sym} ${weightPct(row.weight)}`, why: row.receipt ? shortReceipt(row.receipt) : "" });
    } else if (w === 0 && cur >= 0.01 && mint !== SOL_MINT) {
      reasons.push(`−${sym}`);
      const o = outByMint?.[mint];
      const why = o?.includes("out of the top") ? `${shortReceipt(o)} · not top ${rows.length}` : (o ?? "dropped from picks");
      changes.push({ sign: "−", text: sym, why });
    } else if (w > 0 && Math.abs(cur / value - w) >= threshold) {
      reasons.push(`${sym} ${( (cur / value) * 100 ).toFixed(1)}%→${(w * 100).toFixed(1)}%`);
      if (row) changes.push({ sign: "", text: `${sym} ${weightPct(cur / value)}→${weightPct(row.weight)}`, why: row.receipt ? shortReceipt(row.receipt) : "" });
    }
  }

  if (reasons.length === 0) return empty;

  excess.sort((a, b) => b.usd - a.usd);
  deficit.sort((a, b) => b.usd - a.usd);
  const legs: PlannedLeg[] = [];
  const left = new Map(lines.map((l) => [l.mint, l.raw]));

  for (const e of excess) {
    const p = priceOf(e.mint);
    if (!(p > 0)) continue;
    for (const d of deficit) {
      const x = Math.min(e.usd, d.usd);
      if (x < DUST_USD) continue;
      const want = BigInt(Math.floor((x / p) * 10 ** decimalsOf(e.mint)));
      const have = left.get(e.mint) ?? 0n;
      const amount = want < have ? want : have;
      if (amount <= 0n) continue;
      legs.push({
        key: `${e.mint}>${d.mint}`,
        inputMint: e.mint,
        outputMint: d.mint,
        amount,
        usd: x,
        label: `${byMint[e.mint]?.symbol ?? "?"} → ${byMint[d.mint]?.symbol ?? "?"}`,
      });
      left.set(e.mint, have - amount);
      e.usd -= x;
      d.usd -= x;
    }
  }

  // Native-SOL inputs go last: a strict signer policy may refuse their wrap transfer.
  legs.sort((a, b) => Number(a.inputMint === SOL_MINT) - Number(b.inputMint === SOL_MINT));
  const swapUsd = legs.reduce((a, l) => a + l.usd, 0);
  return { needsRebalance: true, reasons, changes, legs, swapUsd };
}
