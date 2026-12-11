import { HttpError, errorResponse, verifyPrivyRequest } from "@/server/privy";
import { rateLimitResponse } from "@/server/rate-limit";
import { listEnrollments } from "@/server/rebalance-store";
import { runAutoRebalanceForEnrollment } from "@/server/rebalancer";
import type { RebalanceRunResult } from "@/lib/rebalance-types";

// POST /api/rebalance/run {basketId?} → rebalance one enrolled basket now, or all of this user's enabled ones.
export async function POST(req: Request) {
  const limitedIp = rateLimitResponse(req, { bucket: "rebalance-run-ip", limit: 20, windowMs: 60_000 });
  if (limitedIp) return limitedIp;

  try {
    const { userId, wallet } = await verifyPrivyRequest(req);
    const limitedUser = rateLimitResponse(req, { bucket: "rebalance-run-user", limit: 10, windowMs: 60_000, keySuffix: userId });
    if (limitedUser) return limitedUser;

    if (!wallet) throw new HttpError(400, "No Solana account found");
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Invalid run request");
    const { basketId, all } = body;
    if (all !== true && !basketId) throw new HttpError(400, "Choose a basket or explicitly request all");
    if (basketId !== undefined && typeof basketId !== "string") throw new HttpError(400, "bad basketId");
    const mine = await listEnrollments((e) => e.userId === userId && e.enabled && (!basketId || e.basketId === basketId));
    if (basketId && mine.length === 0) throw new HttpError(404, "Not enrolled in this basket");
    const results: RebalanceRunResult[] = [];
    for (const e of mine) {
      // Only ever trade the wallet Privy says this user owns right now.
      if (e.walletId !== wallet.id || e.walletAddress !== wallet.address) {
        results.push({ basketId: e.basketId, walletAddress: e.walletAddress, status: "error", summary: "Enrolled with a different wallet; enroll again", swapUsd: 0, swaps: [] });
        continue;
      }
      results.push(await runAutoRebalanceForEnrollment(e, "manual"));
    }
    return Response.json({ ok: true, results });
  } catch (e) {
    return errorResponse(e);
  }
}
