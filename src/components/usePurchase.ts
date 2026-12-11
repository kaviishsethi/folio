"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { readBook } from "@/lib/positions";
import { errText } from "@/lib/rebalance-plan";
import { balances, fetchPrices, type Balances } from "@/lib/swaps";
import { allocateBook, fundingGap, planBuy, reservedSol, type Trade } from "@/lib/trade";
import { useEnsureWallet, useFolioAuth, type Signer } from "./Wallet";
import type { TradeTarget } from "./useBasketAccount";

type Plan = ReturnType<typeof planBuy>;
export type PendingFund = {
  signer: Signer;
  plan: Plan;
  needSol: bigint;
  needUsdc: bigint;
  status: "pick" | "signing" | "waiting";
  busyWallet?: string;
  error?: string;
};

function shortfall(plan: Plan, owner: string, b: Balances) {
  return fundingGap(plan, b, reservedSol(allocateBook(readBook(owner), b)));
}

/** One prepared plan survives the deposit wait. Never sign on a timer alone. */
export function usePurchase(view: TradeTarget, execute: (trade: Trade, signer: Signer) => Promise<void>) {
  const ensure = useEnsureWallet();
  const { activeAddress, installedWallets, depositFromWallet } = useFolioAuth();
  const [pending, setPending] = useState<PendingFund | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const lock = useRef(false);
  const current = useRef<string | null>(activeAddress);
  useEffect(() => {
    current.current = activeAddress;
    return () => {
      current.current = null;
    };
  }, [activeAddress]);

  async function buy(total: number, pay: "SOL" | "USDC") {
    if (lock.current || pending) return;
    lock.current = true;
    setChecking(true);
    setError(null);
    try {
      const signer = await ensure();
      if (!signer) return;
      if (!signer.signAll) throw new Error("Connect a wallet with batch signing.");
      const [b, prices] = await Promise.all([balances(signer.owner), pay === "SOL" ? fetchPrices("solana") : null]);
      if (current.current !== signer.owner) throw new Error("Wallet changed. Review your order again.");
      const plan = planBuy(view.rows, view.sol, total, pay, prices?.solana ?? 0);
      const gap = shortfall(plan, signer.owner, b);
      if (!gap) return await execute(plan, signer);
      if (!signer.isPrivy) throw new Error(`Not enough available ${gap.needSol > 0 ? "SOL for this order and fees" : "USDC"}.`);
      setPending({ signer, plan, ...gap, status: installedWallets.length ? "pick" : "waiting" });
    } catch (e) {
      setError(errText(e));
    } finally {
      lock.current = false;
      setChecking(false);
    }
  }

  async function deposit(name: string) {
    if (lock.current || pending?.status !== "pick" || pending.signer.owner !== activeAddress) return;
    lock.current = true;
    setPending({ ...pending, status: "signing", busyWallet: name });
    try {
      await depositFromWallet(name, { solLamports: pending.needSol, usdcRaw: pending.needUsdc });
      setPending({ ...pending, status: "waiting", busyWallet: name, error: undefined });
    } catch (e) {
      setPending({ ...pending, status: "pick", error: errText(e) });
    } finally {
      lock.current = false;
    }
  }

  const submit = useEffectEvent(execute);
  if (pending && pending.signer.owner !== activeAddress) {
    setPending(null);
    setError("Wallet changed. Review your order again.");
  }
  useEffect(() => {
    if (pending?.status !== "waiting") return;
    const ac = new AbortController();
    const { signer, plan } = pending;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const fresh = await balances(signer.owner, ac.signal).catch(() => null);
      if (ac.signal.aborted) return;
      if (!fresh || shortfall(plan, signer.owner, fresh)) {
        timer = setTimeout(poll, 2500);
        return;
      }
      setPending(null);
      void submit(plan, signer).catch((e) => setError(errText(e)));
    };
    timer = setTimeout(poll, 500);
    const deadline = setTimeout(() => {
      ac.abort();
      setPending(null);
      setError("Deposit wait ended. Check your balance before placing another order.");
    }, 5 * 60_000);
    return () => {
      ac.abort();
      clearTimeout(timer);
      clearTimeout(deadline);
    };
  }, [pending, activeAddress]);

  return { buy, checking, pending, setPending, deposit, error, setError };
}
