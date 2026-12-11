"use client";
import Link from "next/link";
import { ArrowUpRight, Check, Copy, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { RULES } from "@/engine/rules";
import type { BasketView } from "@/server/live";
import type { TokenMeta } from "@/data/schema";
import { BasketChart } from "./BasketChart";
import { Cover } from "./Cover";
import { DotCanvas } from "./DotCanvas";
import { TokenAvatar } from "./TokenAvatar";
import { useEnsureWallet, useFolioAuth, type InstalledWallet, type Signer } from "./Wallet";
import { AutoRebalanceCard, syncAutoPosition, useRebalanceStatus, type AutoPosition } from "./AutoRebalanceCard";
import { enrollAutoRebalance, notifyRebalanceChanged } from "@/lib/auto-rebalance-client";
import { picksScene } from "@/lib/dots";
import { pct, usd, monthName, monthYear, shortDate } from "@/lib/format";
import { addRaw, subRaw, useLastWallet, usePositions, type Position } from "@/lib/positions";
import {
  LAMPORTS,
  NEW_ACCOUNT_LAMPORTS,
  SOL_MINT,
  SOL_RESERVE_LAMPORTS,
  TX_LAMPORTS,
  USDC_MINT,
  buildMintIndex,
  defaultDriftPct,
  defaultInterval,
  errText,
  planRebalance,
  retWindow,
  valueHoldings,
  type HeldLine,
} from "@/lib/rebalance-plan";
import type { RebalanceInterval } from "@/lib/rebalance-types";
import { balances, order, runLegs, type Balances, type Leg, type LegResult } from "@/lib/swaps";
import s from "./BasketDetail.module.css";

type Meta = Record<string, TokenMeta>;
type MethodMeta = { cost: number; universe: number; equityUniverse?: number; equitySecUniverse?: number; snapshot: string };
type Props = { view: BasketView; solPrice: number; meta: Meta; method: MethodMeta };
type LegState = "idle" | "signing" | "sending" | LegResult;
type Run = {
  kind: "buy" | "update" | "sell";
  legs: (Leg & { label: string; usd: number })[];
  state: Record<string, LegState>;
  total: number;
  /** Non-swapped SOL kept in wallet on a SOL-funded buy when view.sol > 0. */
  keepSol?: { raw: bigint; usd: number };
  /** Non-swapped holding already in the payout currency released on sell. */
  release?: { mint: string; raw: bigint; usd: number };
};

type PendingFund = {
  signer: Signer;
  pay: "SOL" | "USDC";
  amount: number;
  needSol: bigint;
  needUsdc: bigint;
  targetSol: bigint;
  targetUsdc: bigint;
  busyWallet: string | null;
  status: "pick" | "signing" | "confirming" | "waiting";
  manual: boolean;
  error: string | null;
};

const AMOUNTS = [50, 100, 500];

export function BasketScreen({ view, solPrice, meta, method }: Props) {
  const { activeAddress, walletKind, signerConfigured, installedWallets, enableAutoSigner, depositFromWallet, getAccessToken } = useFolioAuth();
  const results = useRef<Record<string, LegResult>>({});
  const ensure = useEnsureWallet();
  const stored = useLastWallet();
  const wallet = activeAddress ?? stored;
  const { book, update } = usePositions(wallet);
  const pos = book[view.id];

  const [pay, setPay] = useState<"SOL" | "USDC">("SOL");
  const [amount, setAmount] = useState(100);
  const [draft, setDraft] = useState("100");
  const [mode, setMode] = useState<"invest" | "sell">("invest");
  const [run, setRun] = useState<Run | null>(null);
  const [pendingFund, setPendingFund] = useState<PendingFund | null>(null);
  const [autoArmed, setAutoArmed] = useState(true);
  const [autoInterval, setAutoInterval] = useState<RebalanceInterval>(() => defaultInterval(view.kind));
  const [error, setError] = useState<string | null>(null);
  const [balState, setBalState] = useState<{ owner: string; data: Balances } | null>(null);
  const bal = balState && wallet && balState.owner === wallet ? balState.data : null;
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [later, setLater] = useState(false);

  const posMeta = pos?.meta;
  const byMint = useMemo(
    () => buildMintIndex({ saved: posMeta ? [posMeta] : [], tokens: meta, rows: view.rows }),
    [meta, view.rows, posMeta],
  );
  const rowPrices = useMemo(() => Object.fromEntries(view.rows.map((r) => [r.mint, r.price])), [view.rows]);

  // Wallet balances and prices for what this basket holds; refetched after every action.
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  const priceIds = useMemo(() => {
    const ids = new Set(["solana", ...view.rows.map((r) => r.id)]);
    for (const mint of Object.keys(pos?.amounts ?? {})) if (byMint[mint]) ids.add(byMint[mint].id);
    return [...ids].sort().join(",");
  }, [view.rows, pos?.amounts, byMint]);
  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/prices?ids=${priceIds}`, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((p) => setPrices(p))
      .catch(() => {});
    return () => ac.abort();
  }, [priceIds, tick]);
  useEffect(() => {
    if (!wallet) return;
    const ac = new AbortController();
    balances(wallet, ac.signal).then((data) => setBalState({ owner: wallet, data })).catch(() => {});
    return () => ac.abort();
  }, [wallet, tick]);

  // ---- Valuation of what this basket holds in the wallet ----
  const { lines, value, owned, priceOf, decimalsOf } = useMemo(
    () => valueHoldings({ amounts: pos?.amounts, byMint, prices, solPrice, bal, fallbackPrices: rowPrices }),
    [pos?.amounts, byMint, prices, solPrice, bal, rowPrices],
  );
  const heldUsd = (mint: string) => lines.find((l) => l.mint === mint)?.value ?? 0;

  // ---- Update plan: unified drift detection & greedy direct swap legs ----
  const updatePlan = useMemo(() => {
    if (!pos) return null;
    const outByMint: Record<string, string> = {};
    for (const o of view.out) {
      const m = meta[o.id]?.mint;
      if (m) outByMint[m] = o.receipt;
    }
    const plan = planRebalance({
      kind: view.kind,
      basketMonth: view.month,
      positionMonth: pos.month,
      rows: view.rows,
      solWeight: view.sol,
      lines,
      value,
      byMint,
      priceOf,
      decimalsOf,
      outByMint,
      gateFundamentalMonth: true,
    });
    if (!plan.needsRebalance || plan.changes.length === 0) return null;
    return {
      changes: plan.changes,
      swapUsd: plan.swapUsd,
      legs: plan.legs.map((l) => ({ ...l, amount: l.amount.toString() })),
    };
  }, [pos, view, meta, lines, value, byMint, priceOf, decimalsOf]);

  // ---- Auto-rebalance: the holdings the server rebalancer works from ----
  const auto = useRebalanceStatus();
  const autoEnrolled = !!auto.data?.enrollments.some((e) => e.basketId === view.id && e.enabled);
  const toAuto = (p: Position | undefined): AutoPosition | null => {
    if (!p) return null;
    const meta: NonNullable<AutoPosition["meta"]> = {};
    for (const mint of Object.keys(p.amounts)) {
      const m = p.meta?.[mint] ?? byMint[mint];
      if (m) meta[mint] = { id: m.id, symbol: m.symbol, name: m.name, decimals: bal?.tokens[mint]?.decimals ?? m.decimals ?? 6, image: m.image ?? null };
    }
    return { amounts: p.amounts, meta, invested: p.invested, month: p.month };
  };

  // ---- Actions ----
  const onLeg = (key: string, r: LegState) => setRun((cur) => (cur ? { ...cur, state: { ...cur.state, [key]: r } } : cur));

  /** Run all legs of `r`, or only the leg `only` (a retry). */
  const execute = async (r: Run, signer: Signer, only?: string) => {
    const { owner, signAll, isPrivy } = signer;
    if (!signAll) {
      setError("Wallet doesn't support batch signing. Use Phantom, Solflare, or Backpack.");
      toast.error("Wallet can't batch-sign");
      return;
    }
    const legs = only ? r.legs.filter((l) => l.key === only) : r.legs;
    if (only) onLeg(only, "idle");
    else {
      results.current = {};
      setRun(r);
    }
    const landed: Record<string, LegResult> = {};
    let booked: Position | undefined;
    await runLegs(legs, owner, signAll, (key, st) => {
      if (typeof st === "object") landed[key] = results.current[key] = st;
      onLeg(key, st);
    });
    // Book what actually landed under signer.owner (never a stale closed-over wallet).
    const anyLanded = Object.values(landed).some((res) => res.ok);
    const shouldBook = anyLanded || (!only && !!r.release);
    let autoStarted = false;
    if (shouldBook) {
      update(
        view.id,
        (p) => {
          const next: Position = p
            ? { ...p, amounts: { ...p.amounts }, meta: { ...(p.meta ?? {}) } }
            : { month: view.month, amounts: {}, invested: 0, meta: {} };
          for (const leg of legs) {
            const res = landed[leg.key];
            if (!res?.ok) continue;
            if (r.kind !== "buy") next.amounts[leg.inputMint] = subRaw(next.amounts[leg.inputMint], res.inAmount);
            if (r.kind !== "sell") {
              next.amounts[leg.outputMint] = addRaw(next.amounts[leg.outputMint], res.outAmount);
              const info = byMint[leg.outputMint];
              if (info && next.meta) {
                next.meta[leg.outputMint] = {
                  id: info.id,
                  symbol: info.symbol,
                  name: info.name,
                  decimals: bal?.tokens[leg.outputMint]?.decimals ?? info.decimals ?? 6,
                  image: info.image,
                };
              }
            }
            if (r.kind === "buy") next.invested += leg.usd;
          }
          if (!only && r.kind === "buy" && anyLanded && r.keepSol && r.keepSol.raw > 0n) {
            next.amounts[SOL_MINT] = addRaw(next.amounts[SOL_MINT], r.keepSol.raw);
            next.invested += r.keepSol.usd;
          }
          const allOk = r.legs.every((l) => results.current[l.key]?.ok);
          if (r.kind === "update" && allOk) next.month = view.month;
          if (r.kind === "buy" && !p) next.month = view.month;
          if (r.kind === "sell") {
            let soldUsd = legs.filter((l) => landed[l.key]?.ok).reduce((a, l) => a + l.usd, 0);
            if (!only && r.release && r.release.raw > 0n && (r.legs.length === 0 || anyLanded)) {
              next.amounts[r.release.mint] = subRaw(next.amounts[r.release.mint], r.release.raw);
              soldUsd += r.release.usd;
            }
            next.invested = Math.max(0, next.invested * (1 - (value > 0 ? Math.min(1, soldUsd / value) : 0)));
          }
          booked = next;
          return next;
        },
        owner,
      );
      refresh();
      // Keep the server rebalancer synced, or start auto-rebalance right after a buy when armed.
      if (isPrivy) {
        const autoPos = toAuto(booked);
        if (autoEnrolled) {
          void syncAutoPosition(getAccessToken, view.id, autoPos);
        } else if (r.kind === "buy" && anyLanded && autoArmed && signerConfigured && autoPos) {
          try {
            if (await enableAutoSigner()) {
              const token = await getAccessToken();
              if (token) {
                await enrollAutoRebalance(token, {
                  basketId: view.id,
                  enabled: true,
                  interval: autoInterval,
                  driftThresholdPct: defaultDriftPct(view.kind),
                  ...autoPos,
                });
                notifyRebalanceChanged();
                autoStarted = true;
              }
            }
          } catch {
            // Non-blocking: user still owns their basket and can toggle Auto-rebalance anytime.
          }
        }
      }
    }

    const okUsd = r.legs.reduce((a, l) => a + (results.current[l.key]?.ok ? l.usd : 0), 0);
    const failed = r.legs.filter((l) => results.current[l.key] && !results.current[l.key].ok).length;
    const verb = r.kind === "buy" ? "Invested" : r.kind === "sell" ? "Sold" : "Rebalanced";
    if (r.legs.length === 0) return;
    if (failed === 0) {
      const desc = `${r.legs.length} swap${r.legs.length === 1 ? "" : "s"} landed${autoStarted ? " · Auto-rebalance active" : ""}`;
      toast.success(`${verb} ${usd(okUsd)} · ${view.name}`, { description: desc });
    } else if (okUsd > 0) {
      toast.error(`${failed} of ${r.legs.length} swaps failed`, {
        description: `${usd(okUsd)} landed.${autoStarted ? " Auto-rebalance active." : " Retry below."}`,
      });
    } else {
      toast.error("Swaps failed", { description: "Retry or try again later." });
    }
  };

  const executeRef = useRef(execute);
  useEffect(() => {
    executeRef.current = execute;
  });

  const effectiveSolPrice = prices.solana ?? solPrice;

  const startBuy = useCallback(
    async (signer: Signer, buyAmount: number, buyPay: "SOL" | "USDC") => {
      const inputMint = buyPay === "SOL" ? SOL_MINT : USDC_MINT;
      const unit = buyPay === "SOL" ? LAMPORTS / effectiveSolPrice : 1e6;
      const needed = Math.round(buyAmount * unit);
      const includeSolLeg = buyPay === "USDC" && view.sol > 0.005;
      const legs: Run["legs"] = view.rows
        .map((r) => ({
          key: r.mint,
          inputMint,
          outputMint: r.mint,
          amount: String(Math.floor(needed * r.weight)),
          label: r.symbol,
          usd: buyAmount * r.weight,
        }))
        .filter((l) => BigInt(l.amount) > 0n);
      if (includeSolLeg) {
        const solRaw = Math.floor(needed * view.sol);
        if (solRaw > 0) {
          legs.push({ key: SOL_MINT, inputMint, outputMint: SOL_MINT, amount: String(solRaw), label: "SOL", usd: buyAmount * view.sol });
        }
      }
      if (legs.length === 0) {
        setError("Amount is too small to split across this basket.");
        return;
      }
      const keepSol = buyPay === "SOL" && view.sol > 0.005 ? { raw: BigInt(Math.floor(needed * view.sol)), usd: buyAmount * view.sol } : undefined;
      await executeRef.current({ kind: "buy", legs, state: Object.fromEntries(legs.map((l) => [l.key, "idle"])), total: buyAmount, keepSol }, signer);
    },
    [effectiveSolPrice, view],
  );

  const hasEnough = (b: Balances, targetSol: bigint, targetUsdc: bigint) =>
    BigInt(b.sol) >= targetSol && BigInt(b.tokens[USDC_MINT]?.amount ?? "0") >= targetUsdc;

  const triggerWalletDeposit = async (fund: PendingFund, walletName: string) => {
    setPendingFund({ ...fund, busyWallet: walletName, status: "signing", manual: false, error: null });
    try {
      await depositFromWallet(walletName, { solLamports: fund.needSol, usdcRaw: fund.needUsdc });
      setPendingFund((cur) => (cur ? { ...cur, status: "confirming" } : null));
      // Wait briefly for the balance RPC to reflect the confirmed deposit before quoting Jupiter.
      for (let i = 0; i < 8; i++) {
        const fresh = await balances(fund.signer.owner).catch(() => null);
        if (fresh) {
          setBalState({ owner: fund.signer.owner, data: fresh });
          if (hasEnough(fresh, fund.targetSol, fund.targetUsdc)) break;
        }
        await new Promise((r) => setTimeout(r, 900));
      }
      setPendingFund(null);
      await startBuy(fund.signer, fund.amount, fund.pay);
    } catch (e) {
      setPendingFund((cur) => (cur ? { ...cur, busyWallet: null, status: "pick", error: errText(e) } : null));
    }
  };

  // Auto-continue once a manual deposit lands in the account.
  const waitingFund = pendingFund && (pendingFund.manual || pendingFund.status === "waiting") ? pendingFund : null;
  useEffect(() => {
    if (!waitingFund) return;
    let cancelled = false;
    const poll = async () => {
      const fresh = await balances(waitingFund.signer.owner).catch(() => null);
      if (cancelled || !fresh) return;
      setBalState({ owner: waitingFund.signer.owner, data: fresh });
      if (hasEnough(fresh, waitingFund.targetSol, waitingFund.targetUsdc)) {
        cancelled = true;
        setPendingFund(null);
        void startBuy(waitingFund.signer, waitingFund.amount, waitingFund.pay);
      }
    };
    const id = setInterval(() => void poll(), 2500);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [waitingFund, startBuy]);

  const parsedDraft = parseFloat(draft);
  const amountValid = Number.isFinite(parsedDraft) && parsedDraft >= 1;

  const buy = async () => {
    setError(null);
    if (!amountValid) {
      setError("Enter at least $1.00.");
      return;
    }
    if (pay === "SOL" && !(effectiveSolPrice > 0)) {
      setError("SOL price unavailable. Use USDC or try again.");
      return;
    }
    const signer = await ensure();
    if (!signer) return;
    const b = await balances(signer.owner).catch(() => null);
    if (b) setBalState({ owner: signer.owner, data: b });
    const unit = pay === "SOL" ? LAMPORTS / effectiveSolPrice : 1e6; // raw units per $1
    const needed = BigInt(Math.round(amount * unit));
    const includeSolLeg = pay === "USDC" && view.sol > 0.005;
    const totalLegs = view.rows.length + (includeSolLeg ? 1 : 0);
    if (b) {
      const missingAtas = view.rows.filter((r) => !b.tokens[r.mint]).length;
      const minSolLamports = BigInt(Math.max(SOL_RESERVE_LAMPORTS, missingAtas * NEW_ACCOUNT_LAMPORTS + totalLegs * TX_LAMPORTS + 1_000_000));
      const haveSol = BigInt(b.sol);
      const haveUsdc = BigInt(b.tokens[USDC_MINT]?.amount ?? "0");
      const targetSol = pay === "SOL" ? needed + minSolLamports : minSolLamports;
      const targetUsdc = pay === "USDC" ? needed : 0n;
      const shortSol = haveSol < targetSol ? targetSol - haveSol : 0n;
      const shortUsdc = haveUsdc < targetUsdc ? targetUsdc - haveUsdc : 0n;

      if (shortSol > 0n || shortUsdc > 0n) {
        if (signer.isPrivy) {
          // Small buffer so a tiny price move during confirmation never leaves the buy short.
          const solCushion = shortSol > 0n ? (shortSol / 50n > 2_000_000n ? shortSol / 50n : 2_000_000n) : 0n;
          const needSol = shortSol + solCushion;
          const needUsdc = shortUsdc;
          const fund: PendingFund = {
            signer,
            pay,
            amount,
            needSol,
            needUsdc,
            targetSol,
            targetUsdc,
            busyWallet: null,
            status: installedWallets.length === 0 ? "waiting" : "pick",
            manual: installedWallets.length === 0,
            error: null,
          };
          setPendingFund(fund);
          if (installedWallets.length === 1) {
            void triggerWalletDeposit(fund, installedWallets[0].name);
          }
          return;
        }
        if (haveSol < minSolLamports) {
          setError(`Need at least ${(Number(minSolLamports) / LAMPORTS).toFixed(3)} SOL for network fees.`);
          return;
        }
        const have = pay === "SOL" ? Number(haveSol - minSolLamports) : Number(haveUsdc);
        setError(`Only ${usd(Math.max(0, have / unit))} ${pay} available. Lower the amount or add ${pay}.`);
        return;
      }
    }
    await startBuy(signer, amount, pay);
  };

  const applyUpdate = async () => {
    const signer = await ensure();
    if (!signer || !updatePlan) return;
    if (updatePlan.legs.length === 0) {
      let booked: Position | undefined;
      update(
        view.id,
        (p) => {
          booked = p ? { ...p, month: view.month } : p;
          return booked;
        },
        signer.owner,
      );
      if (signer.isPrivy && autoEnrolled) {
        void syncAutoPosition(getAccessToken, view.id, toAuto(booked));
      }
      return;
    }
    if (bal) {
      const newAtas = new Set(updatePlan.legs.map((l) => l.outputMint).filter((m) => m !== SOL_MINT && !bal.tokens[m])).size;
      const needLamports = BigInt(newAtas * NEW_ACCOUNT_LAMPORTS + updatePlan.legs.length * TX_LAMPORTS + 1_000_000);
      const solSpent = updatePlan.legs.filter((l) => l.inputMint === SOL_MINT).reduce((a, l) => a + BigInt(l.amount), 0n);
      if (BigInt(bal.sol) - solSpent < needLamports) {
        toast.error("Not enough SOL for rebalance fees", {
          description: `Need at least ${(Number(needLamports + solSpent) / LAMPORTS).toFixed(3)} SOL.`,
        });
        return;
      }
    }
    await execute({ kind: "update", legs: updatePlan.legs, state: Object.fromEntries(updatePlan.legs.map((l) => [l.key, "idle"])), total: updatePlan.swapUsd }, signer);
  };

  const sell = async (fraction: number, to: "SOL" | "USDC") => {
    const signer = await ensure();
    if (!signer) return;
    const out = to === "SOL" ? SOL_MINT : USDC_MINT;
    const solSpendable = bal ? BigInt(Math.max(0, bal.sol - SOL_RESERVE_LAMPORTS)) : null;
    const partOf = (raw: bigint) => (fraction >= 1 ? raw : (raw * BigInt(Math.round(fraction * 1000))) / 1000n);
    const sameLine = lines.find((l) => l.mint === out && l.raw > 0n);
    const release = sameLine ? { mint: out, raw: partOf(sameLine.raw), usd: sameLine.value * fraction } : undefined;
    const legs: Run["legs"] = lines
      .filter((l) => l.mint !== out && l.raw > 0n)
      .map((l) => {
        let raw = partOf(l.raw);
        if (l.mint === SOL_MINT && solSpendable != null && raw > solSpendable) raw = solSpendable;
        return { key: l.mint, inputMint: l.mint, outputMint: out, amount: raw.toString(), label: l.symbol, usd: l.value * fraction };
      })
      .filter((l) => l.amount !== "0");
    if (legs.length === 0 && !release) {
      toast.error("Nothing to sell in wallet");
      return;
    }
    if (legs.length === 0 && release) {
      // Holding is already in the payout token: release it from the basket book without swapping.
      let booked: Position | undefined;
      update(
        view.id,
        (p) => {
          if (!p) return p;
          const amounts = { ...p.amounts, [release.mint]: subRaw(p.amounts[release.mint], release.raw) };
          const invested = Math.max(0, p.invested * (1 - (value > 0 ? Math.min(1, release.usd / value) : 0)));
          booked = { ...p, amounts, invested };
          return booked;
        },
        signer.owner,
      );
      if (signer.isPrivy && autoEnrolled) {
        void syncAutoPosition(getAccessToken, view.id, toAuto(booked));
      }
      toast.success(`Released ${usd(release.usd)} · ${view.name}`);
      return;
    }
    if (bal && legs.length > 0) {
      const needLamports = BigInt(legs.length * TX_LAMPORTS + (to === "USDC" && !bal.tokens[USDC_MINT] ? NEW_ACCOUNT_LAMPORTS : 0) + 1_000_000);
      if (BigInt(bal.sol) < needLamports) {
        toast.error("Not enough SOL for network fees", {
          description: `Need at least ${(Number(needLamports) / LAMPORTS).toFixed(3)} SOL to sell.`,
        });
        return;
      }
    }
    await execute({ kind: "sell", legs, state: Object.fromEntries(legs.map((l) => [l.key, "idle"])), total: value * fraction, release }, signer);
  };

  const retry = async (key: string) => {
    const signer = await ensure();
    if (run && signer) await execute(run, signer, key);
  };

  // ---- Amount, balance and fees shown before Invest ----
  const setAmt = (n: number) => {
    const v = Math.max(1, Math.floor(n * 100) / 100);
    setAmount(v);
    setDraft(String(v));
    setError(null);
  };
  const newAccounts = view.rows.filter((r) => !bal || !bal.tokens[r.mint]).length;
  const requiredSolLamports = Math.max(SOL_RESERVE_LAMPORTS, newAccounts * NEW_ACCOUNT_LAMPORTS + view.rows.length * TX_LAMPORTS + 1_000_000);
  const availUsd = bal
    ? pay === "SOL"
      ? effectiveSolPrice > 0
        ? (Math.max(0, bal.sol - requiredSolLamports) / LAMPORTS) * effectiveSolPrice
        : 0
      : Number(bal.tokens[USDC_MINT]?.amount ?? 0) / 1e6
    : null;
  const availNative = bal ? (pay === "SOL" ? `${(bal.sol / LAMPORTS).toFixed(3)} SOL` : `${(Number(bal.tokens[USDC_MINT]?.amount ?? 0) / 1e6).toFixed(2)} USDC`) : null;
  const networkFee = ((view.rows.length * TX_LAMPORTS + newAccounts * NEW_ACCOUNT_LAMPORTS) / LAMPORTS) * effectiveSolPrice;
  const firstBuy = Object.keys(book).length === 0;

  const fundamental = view.kind === "fundamental";
  const isEquity = view.universe === "equity" || Boolean(view.hasEquities);
  const category = fundamental ? "Fundamentals" : view.group === "sector" ? "Sector" : "Live signal";
  const tokenCount = `${view.rows.length} token${view.rows.length === 1 ? "" : "s"}`;
  const cadence = fundamental ? "rebalanced on the 1st" : "re-picked every 15 minutes";
  const nextPick = fundamental ? nextMonthStart(view.month) : null;
  const showUpdate = owned && !!updatePlan && !later && updatePlan.changes.length > 0 && !run;
  const stats = fundamental ? fundamentalStats(view, RULES.topN) : strategyStats(view);

  // Phones: Invest stays pinned to the bottom until the invest card itself is on screen.
  const tradeRef = useRef<HTMLElement>(null);
  const [tradeVisible, setTradeVisible] = useState(false);
  useEffect(() => {
    const el = tradeRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setTradeVisible(e.isIntersecting), { rootMargin: "0px 0px -80px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const goToTrade = () => {
    tradeRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    document.getElementById("amt")?.focus({ preventScroll: true });
  };

  return (
    <div className={`wrap ${s.page}`}>
      <section className={s.top}>
        <div className={s.lead}>
          <header className={s.head}>
            <Cover id={view.id} kind={view.kind} width={144} className={s.cover} eager />
            <div className={s.headText}>
              <div className={`lbl ${s.crumb}`}>
                <Link href="/explore">Explore</Link> / {category} · {tokenCount} · {cadence}
              </div>
              <div className={`lbl ${s.crumbShort}`}>
                {tokenCount} · {cadence}
              </div>
              <h1 className={s.title}>{view.name}</h1>
            </div>
          </header>
          <p className={s.desc}>
            {view.subtitle}. Holds the top {RULES.topN}, weighted by score, none above {RULES.cap * 100}%.
          </p>
          <div className={s.growth}>
            <BasketChart series={view.series} name={view.name} liveFrom={view.liveFrom} isLiveStrategy={!fundamental} />
          </div>
        </div>

        <aside className={s.aside} aria-label="Trade" ref={tradeRef}>
          {showUpdate && updatePlan && (
            <section className={`card ${s.update}`} aria-label={fundamental ? "Monthly update" : "Live rebalance"}>
              <div className={s.updateHead}>
                <b>{fundamental ? `${monthName(view.month)} rebalance` : "Rebalance ready"}</b>
                <span className="lbl">{shortDate(view.month)}</span>
              </div>
              <ul className={s.updateList}>
                {updatePlan.changes.map((c) => (
                  <li key={c.text}>
                    <span>
                      {c.sign && <b>{c.sign}</b>} {c.text}
                    </span>
                    <span className="lbl">{c.why}</span>
                  </li>
                ))}
              </ul>
              <div className={s.updateAct}>
                <button className="btn sm" onClick={() => setLater(true)}>Later</button>
                <button className="btn sm ink" onClick={applyUpdate}>Rebalance · {usd(updatePlan.swapUsd)}</button>
              </div>
            </section>
          )}

          <div className={`card ${s.trade}`} id="invest">
            {run ? (
              <Running run={run} onRetry={retry} onDone={() => setRun(null)} />
            ) : pendingFund ? (
              <FundPanel
                fund={pendingFund}
                autoArmed={autoArmed && signerConfigured}
                wallets={installedWallets}
                onDeposit={(w) => void triggerWalletDeposit(pendingFund, w)}
                onToggleManual={(m) => setPendingFund((cur) => (cur ? { ...cur, manual: m, status: m ? "waiting" : "pick", error: null } : null))}
                onCancel={() => setPendingFund(null)}
              />
            ) : (
              <>
                {owned ? (
                  <div className={s.position}>
                    <span className="lbl">Your position</span>
                    <span className={s.posValue}>{usd(value)}</span>
                    {pos && pos.invested > 0 && (
                      <span className="small num">
                        {value - pos.invested >= 0 ? "+" : "−"}
                        {usd(Math.abs(value - pos.invested))} · {pct(value / pos.invested - 1)} on {usd(pos.invested)} put in
                      </span>
                    )}
                    <div className={`seg ${s.full}`} role="tablist" aria-label="Trade mode">
                      {(["invest", "sell"] as const).map((m) => (
                        <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>
                          {m === "invest" ? "Invest more" : "Sell"}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div>
                    <h2 className={s.tradeTitle}>Invest in {view.name}</h2>
                    <p className="lbl">
                      Buys all {view.rows.length} token{view.rows.length === 1 ? "" : "s"} in one go.
                    </p>
                  </div>
                )}

                {owned && mode === "sell" ? (
                  <SellPanel lines={lines} onSell={sell} />
                ) : (
                  <>
                    <div className={s.payRow}>
                      <span className="lbl">Pay with</span>
                      <div className="seg" role="radiogroup" aria-label="Pay with">
                        {(["SOL", "USDC"] as const).map((c) => (
                          <button key={c} role="radio" aria-checked={pay === c} className={pay === c ? "on" : ""} onClick={() => { setPay(c); setError(null); }}>
                            {c}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="trade-amount" htmlFor="amt">
                        <span>$</span>
                        <input
                          id="amt"
                          inputMode="decimal"
                          autoComplete="off"
                          value={draft}
                          onChange={(e) => {
                            const t = e.target.value.replace(/[^0-9.]/g, "");
                            setDraft(t);
                            const n = parseFloat(t);
                            if (isFinite(n) && n >= 1) setAmount(Math.floor(n * 100) / 100);
                            setError(null);
                          }}
                          onBlur={() => setAmt(parseFloat(draft) || 1)}
                          aria-label="Amount in US dollars"
                        />
                      </label>
                      <div className={`chips free ${s.amounts}`} role="radiogroup" aria-label="Quick amount">
                        {AMOUNTS.map((a) => (
                          <button key={a} type="button" role="radio" className="chip" aria-checked={amount === a} onClick={() => setAmt(a)}>
                            ${a}
                          </button>
                        ))}
                        {availUsd != null && availUsd >= 1 && (
                          <button type="button" role="radio" className="chip" aria-checked={amount === Math.floor(availUsd * 100) / 100} onClick={() => setAmt(availUsd)}>
                            Max
                          </button>
                        )}
                      </div>
                      {availNative && (
                        <div className={`lbl ${s.avail}`}>
                          {walletKind === "privy" && availUsd != null && availUsd < amount
                            ? installedWallets.length === 1
                              ? `Deposits from ${installedWallets[0].name} when you invest`
                              : "You'll add money when you invest"
                            : `Available: ${availNative}`}
                        </div>
                      )}
                    </div>

                    <dl className={s.rows}>
                      <div className="trade-row"><dt>You pay</dt><dd>{usd(amount)} {pay}</dd></div>
                      <div className="trade-row"><dt>Swap cost, est.</dt><dd>{usd(amount * method.cost)}</dd></div>
                      <div className="trade-row"><dt>Network fee</dt><dd>~{usd(networkFee)}</dd></div>
                      <div className="trade-row">
                        <dt>{fundamental ? "Next rebalance" : "Picks refresh"}</dt>
                        <dd>{fundamental ? `${nextPick}, ${autoArmed && signerConfigured ? "automatic" : "you confirm"}` : "Every 15 minutes"}</dd>
                      </div>
                    </dl>

                    {isEquity && (
                      <div className={s.notice} role="note">
                        <b>Non-U.S. persons only · Token-2022 controls</b>
                        <p>
                          Holds BackedFi xStocks (Regulation S). Not offered or available to U.S. persons or restricted jurisdictions. Mints retain issuer
                          freeze authority, permanent delegate, and pause controls.
                        </p>
                      </div>
                    )}
                    <button className="btn ink lg" onClick={buy} disabled={!amountValid}>
                      {activeAddress ? `Invest ${usd(amount)}` : `Sign in and invest ${usd(amount)}`}
                    </button>
                    {(error || (draft.trim() !== "" && !amountValid)) && (
                      <div className="alert" role="alert">
                        {error ?? "Enter at least $1.00."}
                      </div>
                    )}
                    <p className="trade-fine">
                      Tokens stay in your wallet. Sell any time. Swaps via Jupiter Ultra, no folio fee.
                      {firstBuy && " Crypto is volatile: only invest what you can afford to lose."}
                    </p>
                  </>
                )}
              </>
            )}
          </div>
          <AutoRebalanceCard
            basketId={view.id}
            kind={view.kind}
            position={owned ? toAuto(pos) : null}
            preBuy={{ enabled: autoArmed, onToggle: setAutoArmed, interval: autoInterval, onInterval: setAutoInterval }}
          />
        </aside>
      </section>

      <dl className={s.stats}>
        {stats.map((st) => (
          <div key={st.label} className={s.stat}>
            <dt className="lbl">{st.label}</dt>
            <dd className={s.statFig}>{st.value}</dd>
            <dd className="lbl">{st.note}</dd>
          </div>
        ))}
      </dl>

      <section className={s.lower}>
        <div>
          <div className={s.secHead}>
            <h2>What it holds</h2>
            <span className="lbl">
              {fundamental ? `Picked ${shortDay(view.month)} · next pick ${nextPick}` : "Picked by the live signal, refreshed every 15 minutes"}
            </span>
          </div>
          <ul className={s.holdings}>
            {view.rows.map((r) => (
              <Holding
                key={r.mint}
                image={r.image}
                name={r.name}
                symbol={r.symbol}
                why={r.receipt}
                tag={r.assetClass === "equity" ? "Tokenized stock" : undefined}
                weight={r.weight}
                held={owned ? heldUsd(r.mint) : null}
              />
            ))}
            {view.sol > 0.005 && (
              <Holding
                image={byMint[SOL_MINT]?.image ?? meta.solana?.image ?? null}
                name="Solana"
                symbol="SOL"
                why={`Weight above the ${RULES.cap * 100}% cap, held in SOL`}
                weight={view.sol}
                held={owned ? heldUsd(SOL_MINT) : null}
              />
            )}
          </ul>
          {view.out.length > 0 && (
            <p className={`lbl ${s.out}`}>
              Dropped this month:{" "}
              {view.out.map((o, i) => (
                <span key={o.id}>
                  {i > 0 && "; "}
                  <b>{o.symbol}</b> ({o.receipt})
                </span>
              ))}
              .
            </p>
          )}
        </div>

        <div>
          <h2 className={s.secHead}>How it picks</h2>
          <ol className={s.steps}>
            {(fundamental
              ? [
                  ["Measure", view.sentence],
                  [
                    "Filter",
                    isEquity
                      ? `${method.equitySecUniverse || method.equityUniverse || 0} BackedFi xStocks with SEC 10-K/10-Q filings (out of ${method.equityUniverse ?? 0} on Solana), each needing $${(RULES.minVolume30d / 1e6).toFixed(0)}M+ of 30d daily volume and ${RULES.minHistoryDays} days of price history.`
                      : `${method.universe} Solana app tokens, each needing $${(RULES.minVolume30d / 1e6).toFixed(0)}M+ of daily trading volume and ${RULES.minHistoryDays} days of price history.`,
                  ],
                  [
                    `Keep the top ${RULES.topN}`,
                    `Weighted by score, none above ${RULES.cap * 100}%; any excess sits in SOL. Re-picked on the 1st${view.test ? `, about ${Math.round(view.test.avgTurnover * 100)}% of the basket changes each month` : ""}.`,
                  ],
                ]
              : [
                  ["Read the signal", view.sentence],
                  ["Filter", "Only tokens with real Solana DEX liquidity. Stablecoins, liquid-staking tokens and wrapped majors are left out."],
                  [`Keep the top ${RULES.topN}`, `Weighted by score, none above ${RULES.cap * 100}%. Checked every 15 minutes.`],
                ]
            ).map(([h, p], i) => (
              <li key={h}>
                <span className={s.n}>{i + 1}</span>
                <div>
                  <b>{h}</b>
                  <p className="lbl">{p}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className={`lbl ${s.method}`}>
            {fundamental && isEquity ? (
              <>
                Point-in-time backtest net of {(method.cost * 100).toFixed(2)}% per swap (the 75th-percentile Solana app Jupiter cost; xStocks route
                cheaper). SEC EDGAR 10-K/10-Q XBRL figures are used only from their filed date, so there is no look-ahead. Corporate market cap is
                xStock price × SEC-reported common shares; delisted tokens go to zero. Tokenized stocks on Solana date from late June 2025, so this
                backtest starts Oct 2025 (short window — do not extrapolate). 24/7 Solana DEX prices trade when NYSE/NASDAQ are closed; dividends
                reinvest via Token-2022 ScaledUiAmount; xStocks mints retain freeze authority, permanent delegate, and pause controls and exclude U.S.
                persons.{" "}
              </>
            ) : fundamental ? (
              <>
                Point-in-time backtest net of {(method.cost * 100).toFixed(2)}% per swap (75th-percentile Jupiter cost); delisted tokens go to zero.{" "}
                {view.id === "most-used"
                  ? "CoinGecko holder counts include dust and airdrop wallets and start in late 2024."
                  : "DefiLlama backfills history when it adds apps."}{" "}
                CoinGecko volume includes centralised exchanges.{" "}
              </>
            ) : (
              <>The chart holds today&apos;s mix over the window; it is not a point-in-time backtest. </>
            )}
            <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer" className={s.inlineLink}>
              Data by CoinGecko API
            </a>
            {fundamental && isEquity ? (
              <>
                {" "}and{" "}
                <a href="https://www.sec.gov/edgar/searchedgar/companysearch" target="_blank" rel="noreferrer" className={s.inlineLink}>
                  SEC EDGAR
                </a>
              </>
            ) : view.source.includes("DefiLlama") && (
              <>
                {" "}and{" "}
                <a href="https://defillama.com" target="_blank" rel="noreferrer" className={s.inlineLink}>
                  DefiLlama
                </a>
              </>
            )}
            {fundamental ? `, snapshot ${shortDate(method.snapshot)}.` : "."}
          </p>
          <DotCanvas field={picksScene} className={`dots ${s.art}`} label="Dot drawing of a low sun on the horizon" />
        </div>
      </section>

      <div className={s.dock} data-hidden={tradeVisible || undefined}>
        <button type="button" className="btn ink lg" onClick={goToTrade}>
          {owned ? "Invest or sell" : "Invest"}
        </button>
        <p className="lbl">Tokens stay in your wallet · sell any time</p>
      </div>
    </div>
  );
}

function Holding({
  image,
  name,
  symbol,
  why,
  tag,
  weight,
  held,
}: {
  image: string | null;
  name: string;
  symbol: string;
  why: string;
  tag?: string;
  weight: number;
  held: number | null;
}) {
  return (
    <li className={s.holding}>
      <TokenAvatar src={image} symbol={symbol} name={name} size={36} />
      <div className={s.who}>
        <div className={s.nm}>
          <span>{name}</span>
          {symbol.toLowerCase() !== name.toLowerCase() && <span className={s.tk}>{symbol}</span>}
          {tag && <span className={s.tag}>{tag}</span>}
        </div>
        <div className={s.why}>
          {why.charAt(0).toUpperCase() + why.slice(1)}
          {held != null && <> · {usd(held)} held</>}
        </div>
      </div>
      <span className={s.bar} aria-hidden>
        <i style={{ width: `${Math.min(100, (weight / RULES.cap) * 100)}%` }} />
      </span>
      <span className={s.pct}>{(weight * 100).toFixed(1)}%</span>
    </li>
  );
}

type Stat = { label: string; value: string; note: string };
const DAY = 86_400_000;
const nextMonthStart = (iso: string) => {
  const d = new Date(iso + "T00:00:00Z");
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
};
const shortDay = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const pts = (x: number) => `${Math.abs(x * 100).toFixed(1)} points ${x >= 0 ? "ahead" : "behind"}`;

/** Since launch of the backtest, last 12 months, worst fall from a high, and the random-basket test, all from the charted series. */
function fundamentalStats(view: BasketView, topN: number): Stat[] {
  const se = view.series;
  if (se.length === 0) return [];
  const last = se[se.length - 1];
  const sol = se.flatMap((p) => (p.sol != null ? [{ t: p.t, v: p.sol }] : []));
  const out: Stat[] = [];
  out.push({
    label: `Since ${monthYear(view.test?.from ?? new Date(se[0].t).toISOString().slice(0, 10))}`,
    value: pct(last.v - 1),
    note: last.sol != null ? `SOL ${pct(last.sol - 1)} over the same time` : "After swap costs",
  });
  const y = retWindow(se, 365, true);
  const ys = sol.length === se.length ? retWindow(sol, 365, true) : null;
  if (y != null) out.push({ label: "Last 12 months", value: pct(y), note: ys != null ? `SOL ${pct(ys)}, so ${pts(y - ys)}` : "After swap costs" });
  let peak = se[0];
  let worst = { dd: 0, peak: se[0].t, trough: se[0].t };
  for (const p of se) {
    if (p.v > peak.v) peak = p;
    const dd = p.v / peak.v - 1;
    if (dd < worst.dd) worst = { dd, peak: peak.t, trough: p.t };
  }
  const my = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
  out.push({ label: "Worst drop", value: pct(worst.dd), note: worst.dd < 0 ? `${my(worst.peak)} high to ${my(worst.trough)} low` : "Never fell below a high" });
  const t = view.test;
  if (t?.beatRandom != null && t.randomRuns) {
    const n = Math.round(t.beatRandom * t.randomRuns);
    out.push({
      label: "Vs random picks",
      value: `${n} of ${t.randomRuns}`,
      note: n === t.randomRuns ? `Beat every random ${topN}-token basket` : `Random ${topN}-token baskets it beat`,
    });
  }
  return out;
}

function strategyStats(view: BasketView): Stat[] {
  const se = view.series;
  const r = retWindow(se, 30);
  const sol = se.flatMap((p) => (p.sol != null ? [{ t: p.t, v: p.sol }] : []));
  const rs = sol.length === se.length ? retWindow(sol, 30) : null;
  const days = se.length > 1 ? Math.round((se[se.length - 1].t - se[0].t) / DAY) : 0;
  return [
    { label: `Last ${days} days`, value: r == null ? "—" : pct(r), note: "Today's mix, not a backtest" },
    { label: "SOL, same days", value: rs == null ? "—" : pct(rs), note: r != null && rs != null ? `Mix is ${pts(r - rs)}` : "No SOL price" },
    { label: "Holdings", value: String(view.rows.length + (view.sol > 0.005 ? 1 : 0)), note: `None above ${RULES.cap * 100}%` },
    { label: "Picks refresh", value: "15 min", note: view.source },
  ];
}


function Running({ run, onRetry, onDone }: { run: Run; onRetry: (k: string) => void; onDone: () => void }) {
  const states = run.legs.map((l) => run.state[l.key]);
  const done = states.filter((st) => typeof st === "object").length;
  const okUsd = run.legs.reduce((a, l) => {
    const st = run.state[l.key];
    return a + (typeof st === "object" && st.ok ? l.usd : 0);
  }, 0);
  const finished = done === run.legs.length;
  const verb = run.kind === "buy" ? "bought" : run.kind === "sell" ? "sold" : "moved";
  const signing = states.some((st) => st === "signing");
  const status = finished ? "Done" : signing ? "Confirm in wallet" : run.kind === "buy" ? "Buying" : run.kind === "sell" ? "Selling" : "Rebalancing";
  return (
    <div className={s.run} aria-live="polite">
      <div className={s.runHead}>
        <span className="lbl">{status}</span>
        <span className="small num dim">{done}/{run.legs.length}</span>
      </div>
      <div className={s.runTotal}>
        <span className={s.posValue}>{usd(okUsd)}</span>
        <span className="small num dim">of {usd(run.total)} {verb}</span>
      </div>
      <div className={s.progress}><i style={{ width: `${run.legs.length ? (done / run.legs.length) * 100 : 100}%` }} /></div>
      <ul className="run-list">
        {run.legs.map((l) => {
          const st = run.state[l.key];
          const failed = typeof st === "object" && !st.ok;
          const ok = typeof st === "object" && st.ok;
          return (
            <li key={l.key} className={s.runItem}>
              <div className={s.runLine}>
                <span className={`run-st ${ok ? "run-ok" : failed ? "run-bad" : "run-wait"}`} aria-label={ok ? "done" : failed ? "failed" : "pending"}>
                  {ok ? <Check size={11} strokeWidth={3} /> : failed ? "!" : ""}
                </span>
                {ok ? (
                  <a className={s.tx} href={`https://solscan.io/tx/${st.signature}`} target="_blank" rel="noreferrer">
                    {l.label} <ArrowUpRight size={12} aria-hidden />
                  </a>
                ) : (
                  <b className={s.legLabel}>{l.label}</b>
                )}
                {failed && <button className={s.retry} onClick={() => onRetry(l.key)}>Retry</button>}
                <span className="run-v">{usd(l.usd)}</span>
              </div>
              {failed && <div className={s.legErr}>{st.error}. Funds unchanged.</div>}
            </li>
          );
        })}
      </ul>
      {finished ? (
        <button className="btn ink lg wide" onClick={onDone}>Done</button>
      ) : (
        <p className="trade-fine">Completed rows link to Solscan.</p>
      )}
    </div>
  );
}

function SellPanel({ lines, onSell }: { lines: HeldLine[]; onSell: (fraction: number, to: "SOL" | "USDC") => void }) {
  const [to, setTo] = useState<"SOL" | "USDC">("SOL");
  const [fraction, setFraction] = useState(1);
  const [quoted, setQuoted] = useState<{ key: string; value: number } | null>(null);
  // Re-quote only when holdings, payout or fraction actually change (lines is rebuilt every render).
  const held = lines.filter((l) => l.raw > 0n).map((l) => `${l.mint}:${l.raw}`).join(",");
  const qkey = `${to}:${fraction}:${held}`;
  const quote = quoted?.key === qkey ? quoted.value : null;
  useEffect(() => {
    const ac = new AbortController();
    const out = to === "SOL" ? SOL_MINT : USDC_MINT;
    const timer = setTimeout(() => {
      Promise.all(
        held
          .split(",")
          .filter(Boolean)
          .map((h) => {
            const [mint, r] = h.split(":");
            const l = { mint, raw: BigInt(r) };
            if (l.mint === out) return Promise.resolve(Number(l.raw) * fraction);
            const raw = fraction >= 1 ? l.raw : (l.raw * BigInt(Math.round(fraction * 1000))) / 1000n;
            return order({ key: l.mint, inputMint: l.mint, outputMint: out, amount: raw.toString() }, undefined, ac.signal)
              .then((o) => Number(o.outAmount ?? 0))
              .catch(() => 0);
          }),
      )
        .then((outs) => {
          if (!ac.signal.aborted) setQuoted({ key: qkey, value: outs.reduce((a, b) => a + b, 0) / (to === "SOL" ? 1e9 : 1e6) });
        })
        .catch(() => {});
    }, 180);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [qkey, held, to, fraction]);
  return (
    <>
      <div className={s.row}>
        <span className="lbl">Receive</span>
        <div className="seg" role="radiogroup" aria-label="Paid out in">
          {(["SOL", "USDC"] as const).map((c) => (
            <button key={c} role="radio" aria-checked={to === c} className={to === c ? "on" : ""} onClick={() => setTo(c)}>
              {c}
            </button>
          ))}
        </div>
      </div>
      <div className={`chips ${s.thirds}`} role="radiogroup" aria-label="How much">
        {[0.25, 0.5, 1].map((f) => (
          <button key={f} type="button" role="radio" className="chip" aria-checked={fraction === f} onClick={() => setFraction(f)}>
            {f * 100}%
          </button>
        ))}
      </div>
      <div className={s.quote}>
        <span className="lbl">You receive</span>
        <span className={s.quoteV}>{quote == null ? "…" : `~${quote.toFixed(to === "SOL" ? 3 : 2)} ${to}`}</span>
      </div>
      <div className={s.fees}>
        <div className="trade-row"><span>Fee</span><span>0%</span></div>
        <div className="trade-row"><span>Route</span><span>Jupiter Ultra</span></div>
      </div>
      <button className="btn ink lg wide" onClick={() => onSell(fraction, to)}>
        {fraction === 1 ? "Sell all" : `Sell ${fraction * 100}%`}
      </button>
      <p className="trade-fine">Quote via Jupiter Ultra; final output may vary.</p>
    </>
  );
}

const shortAddr = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

function fmtDeposit(needSol: bigint, needUsdc: bigint): string {
  const parts: string[] = [];
  if (needUsdc > 0n) parts.push(`${(Number(needUsdc) / 1e6).toFixed(2)} USDC`);
  if (needSol > 0n) parts.push(`${(Number(needSol) / LAMPORTS).toFixed(3)} SOL`);
  return parts.join(" + ");
}

function FundPanel({
  fund,
  autoArmed,
  wallets,
  onDeposit,
  onToggleManual,
  onCancel,
}: {
  fund: PendingFund;
  autoArmed: boolean;
  wallets: InstalledWallet[];
  onDeposit: (walletName: string) => void;
  onToggleManual: (manual: boolean) => void;
  onCancel: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const amountText = fmtDeposit(fund.needSol, fund.needUsdc);
  const busy = fund.status === "signing" || fund.status === "confirming";

  const copyAddr = async () => {
    try {
      await navigator.clipboard.writeText(fund.signer.owner);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
      toast.success("Address copied");
    } catch {
      toast.error("Couldn't copy address");
    }
  };

  return (
    <div className={s.run}>
      <div className={s.runHead}>
        <span className="lbl">Invest {usd(fund.amount)}</span>
        <button type="button" className={s.textBtn} onClick={onCancel} disabled={fund.status === "confirming"}>
          Cancel
        </button>
      </div>

      <ol className={s.flowSteps} aria-label="Steps">
        <li className={s.flowActive}>1. Deposit</li>
        <li>2. Buy</li>
        {autoArmed && <li>3. Auto-rebalance</li>}
      </ol>

      <div className={s.fundBox}>
        <span className="lbl">Amount needed</span>
        <span className={s.fundAmt}>{amountText}</span>
        <span className="small dim">
          Covers {usd(fund.amount)} investment + Solana network fees. Buys immediately after deposit.
        </span>
      </div>

      {busy ? (
        <div className={s.fundBusy}>
          <Loader2 size={16} className={s.spin} aria-hidden />
          <span>
            {fund.status === "signing"
              ? `Approve ${amountText} in ${fund.busyWallet ?? "wallet"}…`
              : "Confirming deposit on Solana…"}
          </span>
        </div>
      ) : !fund.manual && wallets.length > 0 ? (
        <div className={s.fundActions}>
          {wallets.map((w) => (
            <button key={w.name} type="button" className="btn ink lg wide" onClick={() => onDeposit(w.name)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={w.icon} alt="" width={18} height={18} />
              Deposit with {w.name}
            </button>
          ))}
          <button type="button" className={s.textBtn} onClick={() => onToggleManual(true)}>
            Send from another wallet or exchange
          </button>
        </div>
      ) : (
        <div className={s.fundActions}>
          <button type="button" className={s.addrBox} onClick={copyAddr}>
            <span className="num">{shortAddr(fund.signer.owner)}</span>
            <span className={s.addrCopy}>
              {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
              {copied ? "Copied" : "Copy"}
            </span>
          </button>
          <div className={s.fundWait}>
            <Loader2 size={14} className={s.spin} aria-hidden />
            <span>Waiting for {amountText}… buys automatically on arrival</span>
          </div>
          {wallets.length > 0 && (
            <button type="button" className={s.textBtn} onClick={() => onToggleManual(false)}>
              Deposit directly with {wallets[0].name}
            </button>
          )}
        </div>
      )}

      {fund.error && (
        <div className="alert" role="alert">
          {fund.error}
        </div>
      )}
    </div>
  );
}
