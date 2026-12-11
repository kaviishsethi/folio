import { NextResponse, type NextRequest } from "next/server";
import { cachedPrices, cachedSolanaMints } from "@/server/coingecko";
import { allTokens } from "@/server/live";
import { logError } from "@/server/log";
import { rateLimitResponse } from "@/server/rate-limit";

// GET /api/prices?ids=a,b → { id: usd } from CoinGecko.
// Validates against static backtest tokens + 24h-cached Solana mint directory (never blocks on getLive()).
export async function GET(req: NextRequest) {
  const limited = rateLimitResponse(req, { bucket: "prices", limit: 60, windowMs: 60_000 });
  if (limited) return limited;

  if (!process.env.COINGECKO_API_KEY) return NextResponse.json({});
  const known = allTokens();
  const requested = [
    ...new Set(
      (req.nextUrl.searchParams.get("ids") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ].slice(0, 50);

  if (requested.length === 0) return NextResponse.json({});

  const needsCatalog = requested.some((id) => id !== "solana" && !Object.hasOwn(known, id));
  const solMints = needsCatalog ? await cachedSolanaMints().catch((): Record<string, string> => ({})) : {};
  const ids = requested
    .filter((id) => id === "solana" || Object.hasOwn(known, id) || Object.hasOwn(solMints, id))
    .sort();

  if (ids.length === 0) return NextResponse.json({});
  try {
    return NextResponse.json(await cachedPrices(ids.join(",")));
  } catch (e) {
    logError("api.prices", e);
    return NextResponse.json({ error: "Price service temporarily unavailable" }, { status: 502 });
  }
}
