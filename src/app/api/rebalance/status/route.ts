import { connection } from "next/server";
import { errorResponse, isPrivyServerConfigured, isPrivySignerConfigured, verifyPrivyRequest } from "@/server/privy";
import { listEnrollments, toPublic } from "@/server/rebalance-store";
import type { RebalanceStatusResponse } from "@/lib/rebalance-types";

// GET /api/rebalance/status (Bearer Privy token) → this user's wallet and auto-rebalance enrollments.
export async function GET(req: Request) {
  await connection();
  if (!isPrivyServerConfigured()) {
    return Response.json({ configured: false, signerConfigured: false, wallet: null, enrollments: [] } satisfies RebalanceStatusResponse);
  }
  try {
    const { userId, wallet } = await verifyPrivyRequest(req);
    const enrollments = await listEnrollments((e) => e.userId === userId);
    return Response.json({
      configured: true,
      signerConfigured: isPrivySignerConfigured(),
      wallet,
      enrollments: enrollments.map(toPublic),
    } satisfies RebalanceStatusResponse);
  } catch (e) {
    return errorResponse(e);
  }
}
