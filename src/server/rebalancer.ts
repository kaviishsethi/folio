import "server-only";
import {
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
  buildMintIndex,
  defaultInterval,
  isIntervalDue,
  planRebalance,
  readableSwapError,
  shortAddr,
  valueHoldings,
} from "@/lib/rebalance-plan";
import { checkOrder, settlement, type Order } from "@/lib/settlement";
import { cachedPrices, cachedSolanaMints } from "./coingecko";
import { getJupHeaders, JUPITER_SWAP } from "./jupiter-api";
import { getLive, type LiveState } from "./live";
import { logError, logInfo, logWarn } from "./log";
import { isPrivySignerConfigured, signSolanaTxWithPrivy } from "./privy";
import { beginSwap, commitSwap, mayTrade, getEnrollment, listEnrollments, toPublic, updateEnrollment, type AutoEnrollment } from "./rebalance-store";
import { fetchSolanaBalances } from "./solana";
import { verifyRebalanceTransaction } from "./tx-verify";

export { isIntervalDue };

const HISTORY = 20;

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
    const current = await getEnrollment(enrollment.userId, enrollment.basketId);
    if (!current || !mayTrade(enrollment, current)) {
      const summary = current?.pendingSwap ? "Paused. Check wallet activity before enrolling again." : "Enrollment changed or disabled";
      return { ...base, status: "skipped", summary, swapUsd: 0, swaps: [] };
    }
    return await rebalance(current, trigger, preloadedLive);
  } catch (e) {
    logError("rebalance.error", e, { basketId: enrollment.basketId, wallet: shortAddr(enrollment.walletAddress), trigger });
    return { ...base, status: "error", summary: "Rebalance interrupted. Check wallet activity.", swapUsd: 0, swaps: [] };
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

  const byMint = buildMintIndex({ tokens: live.tokens, rows: view.rows });
  // Client-saved labels are insufficient evidence of a rotated-out token's price ID.
  const unknown = Object.keys(enrollment.amounts).filter(mint => !byMint[mint]);
  if (unknown.length) {
    const catalog = await cachedSolanaMints();
    for (const mint of unknown) {
      const token = enrollment.meta[mint];
      if (!token || catalog[token.id] !== mint) {
        return record(enrollment, trigger, { status: "error", summary: "Unverified holding. Review holdings.", swaps: [] });
      }
      byMint[mint] = { ...token, mint, name: token.name ?? token.symbol, image: token.image ?? null };
    }
  }

  const ids = new Set(["solana", ...view.rows.map((r) => r.id)]);
  for (const mint of Object.keys(enrollment.amounts)) if (byMint[mint]) ids.add(byMint[mint].id);
  const [bal, prices, siblings] = await Promise.all([
    fetchSolanaBalances(enrollment.walletAddress),
    cachedPrices([...ids].sort().join(",")),
    listEnrollments(e => e.walletAddress === enrollment.walletAddress && e.enabled),
  ]);

  const { lines, value, priceOf, decimalsOf } = valueHoldings({
    amounts: enrollment.amounts,
    byMint,
    prices,
    solPrice: 0,
    bal,
  });
  if (lines.some(({mint}) => {
    const claims = siblings.reduce((sum,e) => sum + BigInt(e.amounts[mint] ?? "0"), 0n);
    return claims > BigInt(mint === SOL_MINT ? bal.sol : bal.tokens[mint]?.amount ?? "0");
  })) {
    return record(enrollment, trigger, { status: "error", summary: "Wallet balance changed. Review holdings.", swaps: [] });
  }
  const missingHeld = lines.find((l) => l.raw > 0n && !(priceOf(l.mint) > 0));
  if (missingHeld) {
    return record(enrollment, trigger, { status: "error", summary: `Price unavailable for ${missingHeld.symbol}`, swaps: [] });
  }
  const missingTarget = view.rows.find((r) => !(priceOf(r.mint) > 0));
  if (view.sol > 0 && !(prices.solana > 0)) return record(enrollment, trigger, { status: "error", summary: "SOL price unavailable", swaps: [] });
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
  const jupHeaders = getJupHeaders();
  const swaps: RebalanceSwapLog[] = [];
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
      const orderRes = await fetch(`${JUPITER_SWAP}/order?${q}`, { headers: jupHeaders, cache: "no-store", signal: AbortSignal.timeout(15_000) });
      const o = (await orderRes.json().catch(() => ({ error: `Jupiter ${orderRes.status}` }))) as Order;
      if (!orderRes.ok) throw new Error("Quote unavailable");
      checkOrder(o, { ...leg, amount: String(leg.amount) });
      try {
        verifyRebalanceTransaction(o.transaction, enrollment.walletAddress, leg.inputMint === SOL_MINT ? leg.amount : 0n);
      } catch (e) {
        const reason = readableSwapError((e as Error).message || "Unsafe swap transaction", 120);
        logWarn("rebalance.tx_rejected", { basketId: enrollment.basketId, wallet: shortAddr(enrollment.walletAddress), leg: leg.label, reason });
        log.error = reason;
        continue;
      }
      let signedTransaction: string;
      try {
        if (!mayTrade(enrollment, await getEnrollment(enrollment.userId, enrollment.basketId))) {
          throw new Error("Enrollment changed");
        }
        signedTransaction = await signSolanaTxWithPrivy(enrollment.walletId, o.transaction);
      } catch (e) {
        // Signing failures are systemic (revoked signer, policy denial): stop here.
        fatal = readableSwapError((e as Error).message || "Signing failed", 120);
        log.error = fatal;
        continue;
      }
      // Write before submission. If the process stops between submission and
      // confirmation the next run sees an outstanding swap and cannot repeat it.
      fatal = "Enrollment changed";
      await beginSwap(enrollment, o.requestId);
      fatal = "Settlement unconfirmed. Check wallet activity.";
      const res = await fetch(`${JUPITER_SWAP}/execute`, {
        method: "POST",
        headers: { ...jupHeaders, "content-type": "application/json" },
        body: JSON.stringify({ signedTransaction, requestId: o.requestId }),
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
      const fill = settlement(res.ok ? await res.json() : null, leg.amount.toString());
      log.signature = fill.signature;
      if (!fill.ok) {
        log.error = fill.error;
        continue;
      }
      log.ok = true;
      const info = byMint[leg.outputMint];
      enrollment = await commitSwap(enrollment, o.requestId, leg, fill,
        info ? { ...info, decimals: decimalsOf(leg.outputMint) } : undefined);
      fatal = null;
    } catch (e) {
      log.error = fatal ?? readableSwapError((e as Error).message || "Network error", 120);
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
        : `No swaps confirmed (${failed})`;
  const result = await record(enrollment, trigger, { status, summary, swaps, month: status === "ok" ? view.month : undefined });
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

/** Fills are already durable. Attach the summary only to the same enrollment. */
async function record(
  enrollment: AutoEnrollment,
  trigger: RebalanceTrigger,
  r: { status: RebalanceStatus; summary: string; swaps: RebalanceSwapLog[]; month?: string },
): Promise<RebalanceRunResult> {
  const now = new Date().toISOString();
  const swapUsd = r.swaps.filter((s) => s.ok).reduce((a, s) => a + s.usd, 0);
  const saved = await updateEnrollment(enrollment.userId, enrollment.basketId, (cur) => {
    if (!cur || cur.enrolledAt !== enrollment.enrolledAt || cur.walletId !== enrollment.walletId) return cur ?? null;
    const next: AutoEnrollment = { ...cur, lastCheckedAt: now };
    if (r.month) next.lastMonth = r.month;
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
