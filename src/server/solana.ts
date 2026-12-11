import "server-only";
import { redact } from "./log";

const PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
const getRpcUrl = () => process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class SolanaRpcNonRetryableError extends Error {}

async function rpc<T>(method: string, params: unknown[], retries = 2): Promise<T> {
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(getRpcUrl(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          await sleep(300 * (attempt + 1));
          continue;
        }
        throw new SolanaRpcNonRetryableError(`Solana RPC ${res.status}`);
      }
      const j = (await res.json().catch(() => null)) as { result?: T; error?: { message?: string } } | null;
      if (!j || typeof j !== "object") {
        throw new Error("Invalid Solana RPC response");
      }
      if (j.error) {
        throw new SolanaRpcNonRetryableError(redact(j.error.message ?? "Solana RPC error"));
      }
      if (!("result" in j)) {
        throw new Error("Missing Solana RPC result");
      }
      return j.result as T;
    } catch (e) {
      if (e instanceof SolanaRpcNonRetryableError) throw e;
      lastErr = e instanceof Error ? new Error(redact(e.message)) : new Error("Solana RPC error");
      if (attempt < retries) {
        await sleep(300 * (attempt + 1));
        continue;
      }
    }
  }
  throw lastErr ?? new Error("Solana RPC unavailable");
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
    for (const a of list?.value ?? []) {
      const { mint, tokenAmount } = a.account.data.parsed.info;
      const prev = BigInt(tokens[mint]?.amount ?? "0");
      tokens[mint] = { amount: (prev + BigInt(tokenAmount.amount)).toString(), decimals: tokenAmount.decimals };
    }
  return { sol: bal?.value ?? 0, tokens };
}

export async function getLatestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: number }> {
  const res = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>("getLatestBlockhash", [
    { commitment: "confirmed" },
  ]);
  return res.value;
}

/** Broadcasts a signed base64 Solana transaction (never retried automatically) and waits for confirmed commitment. */
export async function sendAndConfirmSignedTx(signedBase64: string): Promise<string> {
  const signature = await rpc<string>(
    "sendTransaction",
    [signedBase64, { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 3 }],
    0,
  );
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
    await sleep(900);
  }
  throw new Error("Deposit sent, waiting for confirmation took too long");
}
