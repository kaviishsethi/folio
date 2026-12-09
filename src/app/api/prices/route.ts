import { NextResponse, type NextRequest } from "next/server";
import { cachedPrices } from "@/server/coingecko";
import { allTokens } from "@/server/live";

// GET /api/prices?ids=a,b → { id: usd } from CoinGecko. Only known basket tokens.
export async function GET(req: NextRequest) {
  const known = allTokens();
  const ids = (req.nextUrl.searchParams.get("ids") ?? "")
    .split(",")
    .filter((id) => id === "solana" || id in known)
    .slice(0, 50)
    .sort();
  try {
    return NextResponse.json(await cachedPrices(ids.join(",")));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
