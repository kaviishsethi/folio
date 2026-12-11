import { NextResponse, type NextRequest } from "next/server";
import { isMint } from "@/server/jupiter";
import { logError } from "@/server/log";
import { rateLimitResponse } from "@/server/rate-limit";
import { fetchSolanaBalances } from "@/server/solana";

// GET /api/balances?owner= → { sol: lamports, tokens: { mint: { amount (raw), decimals } } }
export async function GET(req: NextRequest) {
  const limited = rateLimitResponse(req, { bucket: "balances", limit: 60, windowMs: 60_000 });
  if (limited) return limited;

  const owner = req.nextUrl.searchParams.get("owner");
  if (!isMint(owner)) return NextResponse.json({ error: "bad request" }, { status: 400 });
  try {
    return NextResponse.json(await fetchSolanaBalances(owner));
  } catch (e) {
    logError("api.balances", e);
    return NextResponse.json({ error: "Could not load Solana balances" }, { status: 502 });
  }
}
