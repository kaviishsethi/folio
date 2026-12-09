import { NextResponse, type NextRequest } from "next/server";
import { cachedPrices, cachedSolanaMints } from "@/server/coingecko";
import { allTokens } from "@/server/live";

// GET /api/prices?ids=a,b → { id: usd } from CoinGecko.
// Validates against static backtest tokens + 24h-cached Solana mint directory (never blocks on getLive()).
export async function GET(req: NextRequest) {
  const known = allTokens();
  const solMints = await cachedSolanaMints().catch((): Record<string, string> => ({}));
  const ids = [
    ...new Set(
      (req.nextUrl.searchParams.get("ids") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter((id) => id === "solana" || Object.hasOwn(known, id) || Object.hasOwn(solMints, id)),
    ),
  ]
    .slice(0, 50)
    .sort();
  try {
    return NextResponse.json(await cachedPrices(ids.join(",")));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
