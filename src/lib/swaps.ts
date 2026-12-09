"use client";
// Jupiter Ultra swaps through our proxy: quote every leg, sign all legs in one
// wallet popup, then land each leg and report it back row by row.
import { VersionedTransaction } from "@solana/web3.js";

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const SOL_RESERVE_LAMPORTS = 20_000_000; // 0.02 SOL kept for fees and new token accounts

export type Leg = { key: string; inputMint: string; outputMint: string; amount: string };
export type Order = { requestId: string; transaction: string | null; outAmount: string; errorMessage?: string; errorCode?: number; error?: string };
export type LegResult = { ok: true; signature: string; inAmount: string; outAmount: string } | { ok: false; error: string };

const b64ToBytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const bytesToB64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

export async function order(leg: Leg, taker?: string): Promise<Order> {
  const q = new URLSearchParams({ inputMint: leg.inputMint, outputMint: leg.outputMint, amount: leg.amount });
  if (taker) q.set("taker", taker);
  const res = await fetch(`/api/order?${q}`);
  const j = await res.json();
  if (!res.ok) throw new Error(j.error ?? "Quote failed");
  return j as Order;
}

type SignAll = <T extends VersionedTransaction>(txs: T[]) => Promise<T[]>;

/**
 * Quote, sign together, and execute. `onLeg` fires as each leg lands.
 * Legs whose quote fails are reported as failed without blocking the rest.
 */
export async function runLegs(
  legs: Leg[],
  taker: string,
  signAll: SignAll,
  onLeg: (key: string, r: LegResult | "signing" | "sending") => void,
): Promise<void> {
  const orders = await Promise.all(
    legs.map((l) => order(l, taker).catch((e: Error) => ({ requestId: "", transaction: null, outAmount: "0", errorMessage: e.message }) as Order)),
  );
  // Ultra can return a transaction alongside an error (e.g. insufficient funds): never sign those.
  const ready = legs.map((l, i) => ({ l, o: orders[i] })).filter(({ l, o }) => {
    const bad = !o.transaction || o.errorCode != null || !!o.errorMessage || !!o.error;
    if (bad) onLeg(l.key, { ok: false, error: readable(o.errorMessage ?? o.error ?? "No route") });
    return !bad;
  });
  if (ready.length === 0) return;
  ready.forEach(({ l }) => onLeg(l.key, "signing"));
  const txs = ready.map(({ o }) => VersionedTransaction.deserialize(b64ToBytes(o.transaction!)));
  let signed: VersionedTransaction[];
  try {
    signed = await signAll(txs);
  } catch {
    ready.forEach(({ l }) => onLeg(l.key, { ok: false, error: "Cancelled in wallet" }));
    return;
  }
  await Promise.all(
    ready.map(async ({ l, o }, i) => {
      onLeg(l.key, "sending");
      try {
        const res = await fetch("/api/execute", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ signedTransaction: bytesToB64(signed[i].serialize()), requestId: o.requestId }),
        });
        const j = await res.json();
        if (j.status === "Success") {
          onLeg(l.key, { ok: true, signature: j.signature, inAmount: j.inputAmountResult ?? l.amount, outAmount: j.outputAmountResult ?? o.outAmount });
        } else {
          onLeg(l.key, { ok: false, error: readable(j.error ?? "Swap failed") });
        }
      } catch {
        onLeg(l.key, { ok: false, error: "Network error" });
      }
    }),
  );
}

function readable(e: string): string {
  const s = e.toLowerCase();
  if (s.includes("insufficient")) return "Not enough balance";
  if (s.includes("slippage") || s.includes("0x1771")) return "Price moved";
  if (s.includes("expired") || s.includes("blockhash")) return "Took too long";
  if (s.includes("route")) return "No route right now";
  return e.length > 60 ? "Swap failed" : e;
}

export type Balances = { sol: number; tokens: Record<string, { amount: string; decimals: number }> };
export async function balances(owner: string): Promise<Balances> {
  const res = await fetch(`/api/balances?owner=${owner}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Could not read wallet");
  return res.json();
}
