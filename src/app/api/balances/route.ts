import { NextResponse, type NextRequest } from "next/server";
import { isMint } from "@/server/jupiter";

const RPC = process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    cache: "no-store",
  });
  const j = await res.json();
  if (j.error) throw new Error(j.error.message);
  return j.result as T;
}

type Accounts = { value: { account: { data: { parsed: { info: { mint: string; tokenAmount: { amount: string; decimals: number } } } } } }[] };

// GET /api/balances?owner= → { sol: lamports, tokens: { mint: { amount (raw), decimals } } }
export async function GET(req: NextRequest) {
  const owner = req.nextUrl.searchParams.get("owner");
  if (!isMint(owner)) return NextResponse.json({ error: "bad request" }, { status: 400 });
  try {
    const [bal, ...lists] = await Promise.all([
      rpc<{ value: number }>("getBalance", [owner]),
      ...PROGRAMS.map((programId) => rpc<Accounts>("getTokenAccountsByOwner", [owner, { programId }, { encoding: "jsonParsed" }])),
    ]);
    const tokens: Record<string, { amount: string; decimals: number }> = {};
    for (const list of lists)
      for (const a of list.value) {
        const { mint, tokenAmount } = a.account.data.parsed.info;
        const prev = BigInt(tokens[mint]?.amount ?? "0");
        tokens[mint] = { amount: (prev + BigInt(tokenAmount.amount)).toString(), decimals: tokenAmount.decimals };
      }
    return NextResponse.json({ sol: bal.value, tokens });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
