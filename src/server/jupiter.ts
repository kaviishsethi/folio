import "server-only";
import { PublicKey } from "@solana/web3.js";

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
