import "server-only";

const RPC = process.env.SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`Solana RPC ${res.status}`);
  const j = (await res.json()) as { result?: T; error?: { message?: string } };
  if (j.error) throw new Error(j.error.message ?? "Solana RPC error");
  return j.result as T;
}

type Accounts = { value: { account: { data: { parsed: { info: { mint: string; tokenAmount: { amount: string; decimals: number } } } } } }[] };

export type SolanaBalances = { sol: number; tokens: Record<string, { amount: string; decimals: number }> };

/** SOL in lamports plus every SPL / Token-2022 balance (raw, summed per mint) for `owner`. */
export async function fetchSolanaBalances(owner: string): Promise<SolanaBalances> {
  const [bal, ...lists] = await Promise.all([
    rpc<{ value: number }>("getBalance", [owner]),
    ...PROGRAMS.map((programId) => rpc<Accounts>("getTokenAccountsByOwner", [owner, { programId }, { encoding: "jsonParsed" }])),
  ]);
  const tokens: SolanaBalances["tokens"] = {};
  for (const list of lists)
    for (const a of list.value) {
      const { mint, tokenAmount } = a.account.data.parsed.info;
      const prev = BigInt(tokens[mint]?.amount ?? "0");
      tokens[mint] = { amount: (prev + BigInt(tokenAmount.amount)).toString(), decimals: tokenAmount.decimals };
    }
  return { sol: bal.value, tokens };
}
