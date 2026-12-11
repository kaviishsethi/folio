import "server-only";
import { PublicKey } from "@solana/web3.js";

// Jupiter Ultra: quotes, builds and lands swaps. With JUPITER_API_KEY set, the
// keyed endpoint is used; without it, the free lite endpoint.
export const getUltraBase = () => (process.env.JUPITER_API_KEY ? "https://api.jup.ag/ultra/v1" : "https://lite-api.jup.ag/ultra/v1");
export const getJupHeaders = (): Record<string, string> => (process.env.JUPITER_API_KEY ? { "x-api-key": process.env.JUPITER_API_KEY } : {});

/** Validates a canonical base58-encoded 32-byte Solana address / mint. */
export function isMint(s: string | null | undefined): s is string {
  if (!s || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false;
  try {
    const pk = new PublicKey(s);
    return pk.toBytes().length === 32 && pk.toBase58() === s;
  } catch {
    return false;
  }
}

export const isSolanaAddress = isMint;
