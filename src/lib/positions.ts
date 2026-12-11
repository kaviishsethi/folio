"use client";
// What each wallet bought through folio, per basket. Tokens live in the
// user's wallet; this only remembers which amounts belong to which basket.
import { useCallback, useSyncExternalStore } from "react";
import { toast } from "sonner";
export { addRaw, subRaw } from "./rebalance-plan";

export type SavedTokenMeta = {
  id: string;
  symbol: string;
  name?: string;
  decimals: number;
  image?: string | null;
};

export type Position = {
  customName?: string;
  month: string; // rebalance month the holdings follow
  amounts: Record<string, string>; // mint → raw amount
  invested: number; // USD put in, net of sells
  meta?: Record<string, SavedTokenMeta>; // mint → snapshot of token metadata so rotated-out strategy tokens stay priceable
};
export type Book = Record<string, Position>; // basket id → position

const key = (wallet: string) => `folio:v1:${wallet}`;
const legacyKey = (wallet: string) => `receipts:v1:${wallet}`;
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
const parsed = new Map<string, { raw: string | null; book: Book; corrupt?: boolean }>();

function validPosition(p: Position): boolean {
  return (
    !!p &&
    typeof p.month === "string" &&
    (p.customName === undefined || typeof p.customName === "string") &&
    Number.isFinite(p.invested) &&
    !!p.amounts &&
    typeof p.amounts === "object" &&
    !Array.isArray(p.amounts) &&
    Object.values(p.amounts).every((v) => typeof v === "string" && /^\d{1,20}$/.test(v)) &&
    (!p.meta ||
      (typeof p.meta === "object" &&
        Object.values(p.meta).every(
          (m) =>
            m &&
            typeof m.id === "string" &&
            typeof m.symbol === "string" &&
            (m.name == null || typeof m.name === "string") &&
            (m.image == null || typeof m.image === "string") &&
            Number.isInteger(m.decimals),
        )))
  );
}

export function readBook(wallet: string | null): Book {
  if (!wallet) return EMPTY;
  const raw = get(key(wallet)) ?? get(legacyKey(wallet));
  const hit = parsed.get(wallet);
  if (hit && hit.raw === raw) return hit.book;
  let book = EMPTY;
  let corrupt = false;
  try {
    const data = raw === null ? EMPTY : JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid position book");
    const entries = Object.entries(data as Book);
    const valid = entries.filter(([, p]) => validPosition(p));
    corrupt = entries.length !== valid.length;
    book = Object.fromEntries(valid);
  } catch {
    corrupt = true;
  }
  parsed.set(wallet, { raw, book, corrupt });
  return book;
}

export function usePositions(wallet: string | null) {
  const book = useSyncExternalStore(
    subscribe,
    () => readBook(wallet),
    () => EMPTY,
  );
  const update = useCallback(
    (basket: string, fn: (p: Position | undefined) => Position | undefined, overrideWallet?: string) => {
      const target = overrideWallet ?? wallet;
      if (!target) return;
      const next = { ...readBook(target) };
      const p = fn(next[basket]);
      if (p && Object.values(p.amounts).some((a) => BigInt(a) > 0n)) next[basket] = p;
      else delete next[basket];
      try {
        if (parsed.get(target)?.corrupt) throw new Error("Keep the original book for recovery");
        localStorage.setItem(key(target), JSON.stringify(next));
      } catch {
        const cached = parsed.get(target)!;
        parsed.set(target, { ...cached, book: next });
        toast.error("Position changes are only saved in this tab. Check your wallet before closing it.", {
          id: "position-storage",
          duration: Infinity,
          closeButton: true,
        });
      }
      emit();
      return p;
    },
    [wallet],
  );
  return { book, update, corrupt: !!wallet && !!parsed.get(wallet)?.corrupt };
}
