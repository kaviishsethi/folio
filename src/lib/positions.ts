"use client";
// What each wallet bought through folio, per basket. Tokens live in the
// user's wallet; this only remembers which amounts belong to which basket.
import { useCallback, useSyncExternalStore } from "react";
export { addRaw, subRaw } from "./rebalance-plan";

export type SavedTokenMeta = {
  id: string;
  symbol: string;
  name?: string;
  decimals: number;
  image?: string | null;
};

export type Position = {
  month: string; // rebalance month the holdings follow
  amounts: Record<string, string>; // mint → raw amount
  invested: number; // USD put in, net of sells
  meta?: Record<string, SavedTokenMeta>; // mint → snapshot of token metadata so rotated-out strategy tokens stay priceable
};
type Book = Record<string, Position>; // basket id → position

const key = (wallet: string) => `folio:v1:${wallet}`;
const legacyKey = (wallet: string) => `receipts:v1:${wallet}`;
const LAST = "folio:v1:last-wallet";
const LEGACY_LAST = "receipts:v1:last-wallet";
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
  const raw = get(key(wallet)) ?? get(legacyKey(wallet));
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
export const useLastWallet = () => useSyncExternalStore(subscribe, () => get(LAST) ?? get(LEGACY_LAST), () => null);

export function usePositions(wallet: string | null) {
  const book = useSyncExternalStore(subscribe, () => readBook(wallet), () => EMPTY);
  const update = useCallback(
    (basket: string, fn: (p: Position | undefined) => Position | undefined, overrideWallet?: string) => {
      const target = overrideWallet ?? wallet;
      if (!target) return;
      const next = { ...readBook(target) };
      const p = fn(next[basket]);
      if (p && Object.values(p.amounts).some((a) => BigInt(a) > 0n)) next[basket] = p;
      else delete next[basket];
      try {
        localStorage.setItem(key(target), JSON.stringify(next));
        localStorage.setItem(LAST, target);
      } catch {
        // storage blocked: nothing persists, the swaps still landed in the wallet
      }
      emit();
    },
    [wallet],
  );
  return { book, update };
}
