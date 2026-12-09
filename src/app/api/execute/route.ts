import { NextResponse, type NextRequest } from "next/server";
import { ULTRA, jupHeaders } from "@/server/jupiter";

// POST /api/execute {signedTransaction, requestId} → Jupiter Ultra lands the signed swap.
export async function POST(req: NextRequest) {
  const { signedTransaction, requestId } = await req.json().catch(() => ({}));
  if (typeof signedTransaction !== "string" || typeof requestId !== "string" || signedTransaction.length > 4000) {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  const res = await fetch(`${ULTRA}/execute`, {
    method: "POST",
    headers: { ...jupHeaders, "content-type": "application/json" },
    body: JSON.stringify({ signedTransaction, requestId }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json().catch(() => ({ status: "Failed", error: `Jupiter ${res.status}` }));
  return NextResponse.json(body, { status: res.ok ? 200 : 502 });
}
