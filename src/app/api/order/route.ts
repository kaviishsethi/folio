import { NextResponse, type NextRequest } from "next/server";
import { ULTRA, isMint, jupHeaders } from "@/server/jupiter";

// GET /api/order?inputMint&outputMint&amount&taker → Jupiter Ultra order (unsigned tx).
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const inputMint = q.get("inputMint");
  const outputMint = q.get("outputMint");
  const amount = q.get("amount");
  const taker = q.get("taker");
  if (!isMint(inputMint) || !isMint(outputMint) || !amount || !/^\d{1,40}$/.test(amount) || BigInt(amount) <= 0n || (taker && !isMint(taker))) {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  const url = `${ULTRA}/order?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}${taker ? `&taker=${taker}` : ""}`;
  const res = await fetch(url, { headers: jupHeaders, cache: "no-store", signal: AbortSignal.timeout(15_000) });
  const body = await res.json().catch(() => ({ error: `Jupiter ${res.status}` }));
  return NextResponse.json(body, { status: res.ok ? 200 : 502 });
}
