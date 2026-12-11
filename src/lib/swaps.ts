"use client";
// Jupiter Ultra swaps through our proxy: quote every leg, sign all legs in one
// wallet popup, then land each leg sequentially and report it back row by row.
import { VersionedTransaction } from "@solana/web3.js";
import { SOL_MINT, SOL_RESERVE_LAMPORTS, USDC_MINT, readableSwapError, type WalletBalances } from "./rebalance-plan";

export { SOL_MINT, SOL_RESERVE_LAMPORTS, USDC_MINT };
export type Balances = WalletBalances;

export type Leg = { key: string; inputMint: string; outputMint: string; amount: string };
export type Order = { requestId: string; transaction: string | null; outAmount: string; errorMessage?: string; errorCode?: number; error?: string };
export type LegResult = { ok: true; signature: string; inAmount: string; outAmount: string } | { ok: false; error: string };

const b64ToBytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const bytesToB64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

export async function order(leg: Leg, taker?: string, signal?: AbortSignal): Promise<Order> {
  const q = new URLSearchParams({ inputMint: leg.inputMint, outputMint: leg.outputMint, amount: leg.amount });
  if (taker) q.set("taker", taker);
  const res = await fetch(`/api/order?${q}`, { signal });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? "Quote failed");
  return j as Order;
}

type SignAll = <T extends VersionedTransaction>(txs: T[]) => Promise<T[]>;

/**
 * Quote, sign together, and execute sequentially (avoids write-lock / balance races
 * when multiple legs share an input mint). `onLeg` fires as each leg lands.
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
    if (bad) onLeg(l.key, { ok: false, error: readableSwapError(o.errorMessage ?? o.error ?? "No route", 60) });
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
  for (let i = 0; i < ready.length; i++) {
    const { l, o } = ready[i];
    onLeg(l.key, "sending");
    try {
      const res = await fetch("/api/execute", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ signedTransaction: bytesToB64(signed[i].serialize()), requestId: o.requestId }),
      });
      const j = await res.json().catch(() => ({ status: "Failed", error: `Server error (${res.status})` }));
      if (res.ok && j.status === "Success") {
        onLeg(l.key, { ok: true, signature: j.signature, inAmount: j.inputAmountResult ?? l.amount, outAmount: j.outputAmountResult ?? o.outAmount });
      } else {
        onLeg(l.key, { ok: false, error: readableSwapError(j.error ?? "Swap failed", 60) });
      }
    } catch {
      onLeg(l.key, { ok: false, error: "Network error" });
    }
  }
}

export async function balances(owner: string, signal?: AbortSignal): Promise<Balances> {
  const res = await fetch(`/api/balances?owner=${owner}`, { cache: "no-store", signal });
  if (!res.ok) throw new Error("Could not read wallet");
  return res.json();
}
