"use client";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  ChevronDown,
  Coins,
  DollarSign,
  Loader2,
  Plus,
  Trash2,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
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
import { StandaloneTrade } from "./TradePanel";
import { usd, weightPct } from "@/lib/format";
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
  solPrice: number | null;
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
const STORAGE_KEY = "folio:v1:custom-strategies";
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

function subscribeSaved(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(STORAGE_KEY, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(STORAGE_KEY, notify);
  };
}

function readSaved() {
  try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
}

function parseSaved(raw: string | null): SavedStrategy[] {
  try {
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

export function BuilderClient() {
  // Stage: "start" = Glider 3-card thesis/factor/blank entry; "studio" = Glider live studio.
  const [stage, setStage] = useState<"start" | "studio">("start");
  const [picker, setPicker] = useState<"thesis" | "factor" | null>(null);
  const [universe, setUniverse] = useState<BasketUniverse>("protocol");

  const [spec, setSpec] = useState<BuilderSpec>(BUILDER_PRESETS[0].spec);
  const [name, setName] = useState(BUILDER_PRESETS[0].label);
  const saved = parseSaved(useSyncExternalStore(subscribeSaved, readSaved, () => null));
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const menuRoot = useRef<HTMLDivElement>(null);

  const [response, setResponse] = useState<{ spec: BuilderSpec; data?: BacktestResponse; error?: string } | null>(null);
  // A previous result becomes unusable as soon as a control changes, including on request failure.
  const data = response?.spec === spec ? response.data : null;
  const [locked, setLocked] = useState(false);
  const loading = stage === "studio" && response?.spec !== spec;
  const btError = response?.spec === spec ? response.error : null;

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
            setResponse({ spec, data: j });
          }
        })
        .catch((e: Error) => {
          if (!ac.signal.aborted) {
            setResponse({ spec, error: e.message });
          }
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [stage, spec]);

  const openStudioWith = (nextSpec: BuilderSpec, nextName: string) => {
    setSpec({ ...nextSpec });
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
    const entry: SavedStrategy = { id: cleanName, name: cleanName, spec: { ...spec, name: cleanName } };
    const next = [entry, ...saved.filter((x) => x.name !== cleanName)].slice(0, 8);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new Event(STORAGE_KEY));
      toast.success(`Saved "${cleanName}"`);
    } catch {
      toast.error("Couldn't save locally");
    }
  };

  const deleteSaved = (id: string) => {
    const next = saved.filter((x) => x.id !== id);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new Event(STORAGE_KEY));
    } catch { toast.error("Could not remove saved strategy."); }
  };

  const holdings = data?.holdings ?? [];
  const solOverflow = data?.sol ?? 0;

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
  const volLabel = VOLS.find((v) => v.value === spec.minVolume30d)?.label ?? "$1M";
  const mcaps = MCAPS[activeUniverse];
  const mcapLabel = mcaps.find((m) => m.value === spec.minMcap)?.label ?? "Any";
  const isEquity = activeUniverse === "equity";
  const wtLabel = spec.weighting === "equal" ? "Equal" : spec.weighting === "mcap" ? "MCap" : "Score";
  const cadLabel = spec.cadence === "weekly" ? "Weekly" : spec.cadence === "quarterly" ? "Quarterly" : "Monthly";

  return (
    <div className={`wrap ${s.page}`}>
      <div className={s.studioTop} inert={locked}>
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
      <div className={`card ${s.pillBar}`} ref={menuRoot} inert={locked}>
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
              <BasketChart series={data.series} name={name.trim() || "Your strategy"} test={chartTest} />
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
              <p className="small dim">{!data ? "Waiting for a valid backtest." : <>No {isEquity ? "tokenized stocks" : "Solana app tokens"} currently pass all filters. Relax the volume or market cap floor above.</>}</p>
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
                          <td>{fmtPrice(data?.solPrice ?? null)}</td>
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

        <aside className={s.studioRail} aria-label="Invest">
          {data && !loading && !btError && holdings.length > 0 ? (
            <StandaloneTrade
              cost={data.cost}
              onLock={setLocked}
              view={{
                id: `custom:${JSON.stringify(data.spec)}`, custom: true, name: name.trim() || "Custom strategy",
                kind: "fundamental", month: data.snapshot, universe: activeUniverse, rows: holdings, out: [], sol: solOverflow,
              }}
            />
          ) : (
            <p className={`card ${s.msgCard}`} role="status">
              {btError ? "Trading is unavailable until the backtest succeeds." : loading || !data ? "Checking the allocation…" : "No eligible tokens to buy."}
            </p>
          )}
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
