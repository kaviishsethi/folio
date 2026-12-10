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

export async function getLatestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: number }> {
  const res = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>("getLatestBlockhash", [
    { commitment: "confirmed" },
  ]);
  return res.value;
}

/** Broadcasts a signed base64 Solana transaction and waits for confirmed commitment. */
export async function sendAndConfirmSignedTx(signedBase64: string): Promise<string> {
  const signature = await rpc<string>("sendTransaction", [
    signedBase64,
    { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 3 },
  ]);
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const res = await rpc<{ value: ({ err: unknown; confirmationStatus?: string } | null)[] }>("getSignatureStatuses", [
      [signature],
      { searchTransactionHistory: false },
    ]);
    const st = res.value[0];
    if (st) {
      if (st.err) throw new Error("Deposit transaction failed on-chain");
      if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") return signature;
    }
    await new Promise((r) => setTimeout(r, 900));
  }
  throw new Error("Deposit sent, waiting for confirmation took too long");
}
