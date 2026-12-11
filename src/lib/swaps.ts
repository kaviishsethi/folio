"use client";
// Jupiter swaps through our proxy: quote every leg, sign all legs in one
// wallet popup, then land each leg sequentially and report it back row by row.
import { checkOrder, settlement, type Order, type LegResult } from "./settlement";
import { VersionedTransaction } from "@solana/web3.js";
import { SOL_MINT, SOL_RESERVE_LAMPORTS, USDC_MINT, readableSwapError, type WalletBalances } from "./rebalance-plan";

export { SOL_MINT, SOL_RESERVE_LAMPORTS, USDC_MINT };
export type Balances = WalletBalances;

export type Leg = { key: string; inputMint: string; outputMint: string; amount: string };
export type { Order, LegResult };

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
  const quoted = await Promise.all(
    legs.map(async (leg) => {
      try {
        const o = await order(leg, taker);
        checkOrder(o, leg);
        const tx = VersionedTransaction.deserialize(b64ToBytes(o.transaction));
        const signers = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures);
        const signer = signers.findIndex((k) => k.toBase58() === taker);
        if (signer < 0) throw new Error("Wrong wallet in quote");
        return { leg, tx, signer, requestId: o.requestId, message: bytesToB64(tx.message.serialize()) };
      } catch (error) {
        onLeg(leg.key, { ok: false, error: readableSwapError(error instanceof Error ? error.message : "Quote failed", 80) });
        return null;
      }
    }),
  );
  const ready = quoted.filter((q) => q !== null);
  if (ready.length !== legs.length) {
    for (const { leg } of ready) onLeg(leg.key, { ok: false, error: "Basket quote incomplete. Nothing submitted." });
    return;
  }
  ready.forEach(({ leg }) => onLeg(leg.key, "signing"));
  let signed: VersionedTransaction[];
  try {
    signed = await signAll(ready.map((q) => q.tx));
    if (
      signed.length !== ready.length ||
      signed.some(
        (tx, i) => bytesToB64(tx.message.serialize()) !== ready[i].message || !tx.signatures[ready[i].signer]?.some(Boolean),
      )
    ) {
      throw new Error("Wallet returned different transactions");
    }
  } catch {
    ready.forEach(({ leg }) => onLeg(leg.key, { ok: false, error: "Signing cancelled or incomplete" }));
    return;
  }
  for (const [i, { leg, requestId }] of ready.entries()) {
    onLeg(leg.key, "sending");
    let result: LegResult;
    try {
      const res = await fetch("/api/execute", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ signedTransaction: bytesToB64(signed[i].serialize()), requestId }),
      });
      result = settlement(res.ok ? await res.json() : null, leg.amount);
    } catch {
      result = settlement(null, leg.amount);
    }
    onLeg(leg.key, result);
  }
}

export async function balances(owner: string, signal?: AbortSignal): Promise<Balances> {
  const res = await fetch(`/api/balances?owner=${owner}`, { cache: "no-store", signal });
  if (!res.ok) throw new Error("Could not read wallet");
  return res.json();
}

/** The price endpoint accepts at most 50 ids. Large portfolios need several requests. */
export async function fetchPrices(ids: string, signal?: AbortSignal): Promise<Record<string, number>> {
  const list = ids.split(",");
  const prices: Record<string, number> = {};
  for (let i = 0; i < list.length; i += 50) {
    const query = new URLSearchParams({ ids: list.slice(i, i + 50).join(",") });
    const res = await fetch(`/api/prices?${query}`, { cache: "no-store", signal });
    if (!res.ok) throw new Error("Could not load prices");
    const values: Record<string, number> = await res.json();
    for (const [id, price] of Object.entries(values)) {
      if (Number.isFinite(price) && price > 0) prices[id] = price;
    }
  }
  return prices;
}
