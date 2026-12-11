import "server-only";
import {
  type AutoEnrollmentPublic,
  type RebalanceHistoryEntry,
  type RebalanceRunResult,
  type RebalanceStatus,
  type RebalanceSwapLog,
  type RebalanceTrigger,
} from "@/lib/rebalance-types";
import {
  DUST_USD,
  NEW_ACCOUNT_LAMPORTS,
  SAFETY_LAMPORTS,
  SOL_MINT,
  TX_LAMPORTS,
  addRaw,
  buildMintIndex,
  defaultInterval,
  isIntervalDue,
  planRebalance,
  readableSwapError,
  shortAddr,
  subRaw,
  valueHoldings,
} from "@/lib/rebalance-plan";
import { cachedPrices } from "./coingecko";
import { getJupHeaders, getUltraBase } from "./jupiter";
import { getLive, type LiveState } from "./live";
import { logError, logInfo, logWarn } from "./log";
import { isPrivySignerConfigured, signSolanaTxWithPrivy } from "./privy";
import { listEnrollments, toPublic, updateEnrollment, type AutoEnrollment } from "./rebalance-store";
import { fetchSolanaBalances } from "./solana";
import { verifyRebalanceTransaction } from "./tx-verify";

export { isIntervalDue };

const HISTORY = 20;

type Meta = AutoEnrollmentPublic["meta"][string];
type Order = { requestId?: string; transaction?: string | null; outAmount?: string; errorCode?: number; errorMessage?: string; error?: string };
type Exec = { status?: string; signature?: string; error?: string; inputAmountResult?: string; outputAmountResult?: string };

function safeRawBigInt(v: string | undefined, fallback: bigint): bigint {
  return typeof v === "string" && /^\d{1,40}$/.test(v) ? BigInt(v) : fallback;
}

// One run per wallet at a time so concurrent baskets on the same wallet never race on SOL fees or shared mints.
const g = globalThis as typeof globalThis & { __folioRebalanceRunning?: Set<string> };
const running = (g.__folioRebalanceRunning ??= new Set());

/**
 * Bring one enrolled basket back to its target weights with the user's
 * delegated Privy wallet. Never throws: every failure is a result.
 */
export async function runAutoRebalanceForEnrollment(
  enrollment: AutoEnrollment,
  trigger: RebalanceTrigger,
  preloadedLive?: LiveState,
): Promise<RebalanceRunResult> {
  const key = enrollment.walletAddress;
  const base = { basketId: enrollment.basketId, walletAddress: enrollment.walletAddress };
  if (running.has(key)) return { ...base, status: "skipped", summary: "Already running", swapUsd: 0, swaps: [] };
  running.add(key);
  try {
    return await rebalance(enrollment, trigger, preloadedLive);
  } catch (e) {
    logError("rebalance.error", e, { basketId: enrollment.basketId, wallet: shortAddr(enrollment.walletAddress), trigger });
    return record(enrollment, trigger, { status: "error", summary: readableSwapError((e as Error).message ?? "Rebalance failed", 120), swaps: [] });
  } finally {
    running.delete(key);
  }
}

async function rebalance(enrollment: AutoEnrollment, trigger: RebalanceTrigger, preloadedLive?: LiveState): Promise<RebalanceRunResult> {
  if (!isPrivySignerConfigured()) {
    return record(enrollment, trigger, { status: "error", summary: "Signer not configured", swaps: [] });
  }
  const live = preloadedLive ?? (await getLive());
  const view = live.baskets.find((b) => b.id === enrollment.basketId);
  if (!view) return record(enrollment, trigger, { status: "error", summary: "Basket unavailable", swaps: [] });

  // Scheduled cron runs respect each user's chosen rebalance timing (manual "Run now" always checks immediately).
  if (trigger === "cron") {
    const due = isIntervalDue(enrollment, view);
    if (!due.due) {
      const interval = enrollment.interval ?? defaultInterval(view.kind);
      return {
        basketId: enrollment.basketId,
        walletAddress: enrollment.walletAddress,
        status: "skipped",
        summary: `Waiting for ${interval} schedule`,
        swapUsd: 0,
        swaps: [],
        enrollment: toPublic(enrollment),
      };
    }
  }

  const byMint = buildMintIndex({ saved: [enrollment.meta], tokens: live.tokens, rows: view.rows });
  const rowPrices = Object.fromEntries(view.rows.map((r) => [r.mint, r.price]));

  const ids = new Set(["solana", ...view.rows.map((r) => r.id)]);
  for (const mint of Object.keys(enrollment.amounts)) if (byMint[mint]) ids.add(byMint[mint].id);
  const [bal, prices] = await Promise.all([fetchSolanaBalances(enrollment.walletAddress), cachedPrices([...ids].sort().join(","))]);

  const { lines, value, priceOf, decimalsOf } = valueHoldings({
    amounts: enrollment.amounts,
    byMint,
    prices,
    solPrice: live.solPrice,
    bal,
    fallbackPrices: rowPrices,
  });
  const missingHeld = lines.find((l) => l.raw > 0n && !(priceOf(l.mint) > 0));
  if (missingHeld) {
    return record(enrollment, trigger, { status: "error", summary: `Price unavailable for ${missingHeld.symbol}`, swaps: [] });
  }
  const missingTarget = view.rows.find((r) => !(priceOf(r.mint) > 0));
  if (missingTarget) {
    return record(enrollment, trigger, { status: "error", summary: `Price unavailable for ${missingTarget.symbol}`, swaps: [] });
  }
  if (value < DUST_USD) return record(enrollment, trigger, { status: "skipped", summary: "No balance held", swaps: [] });

  const plan = planRebalance({
    kind: view.kind,
    basketMonth: view.month,
    positionMonth: enrollment.lastMonth,
    rows: view.rows,
    solWeight: view.sol,
    lines,
    value,
    byMint,
    priceOf,
    decimalsOf,
    driftThresholdPct: enrollment.driftThresholdPct,
  });
  if (!plan.needsRebalance) return record(enrollment, trigger, { status: "skipped", summary: "On target", swaps: [] });
  if (plan.legs.length === 0) {
    return record(enrollment, trigger, { status: "skipped", summary: `Drift too small to trade (${plan.reasons.join(", ")})`, swaps: [], month: view.month });
  }

  // ---- Gas + rent check before anything is signed ----
  const legs = plan.legs;
  const newAccounts = new Set(legs.map((l) => l.outputMint).filter((m) => m !== SOL_MINT && !bal.tokens[m])).size;
  const needLamports = BigInt(legs.length * TX_LAMPORTS + newAccounts * NEW_ACCOUNT_LAMPORTS + SAFETY_LAMPORTS);
  const solSpent = legs.filter((l) => l.inputMint === SOL_MINT).reduce((a, l) => a + l.amount, 0n);
  if (BigInt(bal.sol) - solSpent < needLamports) {
    const short = Number(needLamports - (BigInt(bal.sol) - solSpent)) / 1e9;
    return record(enrollment, trigger, { status: "error", summary: `Needs ${short.toFixed(4)} more SOL for fees`, swaps: [] });
  }

  // ---- Execute one leg at a time (one wallet: no competing blockhashes or SOL races) ----
  const ultra = getUltraBase();
  const jupHeaders = getJupHeaders();
  const swaps: RebalanceSwapLog[] = [];
  const delta = new Map<string, bigint>();
  const bump = (mint: string, by: bigint) => delta.set(mint, (delta.get(mint) ?? 0n) + by);
  let fatal: string | null = null;
  for (const leg of legs) {
    const log: RebalanceSwapLog = { label: leg.label, inputMint: leg.inputMint, outputMint: leg.outputMint, usd: leg.usd, ok: false };
    swaps.push(log);
    if (fatal) {
      log.error = `Not attempted: ${fatal}`;
      continue;
    }
    try {
      const q = new URLSearchParams({ inputMint: leg.inputMint, outputMint: leg.outputMint, amount: leg.amount.toString(), taker: enrollment.walletAddress });
      const orderRes = await fetch(`${ultra}/order?${q}`, { headers: jupHeaders, cache: "no-store", signal: AbortSignal.timeout(15_000) });
      const o = (await orderRes.json().catch(() => ({ error: `Jupiter ${orderRes.status}` }))) as Order;
      if (!orderRes.ok || !o.transaction || !o.requestId || o.errorCode != null || o.errorMessage || o.error) {
        log.error = readableSwapError(o.errorMessage ?? o.error ?? (orderRes.ok ? "No route" : `Jupiter ${orderRes.status}`), 120);
        continue;
      }
      try {
        verifyRebalanceTransaction(o.transaction, enrollment.walletAddress, leg.inputMint === SOL_MINT);
      } catch (e) {
        const reason = readableSwapError((e as Error).message || "Unsafe swap transaction", 120);
        logWarn("rebalance.tx_rejected", { basketId: enrollment.basketId, wallet: shortAddr(enrollment.walletAddress), leg: leg.label, reason });
        log.error = reason;
        continue;
      }
      let signedTransaction: string;
      try {
        signedTransaction = await signSolanaTxWithPrivy(enrollment.walletId, o.transaction);
      } catch (e) {
        // Signing failures are systemic (revoked signer, policy denial): stop here.
        fatal = readableSwapError((e as Error).message || "Signing failed", 120);
        log.error = fatal;
        continue;
      }
      const res = await fetch(`${ultra}/execute`, {
        method: "POST",
        headers: { ...jupHeaders, "content-type": "application/json" },
        body: JSON.stringify({ signedTransaction, requestId: o.requestId }),
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
      const x = (await res.json().catch(() => ({ status: "Failed", error: `Jupiter ${res.status}` }))) as Exec;
      if (!res.ok || x.status !== "Success") {
        log.error = readableSwapError(x.error ?? (res.ok ? "Swap failed" : `Jupiter ${res.status}`), 120);
        continue;
      }
      log.ok = true;
      log.signature = x.signature;
      bump(leg.inputMint, -safeRawBigInt(x.inputAmountResult, leg.amount));
      bump(leg.outputMint, safeRawBigInt(x.outputAmountResult ?? o.outAmount, 0n));
    } catch (e) {
      log.error = readableSwapError((e as Error).message || "Network error", 120);
    }
  }

  const landed = swaps.filter((s) => s.ok).length;
  const status: RebalanceStatus = landed === swaps.length ? "ok" : landed > 0 ? "partial" : "error";
  const failed = swaps.find((s) => !s.ok)?.error;
  const summary =
    status === "ok"
      ? `Rebalanced: ${plan.reasons.join(", ")}`
      : status === "partial"
        ? `${landed} of ${swaps.length} swaps landed (${failed})`
        : `No swaps landed (${failed})`;
  const meta: Record<string, Meta> = {};
  for (const s of swaps) {
    const info = byMint[s.outputMint];
    if (s.ok && info) meta[s.outputMint] = { id: info.id, symbol: info.symbol, name: info.name, decimals: decimalsOf(s.outputMint), image: info.image };
  }
  const result = await record(enrollment, trigger, { status, summary, swaps, delta, meta, month: status === "ok" ? view.month : undefined });
  logInfo("rebalance.run", {
    basketId: enrollment.basketId,
    wallet: shortAddr(enrollment.walletAddress),
    trigger,
    status: result.status,
    swapUsd: Math.round(result.swapUsd * 100) / 100,
    swaps: swaps.length,
    landed,
  });
  return result;
}

/**
 * Persist the outcome onto the freshest stored record (deltas, not snapshots,
 * so an enroll/update that landed during the run is kept). History is newest-first.
 */
async function record(
  enrollment: AutoEnrollment,
  trigger: RebalanceTrigger,
  r: { status: RebalanceStatus; summary: string; swaps: RebalanceSwapLog[]; delta?: Map<string, bigint>; meta?: Record<string, Meta>; month?: string },
): Promise<RebalanceRunResult> {
  const now = new Date().toISOString();
  const swapUsd = r.swaps.filter((s) => s.ok).reduce((a, s) => a + s.usd, 0);
  const saved = await updateEnrollment(enrollment.userId, enrollment.basketId, (cur) => {
    if (!cur) return null; // unenrolled mid-run: nothing to write
    const next: AutoEnrollment = { ...cur, amounts: { ...cur.amounts }, meta: { ...cur.meta, ...r.meta }, lastCheckedAt: now };
    for (const [mint, d] of r.delta ?? []) {
      next.amounts[mint] = d >= 0n ? addRaw(next.amounts[mint], d) : subRaw(next.amounts[mint], -d);
      if (next.amounts[mint] === "0") delete next.amounts[mint];
    }
    if (r.month) next.lastMonth = r.month;
    if (swapUsd > 0) next.lastRebalancedAt = now;
    // "On target" checks are not history; a repeated cron error only refreshes its timestamp.
    if (r.status !== "skipped" || trigger === "manual") {
      const entry: RebalanceHistoryEntry = { at: now, trigger, status: r.status, summary: r.summary, swapUsd, swaps: r.swaps };
      const latest = next.history[0];
      const repeat =
        latest &&
        trigger === "cron" &&
        latest.trigger === "cron" &&
        latest.status === r.status &&
        latest.summary === r.summary &&
        r.swaps.length === 0;
      next.history = (repeat ? [entry, ...next.history.slice(1)] : [entry, ...next.history]).slice(0, HISTORY);
    }
    return next;
  });
  return {
    basketId: enrollment.basketId,
    walletAddress: enrollment.walletAddress,
    status: r.status,
    summary: r.summary,
    swapUsd,
    swaps: r.swaps,
    enrollment: saved ? toPublic(saved) : undefined,
  };
}

/** Check every enabled enrollment, sharing one getLive() snapshot across the batch. */
export async function runAllAutoRebalances(): Promise<{ checked: number; rebalanced: number; results: RebalanceRunResult[] }> {
  const enrollments = await listEnrollments((x) => x.enabled);
  if (enrollments.length === 0) return { checked: 0, rebalanced: 0, results: [] };
  const live = await getLive();
  const results: RebalanceRunResult[] = [];
  for (const e of enrollments) results.push(await runAutoRebalanceForEnrollment(e, "cron", live));
  return { checked: results.length, rebalanced: results.filter((r) => r.swapUsd > 0).length, results };
}
