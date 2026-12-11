import { NextResponse, type NextRequest } from "next/server";
import { getJupHeaders, JUPITER_SWAP } from "@/server/jupiter-api";
import { isMint } from "@/server/jupiter";
import { logError } from "@/server/log";
import { rateLimitResponse } from "@/server/rate-limit";
import { U64_MAX } from "@/server/tx-verify";

// GET /api/order?inputMint&outputMint&amount&taker → Jupiter order (unsigned tx).
export async function GET(req: NextRequest) {
  const limited = rateLimitResponse(req, { bucket: "order", limit: 60, windowMs: 60_000 });
  if (limited) return limited;

  const q = req.nextUrl.searchParams;
  const inputMint = q.get("inputMint");
  const outputMint = q.get("outputMint");
  const amount = q.get("amount");
  const taker = q.get("taker");
  if (
    !isMint(inputMint) ||
    !isMint(outputMint) ||
    inputMint === outputMint ||
    !amount ||
    !/^\d{1,20}$/.test(amount) ||
    BigInt(amount) <= 0n ||
    BigInt(amount) > U64_MAX ||
    (taker && !isMint(taker))
  ) {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  const url = `${JUPITER_SWAP}/order?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}${taker ? `&taker=${taker}` : ""}`;
  try {
    const res = await fetch(url, { headers: getJupHeaders(), cache: "no-store", signal: AbortSignal.timeout(15_000) });
    const body = await res.json().catch(() => ({ error: `Jupiter ${res.status}` }));
    return NextResponse.json(body, { status: res.ok ? 200 : 502 });
  } catch (e) {
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
      return NextResponse.json({ error: "Jupiter quote timed out" }, { status: 504 });
    }
    logError("api.order", e);
    return NextResponse.json({ error: "Jupiter quote service unavailable" }, { status: 502 });
  }
}
