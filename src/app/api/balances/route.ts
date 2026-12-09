import { NextResponse, type NextRequest } from "next/server";
import { isMint } from "@/server/jupiter";
import { fetchSolanaBalances } from "@/server/solana";

// GET /api/balances?owner= → { sol: lamports, tokens: { mint: { amount (raw), decimals } } }
export async function GET(req: NextRequest) {
  const owner = req.nextUrl.searchParams.get("owner");
  if (!isMint(owner)) return NextResponse.json({ error: "bad request" }, { status: 400 });
  try {
    return NextResponse.json(await fetchSolanaBalances(owner));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
