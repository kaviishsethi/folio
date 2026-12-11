"use client";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { enrollAutoRebalance, notifyRebalanceChanged } from "@/lib/auto-rebalance-client";
import { usd } from "@/lib/format";
import type { Position } from "@/lib/positions";
import { defaultDriftPct, defaultInterval } from "@/lib/rebalance-plan";
import { applyFill, type Trade } from "@/lib/trade";
import { runLegs, type LegResult } from "@/lib/swaps";
import { syncAutoPosition, useRebalanceStatus, type AutoPosition } from "./AutoRebalanceCard";
import { useFolioAuth, type Signer } from "./Wallet";
import type { TradeTarget, useBasketAccount } from "./useBasketAccount";

type LegState = "idle" | "signing" | "sending" | LegResult;
export type Run = Trade & { owner: string; state: Record<string, LegState> };
type Account = ReturnType<typeof useBasketAccount>;

export function useTradeExecution(view: TradeTarget, account: Account) {
  const { byMint, bal, update, refresh } = account;
  const { activeAddress, signerConfigured, enableAutoSigner, getAccessToken } = useFolioAuth();
  const auto = useRebalanceStatus();
  const enrolled = auto.data?.enrollments.some((e) => e.basketId === view.id && e.enabled && e.walletAddress === activeAddress);
  const [autoArmed, setAutoArmed] = useState(false);
  const [autoInterval, setAutoInterval] = useState(() => defaultInterval(view.kind));
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const owner = useRef(activeAddress);
  useEffect(() => {
    owner.current = activeAddress;
    return () => {
      owner.current = null;
    };
  }, [activeAddress]);

  const toAuto = (p?: Position): AutoPosition | null => {
    if (!p) return null;
    const meta: NonNullable<AutoPosition["meta"]> = {};
    for (const mint of Object.keys(p.amounts)) {
      const m = p.meta?.[mint] ?? byMint[mint];
      if (m) meta[mint] = { ...m, decimals: bal?.tokens[mint]?.decimals ?? m.decimals ?? 6 };
    }
    return { amounts: p.amounts, meta, invested: p.invested, month: p.month };
  };

  async function sync(signer: Signer, position: Position | undefined, arm = false) {
    if (!signer.isPrivy || view.custom || owner.current !== signer.owner) return;
    const payload = toAuto(position);
    if (enrolled) return syncAutoPosition(getAccessToken, view.id, payload);
    if (!arm || !autoArmed || !signerConfigured || !payload) return;
    try {
      if (!(await enableAutoSigner())) return;
      const token = await getAccessToken();
      if (!token || owner.current !== signer.owner) throw new Error();
      await enrollAutoRebalance(token, {
        basketId: view.id,
        enabled: true,
        interval: autoInterval,
        driftThresholdPct: defaultDriftPct(view.kind),
        ...payload,
      });
      notifyRebalanceChanged();
      toast.success("Auto-rebalance active");
    } catch {
      toast.error("Could not start auto-rebalance. Check your settings.");
    }
  }

  async function execute(trade: Trade, signer: Signer) {
    if (lock.current) return;
    if (!signer.signAll || signer.owner !== owner.current) {
      toast.error("Reconnect the original wallet with batch signing.");
      return;
    }
    const { legs } = trade;
    const state: Run["state"] = {};
    for (const leg of legs) state[leg.key] = "idle";
    const display = () => setRun({ ...trade, owner: signer.owner, state: { ...state } });
    const landed = () =>
      trade.legs.filter((l) => {
        const st = state[l.key];
        return typeof st === "object" && st.ok;
      });
    lock.current = true;
    setBusy(true);
    display();
    let booked: Position | undefined;
    let saleValue = trade.valueBeforeSale;
    try {
      const sign = signer.signAll;
      await runLegs(
        legs,
        signer.owner,
        async (txs) => {
          if (owner.current !== signer.owner) throw new Error("Wallet changed");
          const signed = await sign(txs);
          if (owner.current !== signer.owner) throw new Error("Wallet changed");
          return signed;
        },
        (key, result) => {
          state[key] = result;
          display();
          if (typeof result !== "object" || !result.ok) return;
          const leg = legs.find((l) => l.key === key)!;
          const info = byMint[leg.outputMint];
          const token = info && info.decimals != null ? { ...info, decimals: info.decimals } : undefined;
          const count = landed().length;
          booked = update(
            view.id,
            (p) => {
              // A sale can only debit this basket’s actual share after outside transfers.
              const previous = count === 1 && trade.kind !== "buy" && p === account.book[view.id] ? account.pos : p;
              const next = applyFill(
                previous,
                { ...trade, valueBeforeSale: saleValue },
                leg,
                result,
                count === 1,
                count === trade.legs.length,
                view.month,
                token,
              );
              if (view.custom) next.customName = view.name;
              return next;
            },
            signer.owner,
          );
          if (saleValue != null) saleValue -= leg.usd + (count === 1 ? (trade.release?.usd ?? 0) : 0);
        },
      );
      const ok = landed();
      const unknown = Object.values(state).some((s) => typeof s === "object" && !s.ok && s.uncertain);
      if (unknown) toast.error("Check wallet activity for unconfirmed swaps.");
      else if (ok.length !== trade.legs.length) toast.error(`${ok.length} of ${trade.legs.length} swaps confirmed`);
      else
        toast.success(
          `${trade.kind === "buy" ? "Invested" : trade.kind === "sell" ? "Sold" : "Rebalanced"}${trade.unpriced ? "" : " " + usd(trade.total)} · ${view.name}`,
        );
      if (booked) {
        refresh();
        await sync(signer, booked, trade.kind === "buy" && ok.length === trade.legs.length);
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return { execute, run, setRun, busy, sync, toAuto, autoArmed, setAutoArmed, autoInterval, setAutoInterval, enrolled };
}
