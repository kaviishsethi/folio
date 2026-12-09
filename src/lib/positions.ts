"use client";
// What each wallet bought through receipts, per basket. Tokens live in the
// user's wallet; this only remembers which amounts belong to which basket.
import { useCallback, useSyncExternalStore } from "react";

export type Position = {
  month: string; // rebalance month the holdings follow
  amounts: Record<string, string>; // mint → raw amount
  invested: number; // USD put in, net of sells
};
type Book = Record<string, Position>; // basket id → position

const key = (wallet: string) => `receipts:v1:${wallet}`;
const LAST = "receipts:v1:last-wallet";
const EMPTY: Book = {};

// localStorage as an external store: stable snapshots, change notifications.
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}
function get(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
const parsed = new Map<string, { raw: string | null; book: Book }>();
function readBook(wallet: string | null): Book {
  if (!wallet) return EMPTY;
  const raw = get(key(wallet));
  const hit = parsed.get(wallet);
  if (hit && hit.raw === raw) return hit.book;
  let book = EMPTY;
  try {
    book = raw ? (JSON.parse(raw) as Book) : EMPTY;
  } catch {
    // corrupt entry: treat as empty
  }
  parsed.set(wallet, { raw, book });
  return book;
}

/** The wallet seen last on this device, so holdings show before it reconnects. */
export const useLastWallet = () => useSyncExternalStore(subscribe, () => get(LAST), () => null);

export function usePositions(wallet: string | null) {
  const book = useSyncExternalStore(subscribe, () => readBook(wallet), () => EMPTY);
  const update = useCallback(
    (basket: string, fn: (p: Position | undefined) => Position | undefined) => {
      if (!wallet) return;
      const next = { ...readBook(wallet) };
      const p = fn(next[basket]);
      if (p && Object.values(p.amounts).some((a) => BigInt(a) > 0n)) next[basket] = p;
      else delete next[basket];
      try {
        localStorage.setItem(key(wallet), JSON.stringify(next));
        localStorage.setItem(LAST, wallet);
      } catch {
        // storage blocked: nothing persists, the swaps still landed in the wallet
      }
      emit();
    },
    [wallet],
  );
  return { book, update };
}

export const addRaw = (a: string | undefined, b: string | bigint) => (BigInt(a ?? "0") + BigInt(b)).toString();
export const subRaw = (a: string | undefined, b: string | bigint) => {
  const r = BigInt(a ?? "0") - BigInt(b);
  return (r > 0n ? r : 0n).toString();
};
