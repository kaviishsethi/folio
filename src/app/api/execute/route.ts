import { NextResponse, type NextRequest } from "next/server";
import { getJupHeaders, getUltraBase } from "@/server/jupiter";
import { logError } from "@/server/log";
import { rateLimitResponse } from "@/server/rate-limit";
import { isStrictBase64 } from "@/server/tx-verify";

// POST /api/execute {signedTransaction, requestId} → Jupiter Ultra lands the signed swap.
export async function POST(req: NextRequest) {
  const limited = rateLimitResponse(req, { bucket: "execute", limit: 30, windowMs: 60_000 });
  if (limited) return limited;

  const { signedTransaction, requestId } = await req.json().catch(() => ({}));
  if (
    typeof signedTransaction !== "string" ||
    !isStrictBase64(signedTransaction, 64, 4000) ||
    typeof requestId !== "string" ||
    requestId.trim().length === 0 ||
    requestId.length > 200
  ) {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  try {
    const res = await fetch(`${getUltraBase()}/execute`, {
      method: "POST",
      headers: { ...getJupHeaders(), "content-type": "application/json" },
      body: JSON.stringify({ signedTransaction, requestId }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const body = await res.json().catch(() => ({ status: "Failed", error: `Jupiter ${res.status}` }));
    return NextResponse.json(body, { status: res.ok ? 200 : 502 });
  } catch (e) {
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
      return NextResponse.json({ status: "Failed", error: "Jupiter execute timed out" }, { status: 504 });
    }
    logError("api.execute", e);
    return NextResponse.json({ status: "Failed", error: "Jupiter execute service unavailable" }, { status: 502 });
  }
}
