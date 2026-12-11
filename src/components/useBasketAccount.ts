"use client";
import { useEffect, useMemo, useState } from "react";
import type { TokenMeta } from "@/data/schema";
import type { BasketView } from "@/server/live";
import { usePositions } from "@/lib/positions";
import { buildMintIndex, valueHoldings } from "@/lib/rebalance-plan";
import { balances, fetchPrices, type Balances } from "@/lib/swaps";
import { allocateBook, reservedSol } from "@/lib/trade";
import { useFolioAuth } from "./Wallet";

export type TradeTarget = Pick<BasketView, "id" | "name" | "rows" | "sol" | "month" | "kind" | "universe" | "out"> & {
  custom?: boolean;
  sellOnly?: boolean;
};

const NO_TOKENS = {};
export function useBasketAccount(view: TradeTarget, meta: Record<string, TokenMeta> = NO_TOKENS) {
  const { activeAddress: wallet } = useFolioAuth();
  const { book, update } = usePositions(wallet);
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  const [balance, setBalance] = useState<{ owner: string; tick: number; data: Balances } | null>(null);
  const bal = balance?.owner === wallet && balance.tick === tick ? balance.data : null;
  const allocated = useMemo(() => allocateBook(book, bal), [book, bal]);
  const pos = allocated[view.id];
  const byMint = buildMintIndex({ saved: pos?.meta ? [pos.meta] : [], tokens: meta, rows: view.rows });
  const ids = new Set(["solana"]);
  if (wallet) {
    for (const row of view.rows) ids.add(row.id);
    for (const mint of Object.keys(pos?.amounts ?? {})) if (byMint[mint]) ids.add(byMint[mint].id);
  }
  const priceIds = [...ids].sort().join(",");
  const [quote, setQuote] = useState<{ ids: string; tick: number; prices: Record<string, number> } | null>(null);
  const prices = quote?.ids === priceIds && quote.tick === tick ? quote.prices : null;
  useEffect(() => {
    const ac = new AbortController();
    fetchPrices(priceIds, ac.signal)
      .then((prices) => {
        if (!ac.signal.aborted) setQuote({ ids: priceIds, tick, prices });
      })
      .catch(() => {
        if (!ac.signal.aborted) setQuote({ ids: priceIds, tick, prices: {} });
      });
    return () => ac.abort();
  }, [priceIds, tick]);
  useEffect(() => {
    if (!wallet) return;
    const ac = new AbortController();
    balances(wallet, ac.signal)
      .then((data) => {
        if (!ac.signal.aborted) setBalance({ owner: wallet, tick, data });
      })
      .catch(() => {});
    return () => ac.abort();
  }, [wallet, tick]);
  const valuation = valueHoldings({ amounts: pos?.amounts, byMint, prices, solPrice: 0, bal });
  return {
    ...valuation,
    bal,
    wallet,
    book,
    pos,
    update,
    byMint,
    refresh,
    pricesLoaded: prices != null,
    reserved: reservedSol(allocated),
    solPrice: prices?.solana ?? 0,
    priced: !!bal && valuation.lines.every((l) => !l.raw || valuation.priceOf(l.mint) > 0),
  };
}
