"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { RULES } from "@/engine/rules";
import type { BasketView } from "@/server/live";
import type { TokenMeta } from "@/data/schema";
import { BasketChart } from "./BasketChart";
import { Cover } from "./Cover";
import { DotCanvas } from "./DotCanvas";
import { TokenAvatar } from "./TokenAvatar";
import { TradePanel } from "./TradePanel";
import { useBasketAccount } from "./useBasketAccount";
import { picksScene } from "@/lib/dots";
import { pct, usd, monthYear, shortDate } from "@/lib/format";
import { SOL_MINT, retWindow } from "@/lib/rebalance-plan";
import s from "./BasketDetail.module.css";

type Meta = Record<string, TokenMeta>;
type MethodMeta = { cost: number; universe: number; equityUniverse?: number; equitySecUniverse?: number; snapshot: string };
type Props = { view: BasketView; forward: React.ReactNode; meta: Meta; method: MethodMeta };

export function BasketScreen({ view, forward, meta, method }: Props) {
  const account = useBasketAccount(view, meta);
  const { byMint, lines, owned, priced } = account;
  const heldUsd = (mint: string) => priced ? lines.find(l => l.mint === mint)?.value ?? 0 : null;
  const fundamental = view.kind === "fundamental";
  const isEquity = view.universe === "equity" || Boolean(view.hasEquities);
  const category = fundamental ? "Fundamentals" : view.group === "sector" ? "Sector" : "Live signal";
  const tokenCount = `${view.rows.length} token${view.rows.length === 1 ? "" : "s"}`;
  const cadence = fundamental ? "rebalanced on the 1st" : "re-picked every 15 minutes";
  const nextPick = fundamental ? nextMonthStart(view.month) : null;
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
            {view.subtitle}. Holds up to {RULES.topN} tokens, weighted by score with a {RULES.cap * 100}% cap.
          </p>
          <div className={s.growth}>
            <BasketChart series={view.series} name={view.name} isLiveStrategy={!fundamental} />
            {forward}
          </div>
        </div>

        <aside className={s.aside} aria-label="Trade" ref={tradeRef}>
          <TradePanel view={view} cost={method.cost} account={account} />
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
                cheaper). SEC EDGAR 10-K/10-Q XBRL figures are used only from their filed date, with no intraday filing time available. Corporate market cap is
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
        <p className="lbl">Tokens stay in your wallet · swaps via Jupiter</p>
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
    note: last.sol != null && last.ew != null ? `SOL ${pct(last.sol - 1)} · Equal weight ${pct(last.ew - 1)}` : "After swap costs",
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
  return [
    { label: "Last 30 days", value: r == null ? "—" : pct(r), note: r == null ? "Incomplete history" : "Today’s mix at past prices" },
    { label: "SOL, same days", value: rs == null ? "—" : pct(rs), note: r != null && rs != null ? `Mix is ${pts(r - rs)}` : "Incomplete history" },
    { label: "Holdings", value: String(view.rows.length + (view.sol > 0.005 ? 1 : 0)), note: `None above ${RULES.cap * 100}%` },
    { label: "Picks refresh", value: "15 min", note: view.source },
  ];
}
