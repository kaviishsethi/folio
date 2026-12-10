"use client";
import { VersionedTransaction } from "@solana/web3.js";

const b64ToBytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const bytesToB64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

export type DepositRequest = {
  from: string;
  solLamports?: bigint;
  usdcRaw?: bigint;
};

export async function prepareDepositTx(token: string, input: DepositRequest): Promise<VersionedTransaction> {
  const res = await fetch("/api/deposit/prepare", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({
      from: input.from,
      solLamports: input.solLamports ? input.solLamports.toString() : "0",
      usdcRaw: input.usdcRaw ? input.usdcRaw.toString() : "0",
    }),
  });
  const j = (await res.json().catch(() => ({}))) as { transaction?: string; error?: string };
  if (!res.ok || !j.transaction) throw new Error(j.error ?? "Could not prepare deposit");
  return VersionedTransaction.deserialize(b64ToBytes(j.transaction));
}

export async function sendDepositTx(token: string, signed: VersionedTransaction): Promise<string> {
  const res = await fetch("/api/deposit/send", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ signedTransaction: bytesToB64(signed.serialize()) }),
  });
  const j = (await res.json().catch(() => ({}))) as { signature?: string; error?: string };
  if (!res.ok || !j.signature) throw new Error(j.error ?? "Deposit failed");
  return j.signature;
}
