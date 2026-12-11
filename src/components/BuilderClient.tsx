"use client";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronDown,
  Coins,
  Copy,
  DollarSign,
  Loader2,
  Plus,
  Trash2,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  BUILDER_PRESETS,
  FACTOR_BY_ID,
  describeSpec,
  factorsFor,
  presetsFor,
  type BuilderCadence,
  type BuilderSpec,
  type FactorId,
  type WeightingMode,
} from "@/engine/builder";
import type { BasketUniverse } from "@/engine/types";
import { BasketChart } from "./BasketChart";
import { Sheet } from "./Sheet";
import { TokenAvatar } from "./TokenAvatar";
import { useEnsureWallet, useFolioAuth, type Signer } from "./Wallet";
import { usd, weightPct } from "@/lib/format";
import {
  LAMPORTS,
  NEW_ACCOUNT_LAMPORTS,
  SOL_MINT,
  SOL_RESERVE_LAMPORTS,
  TX_LAMPORTS,
  USDC_MINT,
  errText,
  shortAddr,
} from "@/lib/rebalance-plan";
import { balances, runLegs, type Balances, type Leg, type LegResult } from "@/lib/swaps";
import s from "./Builder.module.css";

type HoldingRow = {
  id: string;
  symbol: string;
  name: string;
  mint: string;
  decimals: number;
  image: string | null;
  weight: number;
  receipt: string;
  price: number | null;
  assetClass?: BasketUniverse;
};

type BacktestResponse = {
  spec: BuilderSpec;
  summary: string;
  universe?: BasketUniverse;
  hasEquities?: boolean;
  snapshot: string;
  cost: number;
  eligibleNow: number;
  holdings: HoldingRow[];
  sol: number;
  series: { t: number; v: number; sol: number; ew: number }[];
  stats: {
    ret: number;
    sol: number;
    ew: number;
    maxDrawdown: number;
    avgTurnover: number;
    from: string;
    rebalances: number;
    beatSol: boolean;
  } | null;
  note: string | null;
  error?: string;
};

type SavedStrategy = { id: string; name: string; spec: BuilderSpec };
type LegState = "idle" | "signing" | "sending" | LegResult;
type InvestRun = { legs: (Leg & { label: string; usd: number })[]; state: Record<string, LegState>; total: number };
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

const STORAGE_KEY = "folio:v1:custom-strategies";
const AMOUNTS = [25, 50, 100, 250, 500];
const TOP_NS = [3, 4, 5, 6, 8, 10];
const CAPS = [0.15, 0.2, 0.25, 0.33, 0.5];
const VOLS = [
  { label: "$500k", value: 500_000 },
  { label: "$1M", value: 1_000_000 },
  { label: "$5M", value: 5_000_000 },
  { label: "$10M", value: 10_000_000 },
];
const MCAPS: Record<BasketUniverse, { label: string; value: number }[]> = {
  protocol: [
    { label: "Any", value: 0 },
    { label: "$25M", value: 25_000_000 },
    { label: "$100M", value: 100_000_000 },
    { label: "$250M", value: 250_000_000 },
  ],
  equity: [
    { label: "Any", value: 0 },
    { label: "$10B", value: 10_000_000_000 },
    { label: "$100B", value: 100_000_000_000 },
    { label: "$500B", value: 500_000_000_000 },
  ],
};
const UNIVERSES: { id: BasketUniverse; label: string }[] = [
  { id: "protocol", label: "Solana apps" },
  { id: "equity", label: "Tokenized stocks" },
];
/** Starter-card copy per universe; the floating pills mirror real factor shorts. */
const STARTER: Record<BasketUniverse, { thesis: string; factor: string; pills: [string, string, string, string] }> = {
  protocol: {
    thesis: "Cash flow, buybacks, or growth presets",
    factor: "Pick from 10 DefiLlama & CoinGecko metrics",
    pills: ["Rev / MCap", "Fees / MCap", "90d Rev Δ", "Holders Rev"],
  },
  equity: {
    thesis: "Value, earnings, or growth stock presets",
    factor: "Pick from 7 SEC EDGAR & CoinGecko metrics",
    pills: ["TTM Rev / MCap", "TTM NI / MCap", "YoY Rev Δ", "TTM FCF / MCap"],
  },
};
const COINGECKO_API = "https://www.coingecko.com/en/api";
const SEC_EDGAR = "https://www.sec.gov/edgar/searchedgar/companysearch";
const DEFILLAMA = "https://defillama.com";
/** Allocation shades, darkest for the biggest weight; colour is reserved for charts and token logos. */
const SHADES = ["#0a0a0a", "#2e2e2e", "#4a4a4a", "#666666", "#808080", "#999999", "#b3b3b3", "#c8c8c8", "#dadada"];

const fmtPrice = (p: number | null) => {
  if (p == null || !isFinite(p) || p <= 0) return "—";
  if (p >= 1) return usd(p);
  const digits = Math.min(10, Math.max(2, 1 - Math.floor(Math.log10(p)) + 1));
  return `$${p.toFixed(digits)}`;
};

function fmtDeposit(needSol: bigint, needUsdc: bigint): string {
  const parts: string[] = [];
  if (needUsdc > 0n) parts.push(`${(Number(needUsdc) / 1e6).toFixed(2)} USDC`);
  if (needSol > 0n) parts.push(`${(Number(needSol) / LAMPORTS).toFixed(3)} SOL`);
  return parts.join(" + ");
}

function readSaved(): SavedStrategy[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Strategies saved before tokenized stocks existed carry no universe: they are Solana app strategies.
    return (parsed as SavedStrategy[]).map((sv) => ({
      ...sv,
      spec: { ...sv.spec, universe: sv.spec?.universe === "equity" ? "equity" : "protocol" },
    }));
  } catch {
    return [];
  }
}

export function BuilderClient({ solPrice }: { solPrice: number }) {
  const { activeAddress, installedWallets, depositFromWallet } = useFolioAuth();
  const ensure = useEnsureWallet();

  // Stage: "start" = Glider 3-card thesis/factor/blank entry; "studio" = Glider live studio.
  const [stage, setStage] = useState<"start" | "studio">("start");
  const [picker, setPicker] = useState<"thesis" | "factor" | null>(null);
  const [universe, setUniverse] = useState<BasketUniverse>("protocol");

  const [spec, setSpec] = useState<BuilderSpec>(BUILDER_PRESETS[0].spec);
  const [name, setName] = useState(BUILDER_PRESETS[0].label);
  const [saved, setSaved] = useState<SavedStrategy[]>([]);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const menuRoot = useRef<HTMLDivElement>(null);

  const [data, setData] = useState<BacktestResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [btError, setBtError] = useState<string | null>(null);

  // Trade state
  const [liveSolPrice, setLiveSolPrice] = useState<number | null>(null);
  const effectiveSolPrice = liveSolPrice ?? solPrice;
  const [pay, setPay] = useState<"SOL" | "USDC">("SOL");
  const [amount, setAmount] = useState(50);
  const [draft, setDraft] = useState("50");
  const [tradeErr, setTradeErr] = useState<string | null>(null);
  const [run, setRun] = useState<InvestRun | null>(null);
  const [pendingFund, setPendingFund] = useState<PendingFund | null>(null);
  const [copiedAddr, setCopiedAddr] = useState(false);
  const results = useRef<Record<string, LegResult>>({});

  useEffect(() => {
    setSaved(readSaved());
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    fetch("/api/prices?ids=solana", { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((p: Record<string, number>) => {
        if (typeof p.solana === "number" && p.solana > 0) setLiveSolPrice(p.solana);
      })
      .catch(() => {});
    return () => ac.abort();
  }, []);

  // Close inline parameter popovers on outside click / Escape.
  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: PointerEvent) => {
      if (!menuRoot.current?.contains(e.target as Node)) setOpenMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openMenu]);

  // Run point-in-time backtest whenever in studio and spec changes.
  useEffect(() => {
    if (stage !== "studio") return;
    const ac = new AbortController();
    setLoading(true);
    setBtError(null);
    const timer = setTimeout(() => {
      fetch("/api/build/backtest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(spec),
        signal: ac.signal,
      })
        .then(async (r) => {
          const j = (await r.json()) as BacktestResponse;
          if (!r.ok) throw new Error(j.error ?? "Backtest failed");
          return j;
        })
        .then((j) => {
          if (!ac.signal.aborted) {
            setData(j);
            setLoading(false);
          }
        })
        .catch((e: Error) => {
          if (!ac.signal.aborted) {
            setBtError(e.message);
            setLoading(false);
          }
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [stage, spec]);

  const openStudioWith = (nextSpec: BuilderSpec, nextName: string) => {
    setSpec(nextSpec);
    setName(nextName);
    setPicker(null);
    setOpenMenu(null);
    setStage("studio");
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "instant" });
  };

  const totalFactorWeight = useMemo(() => spec.factors.reduce((a, f) => a + f.weight, 0) || 1, [spec.factors]);
  const activeUniverse: BasketUniverse = spec.universe === "equity" ? "equity" : "protocol";
  const availableFactors = useMemo(() => {
    const chosen = new Set(spec.factors.map((f) => f.id));
    return factorsFor(activeUniverse).filter((f) => !chosen.has(f.id));
  }, [spec.factors, activeUniverse]);

  // Switching universe swaps in that universe's first preset, so factors can never mix.
  const switchUniverse = (next: BasketUniverse) => {
    if (next === activeUniverse) return;
    const preset = presetsFor(next)[0];
    setUniverse(next);
    setSpec({ ...preset.spec, universe: next });
    setName(preset.label);
    setOpenMenu(null);
  };

  const addFactor = (id: FactorId) => {
    if (spec.factors.length >= 4 || spec.factors.some((f) => f.id === id)) return;
    setSpec((cur) => ({ ...cur, factors: [...cur.factors, { id, weight: 50 }] }));
    setOpenMenu(null);
  };
  const removeFactor = (id: FactorId) => {
    if (spec.factors.length <= 1) return;
    setSpec((cur) => ({ ...cur, factors: cur.factors.filter((f) => f.id !== id) }));
    setOpenMenu(null);
  };
  const setFactorWeight = (id: FactorId, weight: number) => {
    setSpec((cur) => ({ ...cur, factors: cur.factors.map((f) => (f.id === id ? { ...f, weight } : f)) }));
  };

  const saveCurrent = () => {
    const cleanName = name.trim() || "Custom Strategy";
    const entry: SavedStrategy = { id: `custom-${Date.now()}`, name: cleanName, spec: { ...spec, name: cleanName } };
    const next = [entry, ...saved.filter((x) => x.name !== cleanName)].slice(0, 8);
    setSaved(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      toast.success(`Saved "${cleanName}"`);
    } catch {
      toast.error("Couldn't save locally");
    }
  };

  const deleteSaved = (id: string) => {
    const next = saved.filter((x) => x.id !== id);
    setSaved(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {}
  };

  // ---- Invest execution (Deposit if short -> Jupiter Ultra Buy) ----
  const rawHoldings = data?.holdings;
  const holdings = useMemo(() => rawHoldings ?? [], [rawHoldings]);
  const solOverflow = data?.sol ?? 0;

  const execute = useCallback(
    async (r: InvestRun, signer: Signer, only?: string) => {
      if (!signer.signAll) {
        setTradeErr("Wallet doesn't support batch signing. Use Phantom, Solflare, or Backpack.");
        return;
      }
      const legs = only ? r.legs.filter((l) => l.key === only) : r.legs;
      if (only) {
        setRun((cur) => (cur ? { ...cur, state: { ...cur.state, [only]: "idle" } } : cur));
      } else {
        results.current = {};
        setRun(r);
      }
      await runLegs(legs, signer.owner, signer.signAll, (key, st) => {
        if (typeof st === "object") results.current[key] = st;
        setRun((cur) => (cur ? { ...cur, state: { ...cur.state, [key]: st } } : cur));
      });
      const okUsd = r.legs.reduce((a, l) => a + (results.current[l.key]?.ok ? l.usd : 0), 0);
      const failed = r.legs.filter((l) => results.current[l.key] && !results.current[l.key].ok).length;
      if (failed === 0) toast.success(`Invested ${usd(okUsd)} · ${name || "Custom strategy"}`, { description: `${r.legs.length} swaps landed` });
      else if (okUsd > 0) toast.error(`${failed} of ${r.legs.length} swaps failed`, { description: `${usd(okUsd)} landed.` });
      else toast.error("Swaps failed", { description: "Retry or adjust amount." });
    },
    [name],
  );

  const executeRef = useRef(execute);
  useEffect(() => {
    executeRef.current = execute;
  });

  const startBuy = useCallback(
    async (signer: Signer, buyAmount: number, buyPay: "SOL" | "USDC") => {
      const inputMint = buyPay === "SOL" ? SOL_MINT : USDC_MINT;
      const unit = buyPay === "SOL" ? LAMPORTS / effectiveSolPrice : 1e6;
      const needed = Math.round(buyAmount * unit);
      const includeSolLeg = buyPay === "USDC" && solOverflow > 0.005;
      const legs: InvestRun["legs"] = holdings
        .map((h) => ({
          key: h.mint,
          inputMint,
          outputMint: h.mint,
          amount: String(Math.floor(needed * h.weight)),
          label: h.symbol,
          usd: buyAmount * h.weight,
        }))
        .filter((l) => BigInt(l.amount) > 0n);
      if (includeSolLeg) {
        const solRaw = Math.floor(needed * solOverflow);
        if (solRaw > 0) {
          legs.push({ key: SOL_MINT, inputMint, outputMint: SOL_MINT, amount: String(solRaw), label: "SOL", usd: buyAmount * solOverflow });
        }
      }
      if (legs.length === 0) {
        setTradeErr("Amount is too small to split across this strategy.");
        return;
      }
      await executeRef.current({ legs, state: Object.fromEntries(legs.map((l) => [l.key, "idle"])), total: buyAmount }, signer);
    },
    [holdings, solOverflow, effectiveSolPrice],
  );

  const retry = async (key: string) => {
    const signer = await ensure();
    if (run && signer) await execute(run, signer, key);
  };

  const hasEnough = (b: Balances, targetSol: bigint, targetUsdc: bigint) =>
    BigInt(b.sol) >= targetSol && BigInt(b.tokens[USDC_MINT]?.amount ?? "0") >= targetUsdc;

  const triggerWalletDeposit = async (fund: PendingFund, walletName: string) => {
    setPendingFund({ ...fund, busyWallet: walletName, status: "signing", manual: false, error: null });
    try {
      await depositFromWallet(walletName, { solLamports: fund.needSol, usdcRaw: fund.needUsdc });
      setPendingFund((cur) => (cur ? { ...cur, status: "confirming" } : null));
      for (let i = 0; i < 8; i++) {
        const fresh = await balances(fund.signer.owner).catch(() => null);
        if (fresh && hasEnough(fresh, fund.targetSol, fund.targetUsdc)) break;
        await new Promise((r) => setTimeout(r, 900));
      }
      setPendingFund(null);
      await startBuy(fund.signer, fund.amount, fund.pay);
    } catch (e) {
      setPendingFund((cur) => (cur ? { ...cur, busyWallet: null, status: "pick", error: errText(e) } : null));
    }
  };

  const waitingFund = pendingFund && (pendingFund.manual || pendingFund.status === "waiting") ? pendingFund : null;
  useEffect(() => {
    if (!waitingFund) return;
    let cancelled = false;
    const poll = async () => {
      const fresh = await balances(waitingFund.signer.owner).catch(() => null);
      if (cancelled || !fresh) return;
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

  const invest = async () => {
    setTradeErr(null);
    if (!amountValid) {
      setTradeErr("Enter at least $1.00.");
      return;
    }
    if (holdings.length === 0) {
      setTradeErr("No qualifying tokens to buy. Relax filters first.");
      return;
    }
    if (pay === "SOL" && !(effectiveSolPrice > 0)) {
      setTradeErr("SOL price unavailable. Use USDC or try again.");
      return;
    }
    const signer = await ensure();
    if (!signer) return;
    const b = await balances(signer.owner).catch(() => null);
    const unit = pay === "SOL" ? LAMPORTS / effectiveSolPrice : 1e6;
    const needed = BigInt(Math.round(amount * unit));
    const totalLegs = holdings.length + (pay === "USDC" && solOverflow > 0.005 ? 1 : 0);
    if (b) {
      const missingAtas = holdings.filter((h) => !b.tokens[h.mint]).length;
      const minSolLamports = BigInt(Math.max(SOL_RESERVE_LAMPORTS, missingAtas * NEW_ACCOUNT_LAMPORTS + totalLegs * TX_LAMPORTS + 1_000_000));
      const haveSol = BigInt(b.sol);
      const haveUsdc = BigInt(b.tokens[USDC_MINT]?.amount ?? "0");
      const targetSol = pay === "SOL" ? needed + minSolLamports : minSolLamports;
      const targetUsdc = pay === "USDC" ? needed : 0n;
      const shortSol = haveSol < targetSol ? targetSol - haveSol : 0n;
      const shortUsdc = haveUsdc < targetUsdc ? targetUsdc - haveUsdc : 0n;
      if (shortSol > 0n || shortUsdc > 0n) {
        if (signer.isPrivy) {
          const cushion = shortSol > 0n ? (shortSol / 50n > 2_000_000n ? shortSol / 50n : 2_000_000n) : 0n;
          const fund: PendingFund = {
            signer,
            pay,
            amount,
            needSol: shortSol + cushion,
            needUsdc: shortUsdc,
            targetSol,
            targetUsdc,
            busyWallet: null,
            status: installedWallets.length === 0 ? "waiting" : "pick",
            manual: installedWallets.length === 0,
            error: null,
          };
          setPendingFund(fund);
          if (installedWallets.length === 1) void triggerWalletDeposit(fund, installedWallets[0].name);
          return;
        }
        setTradeErr(`Insufficient ${pay} or SOL for network fees.`);
        return;
      }
    }
    await startBuy(signer, amount, pay);
  };

  const setAmt = (n: number) => {
    const v = Math.max(1, Math.floor(n * 100) / 100);
    setAmount(v);
    setDraft(String(v));
    setTradeErr(null);
  };

  // ---- STAGE 1: Glider 3-Card Entry ----
  if (stage === "start") {
    return (
      <div className={`wrap ${s.page}`}>
        <header className={s.entryHead}>
          <h1>Create &amp; backtest</h1>
          <p>Turn a fundamental thesis into a point-in-time backtested basket of Solana apps or tokenized stocks.</p>
          <UniverseSwitch value={universe} onChange={setUniverse} />
        </header>

        <div className={s.starterGrid}>
          {/* Card 1: Start with a thesis (sage-emerald wash, floating icons — Glider left card) */}
          <button type="button" className={`${s.starterCard} ${s.cardSage}`} onClick={() => setPicker("thesis")}>
            <div className={s.cardArt} aria-hidden>
              <span className={`${s.orb} ${s.orb1}`}><DollarSign size={20} strokeWidth={1.75} /></span>
              <span className={`${s.orb} ${s.orb2}`}><TrendingUp size={20} strokeWidth={1.75} /></span>
              <span className={`${s.orb} ${s.orb3}`}><Coins size={20} strokeWidth={1.75} /></span>
              <span className={`${s.orb} ${s.orb4}`}><Users size={18} strokeWidth={1.75} /></span>
            </div>
            <span className={s.starterTitle}>Start with a thesis</span>
            <span className={s.starterSub}>{STARTER[universe].thesis}</span>
          </button>

          {/* Card 2: Start with a factor (floating metric pills) */}
          <button type="button" className={`${s.starterCard} ${s.cardSky}`} onClick={() => setPicker("factor")}>
            <div className={s.cardArt} aria-hidden>
              <div className={s.pillCloud}>
                <div className={s.pillCloudRow}>
                  <span className={`${s.floatPill} ${s.fp1}`}>{STARTER[universe].pills[0]}</span>
                  <span className={`${s.floatPill} ${s.fp2}`}>{STARTER[universe].pills[1]}</span>
                </div>
                <div className={s.pillCloudRow}>
                  <span className={`${s.floatPill} ${s.fp3}`}>{STARTER[universe].pills[2]}</span>
                  <span className={`${s.floatPill} ${s.fp4}`}>{STARTER[universe].pills[3]}</span>
                </div>
              </div>
            </div>
            <span className={s.starterTitle}>Start with a factor</span>
            <span className={s.starterSub}>{STARTER[universe].factor}</span>
          </button>

          {/* Card 3: Start blank (warm sand wash, concentric rings + plus — Glider right card) */}
          <button
            type="button"
            className={`${s.starterCard} ${s.cardSand}`}
            onClick={() =>
              openStudioWith(
                {
                  universe,
                  name: universe === "equity" ? "Custom Stock Strategy" : "Custom Strategy",
                  factors: [{ id: universe === "equity" ? "eq_rev_yield" : "rev_yield", weight: 100 }],
                  topN: 6,
                  cap: 0.25,
                  weighting: "score",
                  cadence: "monthly",
                  minVolume30d: 1_000_000,
                  minMcap: 0,
                  requireRevenue: true,
                },
                universe === "equity" ? "Custom Stock Strategy" : "Custom Strategy",
              )
            }
          >
            <div className={s.cardArt} aria-hidden>
              <span className={s.ringOuter}>
                <span className={s.ringInner}>
                  <Plus size={22} strokeWidth={1.8} />
                </span>
              </span>
            </div>
            <span className={s.starterTitle}>Start blank</span>
            <span className={s.starterSub}>Build rules from scratch</span>
          </button>
        </div>

        {saved.length > 0 && (
          <section className={s.savedBlock} aria-label="Saved strategies">
            <h2 className={s.savedH}>Saved strategies</h2>
            <div className={s.savedGrid}>
              {saved.map((sv) => (
                <div key={sv.id} className={`card ${s.savedCard}`}>
                  <button
                    type="button"
                    className={s.savedCardMain}
                    onClick={() => {
                      const u = sv.spec.universe === "equity" ? "equity" : "protocol";
                      setUniverse(u);
                      openStudioWith({ ...sv.spec, universe: u }, sv.name);
                    }}
                  >
                    <b>{sv.name}</b>
                    <small>
                      <span className={s.savedTag}>{sv.spec.universe === "equity" ? "Stocks" : "Apps"}</span> {describeSpec(sv.spec)}
                    </small>
                  </button>
                  <button type="button" className={s.iconX} aria-label={`Delete ${sv.name}`} onClick={() => deleteSaved(sv.id)}>
                    <Trash2 size={14} aria-hidden />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Sheet: Thesis presets */}
        <Sheet open={picker === "thesis"} onClose={() => setPicker(null)} title="Start with a thesis">
          <div className={s.pickerList}>
            {presetsFor(universe).map((p) => (
              <button key={p.id} type="button" className={s.pickerRow} onClick={() => openStudioWith({ ...p.spec, universe }, p.label)}>
                <span>
                  <b>{p.label}</b>
                  <small>{describeSpec(p.spec)}</small>
                </span>
                <ArrowRight size={15} aria-hidden />
              </button>
            ))}
          </div>
        </Sheet>

        {/* Sheet: Factor picker */}
        <Sheet open={picker === "factor"} onClose={() => setPicker(null)} title="Start with a fundamental factor">
          <div className={s.pickerList}>
            {factorsFor(universe).map((f) => (
              <button
                key={f.id}
                type="button"
                className={s.pickerRow}
                onClick={() =>
                  openStudioWith(
                    {
                      universe,
                      name: f.label,
                      factors: [{ id: f.id, weight: 100 }],
                      topN: 6,
                      cap: 0.25,
                      weighting: "score",
                      cadence: "monthly",
                      minVolume30d: 1_000_000,
                      minMcap: 0,
                      requireRevenue: false,
                    },
                    f.label,
                  )
                }
              >
                <span>
                  <b>{f.label}</b>
                  <small>{f.description}</small>
                </span>
                <span className={s.pickerSrc}>{f.source}</span>
              </button>
            ))}
          </div>
        </Sheet>
      </div>
    );
  }

  // ---- STAGE 2: Glider Studio (Compact inline parameter bar + 2-column chart/holdings & Invest rail) ----
  const chartTest = data?.stats
    ? {
        ret: data.stats.ret,
        sol: data.stats.sol,
        ew: data.stats.ew,
        maxDrawdown: data.stats.maxDrawdown,
        avgTurnover: data.stats.avgTurnover,
        from: data.stats.from,
        months: data.stats.rebalances,
      }
    : null;
  const liveFrom = data && data.series.length > 0 ? data.series[data.series.length - 1].t + 86_400_000 : Number.MAX_SAFE_INTEGER;
  const volLabel = VOLS.find((v) => v.value === spec.minVolume30d)?.label ?? "$1M";
  const mcaps = MCAPS[activeUniverse];
  const mcapLabel = mcaps.find((m) => m.value === spec.minMcap)?.label ?? "Any";
  const isEquity = activeUniverse === "equity";
  const wtLabel = spec.weighting === "equal" ? "Equal" : spec.weighting === "mcap" ? "MCap" : "Score";
  const cadLabel = spec.cadence === "weekly" ? "Weekly" : spec.cadence === "quarterly" ? "Quarterly" : "Monthly";
  const networkFee = ((holdings.length * TX_LAMPORTS + holdings.length * NEW_ACCOUNT_LAMPORTS) / LAMPORTS) * effectiveSolPrice;

  return (
    <div className={`wrap ${s.page}`}>
      <div className={s.studioTop}>
        <button
          type="button"
          className={s.backBtn}
          onClick={() => {
            setStage("start");
            if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "instant" });
          }}
        >
          <ArrowLeft size={15} aria-hidden /> Starters
        </button>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Strategy name"
          className={s.studioTitle}
        />
        <UniverseSwitch value={activeUniverse} onChange={switchUniverse} compact />
        {data && (
          <span className={s.studioMeta}>
            {data.eligibleNow} eligible · {data.snapshot}
          </span>
        )}
        <button type="button" className={s.savePill} onClick={saveCurrent}>
          <Bookmark size={14} aria-hidden /> Save
        </button>
      </div>

      {/* Glider / TradingView-clean inline parameter pill bar */}
      <div className={`card ${s.pillBar}`} ref={menuRoot}>
        <div className={s.pillGroup}>
          <span className={s.barTag}>Factors</span>
          {spec.factors.map((f) => {
            const meta = FACTOR_BY_ID.get(f.id);
            const share = Math.round((f.weight / totalFactorWeight) * 100);
            const isOpen = openMenu === `f:${f.id}`;
            return (
              <div key={f.id} className={s.pillAnchor}>
                <button
                  type="button"
                  className={s.factorPill}
                  data-open={isOpen}
                  onClick={() => setOpenMenu(isOpen ? null : `f:${f.id}`)}
                >
                  <span>{meta?.short ?? f.id}</span>
                  <b>{share}%</b>
                  <ChevronDown size={13} aria-hidden />
                </button>
                {isOpen && (
                  <div className={`popover ${s.paramPop}`}>
                    <div className={s.popHead}>
                      <b>{meta?.label}</b>
                      <small>{meta?.source}</small>
                    </div>
                    <p className={s.popDesc}>{meta?.description}</p>
                    {spec.factors.length > 1 && (
                      <div className={s.popSlider}>
                        <div className={s.popSliderRow}>
                          <span>Weight</span>
                          <b className="num">{share}%</b>
                        </div>
                        <input
                          type="range"
                          min={10}
                          max={100}
                          step={5}
                          value={f.weight}
                          onChange={(e) => setFactorWeight(f.id, Number(e.target.value))}
                          className={s.slider}
                        />
                      </div>
                    )}
                    {spec.factors.length > 1 && (
                      <button type="button" className={s.popRemove} onClick={() => removeFactor(f.id)}>
                        <X size={13} aria-hidden /> Remove factor
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {spec.factors.length < 4 && (
            <div className={s.pillAnchor}>
              <button
                type="button"
                className={s.addPill}
                data-open={openMenu === "add"}
                onClick={() => setOpenMenu(openMenu === "add" ? null : "add")}
              >
                <Plus size={13} aria-hidden /> Add factor
              </button>
              {openMenu === "add" && (
                <div className={`popover ${s.addPop}`}>
                  {availableFactors.map((f) => (
                    <button key={f.id} type="button" className={s.addPopItem} onClick={() => addFactor(f.id)}>
                      <b>{f.label}</b>
                      <small>{f.source}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <span className={s.barSep} aria-hidden />

        <div className={s.pillGroup}>
          <span className={s.barTag}>Rules</span>

          {/* Top N */}
          <div className={s.pillAnchor}>
            <button type="button" className={s.rulePill} data-open={openMenu === "topN"} onClick={() => setOpenMenu(openMenu === "topN" ? null : "topN")}>
              Top <b>{spec.topN}</b> <ChevronDown size={12} aria-hidden />
            </button>
            {openMenu === "topN" && (
              <div className={`popover ${s.optPop}`}>
                {TOP_NS.map((n) => (
                  <button key={n} type="button" className={s.optItem} data-on={spec.topN === n} onClick={() => { setSpec((c) => ({ ...c, topN: n })); setOpenMenu(null); }}>
                    Top {n} tokens
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Cap */}
          <div className={s.pillAnchor}>
            <button type="button" className={s.rulePill} data-open={openMenu === "cap"} onClick={() => setOpenMenu(openMenu === "cap" ? null : "cap")}>
              Cap <b>{Math.round(spec.cap * 100)}%</b> <ChevronDown size={12} aria-hidden />
            </button>
            {openMenu === "cap" && (
              <div className={`popover ${s.optPop}`}>
                {CAPS.map((cap) => (
                  <button key={cap} type="button" className={s.optItem} data-on={spec.cap === cap} onClick={() => { setSpec((c) => ({ ...c, cap })); setOpenMenu(null); }}>
                    {Math.round(cap * 100)}% max per token
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Weighting */}
          <div className={s.pillAnchor}>
            <button type="button" className={s.rulePill} data-open={openMenu === "wt"} onClick={() => setOpenMenu(openMenu === "wt" ? null : "wt")}>
              <span><b>{wtLabel}</b>-weighted</span> <ChevronDown size={12} aria-hidden />
            </button>
            {openMenu === "wt" && (
              <div className={`popover ${s.optPop}`}>
                {(
                  [
                    { id: "score", label: "Score-weighted" },
                    { id: "equal", label: "Equal-weighted" },
                    { id: "mcap", label: "Market-cap weighted" },
                  ] as { id: WeightingMode; label: string }[]
                ).map((w) => (
                  <button key={w.id} type="button" className={s.optItem} data-on={spec.weighting === w.id} onClick={() => { setSpec((c) => ({ ...c, weighting: w.id })); setOpenMenu(null); }}>
                    {w.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Cadence */}
          <div className={s.pillAnchor}>
            <button type="button" className={s.rulePill} data-open={openMenu === "cad"} onClick={() => setOpenMenu(openMenu === "cad" ? null : "cad")}>
              <b>{cadLabel}</b> <ChevronDown size={12} aria-hidden />
            </button>
            {openMenu === "cad" && (
              <div className={`popover ${s.optPop}`}>
                {(["weekly", "monthly", "quarterly"] as BuilderCadence[]).map((cad) => (
                  <button key={cad} type="button" className={s.optItem} data-on={spec.cadence === cad} onClick={() => { setSpec((c) => ({ ...c, cadence: cad })); setOpenMenu(null); }}>
                    {cad[0].toUpperCase() + cad.slice(1)} rebalance
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Min Vol */}
          <div className={s.pillAnchor}>
            <button type="button" className={s.rulePill} data-open={openMenu === "vol"} onClick={() => setOpenMenu(openMenu === "vol" ? null : "vol")}>
              Vol ≥ <b>{volLabel}</b> <ChevronDown size={12} aria-hidden />
            </button>
            {openMenu === "vol" && (
              <div className={`popover ${s.optPop}`}>
                {VOLS.map((v) => (
                  <button key={v.value} type="button" className={s.optItem} data-on={spec.minVolume30d === v.value} onClick={() => { setSpec((c) => ({ ...c, minVolume30d: v.value })); setOpenMenu(null); }}>
                    {v.label}+ 30d daily vol
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Min MCap */}
          <div className={s.pillAnchor}>
            <button type="button" className={s.rulePill} data-open={openMenu === "mcap"} onClick={() => setOpenMenu(openMenu === "mcap" ? null : "mcap")}>
              MCap <b>{mcapLabel}</b> <ChevronDown size={12} aria-hidden />
            </button>
            {openMenu === "mcap" && (
              <div className={`popover ${s.optPop}`}>
                {mcaps.map((m) => (
                  <button key={m.value} type="button" className={s.optItem} data-on={spec.minMcap === m.value} onClick={() => { setSpec((c) => ({ ...c, minMcap: m.value })); setOpenMenu(null); }}>
                    {m.value === 0 ? "Any market cap" : `${m.label}+ market cap`}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Positive Revenue toggle */}
          <button
            type="button"
            className={s.revToggle}
            data-on={spec.requireRevenue}
            aria-pressed={spec.requireRevenue}
            onClick={() => setSpec((c) => ({ ...c, requireRevenue: !c.requireRevenue }))}
          >
            Rev &gt; $0
          </button>
        </div>

        {loading && <Loader2 size={14} className={s.barSpin} aria-hidden />}
      </div>

      {/* Glider 2-column Studio: Main (Chart + Allocation) & Sticky Right Invest Rail */}
      <div className={s.studioGrid}>
        <div className={s.studioMain}>
          {btError ? (
            <div className={`card ${s.msgCard}`} role="alert">{btError}</div>
          ) : data?.note ? (
            <div className={`card ${s.msgCard}`}>{data.note}</div>
          ) : data && data.series.length >= 2 ? (
            <div className={`card ${s.chartCard}`}>
              <BasketChart series={data.series} name={name.trim() || "Your strategy"} liveFrom={liveFrom} test={chartTest} />
            </div>
          ) : (
            <div className={`card ${s.msgCard}`}>Running point-in-time backtest…</div>
          )}

          <section className={`card ${s.constCard}`} aria-label="Target allocation">
            <div className={s.constHead}>
              <h2>Target allocation</h2>
              <span className="small dim num">
                {holdings.length} holding{holdings.length === 1 ? "" : "s"} · {data?.eligibleNow ?? 0} eligible
              </span>
            </div>

            {holdings.length === 0 ? (
              <p className="small dim">No {isEquity ? "tokenized stocks" : "Solana app tokens"} currently pass all filters. Relax the volume or market cap floor above.</p>
            ) : (
              <>
                <div className={s.allocBar} role="img" aria-label="Target allocation">
                  {holdings.map((h, i) => (
                    <i key={h.mint} style={{ flexGrow: h.weight, background: SHADES[i % SHADES.length] }} title={`${h.symbol} ${weightPct(h.weight)}`} />
                  ))}
                  {solOverflow > 0.005 && <i style={{ flexGrow: solOverflow, background: "var(--line)" }} title={`SOL ${weightPct(solOverflow)}`} />}
                </div>
                <div className={s.tableWrap}>
                  <table className={`ledger-table ${s.table}`}>
                    <thead>
                      <tr>
                        <th scope="col">Asset</th>
                        <th scope="col">Signal</th>
                        <th scope="col">Price</th>
                        <th scope="col">Weight</th>
                      </tr>
                    </thead>
                    <tbody>
                      {holdings.map((h, i) => (
                        <tr key={h.mint}>
                          <td>
                            <span className="ledger-token">
                              <TokenAvatar src={h.image} symbol={h.symbol} name={h.name} size={26} />
                              <span>
                                <b>{h.name}</b>
                                <small className="num">{h.symbol}</small>
                              </span>
                            </span>
                          </td>
                          <td className={s.receipt}>{h.receipt}</td>
                          <td>{fmtPrice(h.price)}</td>
                          <td>
                            <span className={s.wtCell}>
                              <i className={s.hueDot} style={{ background: SHADES[i % SHADES.length] }} aria-hidden />
                              <b>{weightPct(h.weight)}</b>
                            </span>
                          </td>
                        </tr>
                      ))}
                      {solOverflow > 0.005 && (
                        <tr>
                          <td>
                            <span className="ledger-token">
                              <span className={s.solDot} aria-hidden>S</span>
                              <span>
                                <b>SOL (overflow)</b>
                                <small className="num">SOL</small>
                              </span>
                            </span>
                          </td>
                          <td className={s.receipt}>Above {Math.round(spec.cap * 100)}% cap</td>
                          <td>{fmtPrice(effectiveSolPrice)}</td>
                          <td>
                            <span className={s.wtCell}>
                              <i className={s.hueDot} style={{ background: "var(--line)" }} aria-hidden />
                              <b>{weightPct(solOverflow)}</b>
                            </span>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            <p className={s.formulaFine}>
              {data?.summary ?? describeSpec(spec)} Net of {((data?.cost ?? 0.0048) * 100).toFixed(2)}% Jupiter swap cost; delisted tokens go
              to zero.
              {isEquity &&
                " Tokenized stock history starts Oct 2025 (short window — do not extrapolate); corporate market cap uses xStock price × SEC-reported common shares."}{" "}
              <a href={COINGECKO_API} target="_blank" rel="noreferrer" className={s.inlineLink}>
                Data by CoinGecko API
              </a>{" "}
              and{" "}
              {isEquity ? (
                <a href={SEC_EDGAR} target="_blank" rel="noreferrer" className={s.inlineLink}>
                  SEC EDGAR
                </a>
              ) : (
                <a href={DEFILLAMA} target="_blank" rel="noreferrer" className={s.inlineLink}>
                  DefiLlama
                </a>
              )}
              .
            </p>
          </section>
        </div>

        {/* Sticky Glider Right Trade Rail */}
        <aside className={s.studioRail} aria-label="Invest">
          <div className={`card ${s.tradeCard}`}>
            {run ? (
              (() => {
                const done = run.legs.filter((l) => typeof run.state[l.key] === "object").length;
                const finished = done === run.legs.length;
                return (
                  <div className={s.runWrap}>
                    <div className={s.constHead}>
                      <h2>Investing {usd(run.total)}</h2>
                      {finished ? (
                        <button type="button" className="btn sm" onClick={() => setRun(null)}>Done</button>
                      ) : (
                        <span className="small dim num">{done}/{run.legs.length}</span>
                      )}
                    </div>
                    <ul className="run-list">
                      {run.legs.map((l) => {
                        const st = run.state[l.key];
                        const ok = typeof st === "object" && st.ok;
                        const failed = typeof st === "object" && !st.ok;
                        return (
                          <li key={l.key} className={s.runRow}>
                            <span className={ok ? "run-ok" : failed ? "run-err" : "run-wait"} aria-hidden>
                              {ok ? <Check size={12} strokeWidth={2.5} /> : failed ? "!" : null}
                            </span>
                            {ok ? (
                              <a href={`https://solscan.io/tx/${st.signature}`} target="_blank" rel="noreferrer" className={s.tx}>
                                {l.label} <ArrowUpRight size={12} aria-hidden />
                              </a>
                            ) : (
                              <span title={failed ? st.error : undefined}>
                                <b>{l.label}</b>
                                {failed && <small className="dim"> · {st.error}</small>}
                              </span>
                            )}
                            {failed && (
                              <button type="button" className={s.textBtn} onClick={() => void retry(l.key)}>
                                Retry
                              </button>
                            )}
                            <span className="run-v">{usd(l.usd)}</span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })()
            ) : pendingFund ? (
              <div className={s.runWrap}>
                <div className={s.constHead}>
                  <h2>Deposit {fmtDeposit(pendingFund.needSol, pendingFund.needUsdc)}</h2>
                  <button type="button" className={s.textBtn} onClick={() => setPendingFund(null)} disabled={pendingFund.status === "confirming"}>
                    Cancel
                  </button>
                </div>
                <p className="small dim">Covers {usd(pendingFund.amount)} + network fees. Swaps execute automatically once confirmed.</p>
                {pendingFund.status === "signing" || pendingFund.status === "confirming" ? (
                  <div className={s.fundBusy}>
                    <Loader2 size={15} className={s.spin} aria-hidden />
                    <span>{pendingFund.status === "signing" ? `Approve in ${pendingFund.busyWallet ?? "wallet"}…` : "Confirming deposit…"}</span>
                  </div>
                ) : !pendingFund.manual && installedWallets.length > 0 ? (
                  <div className={s.fundStack}>
                    {installedWallets.map((w) => (
                      <button key={w.name} type="button" className={s.ctaDark} onClick={() => void triggerWalletDeposit(pendingFund, w.name)}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={w.icon} alt="" width={18} height={18} />
                        Deposit with {w.name}
                      </button>
                    ))}
                    <button type="button" className={s.textBtn} onClick={() => setPendingFund((c) => (c ? { ...c, manual: true, status: "waiting" } : null))}>
                      Send from another wallet
                    </button>
                  </div>
                ) : (
                  <div className={s.fundStack}>
                    <button
                      type="button"
                      className={s.addrBox}
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(pendingFund.signer.owner);
                          setCopiedAddr(true);
                          setTimeout(() => setCopiedAddr(false), 1500);
                          toast.success("Address copied");
                        } catch {
                          toast.error("Couldn't copy address");
                        }
                      }}
                    >
                      <span className="num">{shortAddr(pendingFund.signer.owner)}</span>
                      <span className={s.copyTag}>
                        {copiedAddr ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                        {copiedAddr ? "Copied" : "Copy"}
                      </span>
                    </button>
                    <span className="small dim">Waiting for deposit… buys automatically on arrival.</span>
                  </div>
                )}
                {pendingFund.error && <div className={s.alert} role="alert">{pendingFund.error}</div>}
              </div>
            ) : (
              <>
                <div className={s.tradeRow}>
                  <span className="lbl">Pay</span>
                  <div className="seg" role="radiogroup" aria-label="Pay with">
                    {(["SOL", "USDC"] as const).map((c) => (
                      <button key={c} type="button" role="radio" aria-checked={pay === c} className={pay === c ? "on" : ""} onClick={() => setPay(c)}>
                        {c}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="trade-amount" htmlFor="build-amt">
                  <span>$</span>
                  <input
                    id="build-amt"
                    inputMode="decimal"
                    autoComplete="off"
                    value={draft}
                    onChange={(e) => {
                      const t = e.target.value.replace(/[^0-9.]/g, "");
                      setDraft(t);
                      const n = parseFloat(t);
                      if (isFinite(n) && n >= 1) setAmount(Math.floor(n * 100) / 100);
                    }}
                    onBlur={() => setAmt(parseFloat(draft) || 1)}
                    aria-label="Amount in US dollars"
                  />
                </label>

                <div className={s.chips}>
                  {AMOUNTS.map((a) => (
                    <button key={a} type="button" className={amount === a ? s.chipOn : ""} onClick={() => setAmt(a)}>
                      ${a}
                    </button>
                  ))}
                </div>

                {holdings.length > 0 && (
                  <ul className={s.splitList}>
                    {holdings.map((h) => (
                      <li key={h.mint}>
                        <TokenAvatar src={h.image} symbol={h.symbol} name={h.name} size={18} />
                        <span>{h.symbol}</span>
                        <span className="dim">{weightPct(h.weight)}</span>
                        <span className={s.splitV}>{usd(amount * h.weight)}</span>
                      </li>
                    ))}
                  </ul>
                )}

                <div className={s.fees}>
                  <div className="trade-row"><span>Network fee</span><span>~{usd(networkFee)}</span></div>
                  <div className="trade-row"><span>Platform fee</span><span>$0.00</span></div>
                  <div className="trade-row"><span>Router</span><span>Jupiter Ultra</span></div>
                </div>

                {isEquity && (
                  <div className={s.notice} role="note">
                    <b>Non-U.S. persons only · Token-2022 controls</b>
                    <p>
                      Holds BackedFi xStocks (Regulation S). Not offered or available to U.S. persons or restricted jurisdictions. Mints retain
                      issuer freeze authority, permanent delegate, and pause controls.
                    </p>
                  </div>
                )}

                <button type="button" className={s.ctaDark} onClick={invest} disabled={holdings.length === 0 || loading || !amountValid}>
                  {activeAddress ? `Invest ${usd(amount)}` : `Sign in & invest ${usd(amount)}`}
                </button>
                {(tradeErr || (draft.trim() !== "" && !amountValid)) && (
                  <div className={s.alert} role="alert">
                    {tradeErr ?? "Enter at least $1.00."}
                  </div>
                )}
                <p className="trade-fine">Non-custodial swaps directly to your account.</p>
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function UniverseSwitch({ value, onChange, compact }: { value: BasketUniverse; onChange: (u: BasketUniverse) => void; compact?: boolean }) {
  return (
    <div className={`seg ${compact ? s.segCompact : s.segEntry}`} role="radiogroup" aria-label="Asset universe">
      {UNIVERSES.map((u) => (
        <button key={u.id} type="button" role="radio" aria-checked={value === u.id} className={value === u.id ? "on" : ""} onClick={() => onChange(u.id)}>
          {u.label}
        </button>
      ))}
    </div>
  );
}
