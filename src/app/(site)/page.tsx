import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { monthYear } from "@/lib/format";
import { retWindow } from "@/lib/rebalance-plan";
import { BASKETS } from "@/engine/baskets";
import { getLive } from "@/server/live";
import { BacktestChart } from "@/components/landing/BacktestChart";
import { LandingTokenIcon } from "@/components/landing/LandingTokenIcon";
import styles from "@/components/landing/landing.module.css";

const COUNT_WORDS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
const countWord = (n: number) => COUNT_WORDS[n] ?? String(n);
const SHARE_DESCRIPTION = `${countWord(BASKETS.length)} rules-based Solana baskets, each holding either Solana app tokens (DefiLlama) or tokenized stocks (SEC EDGAR), never both, priced with CoinGecko API data and re-picked every month.`;

export const metadata: Metadata = {
  title: "folio · Rules-based Solana token baskets",
  description:
    "Non-custodial Solana baskets of either app tokens, ranked on DefiLlama revenue and fees, or tokenized stocks, ranked on SEC EDGAR filings, never mixed. Priced with CoinGecko API data, re-picked monthly, rebalanced through Jupiter on your schedule.",
  openGraph: {
    title: "folio · Rules-based Solana token baskets",
    description: SHARE_DESCRIPTION,
    images: ["/covers/dots/money-makers.jpg"],
  },
  twitter: {
    card: "summary_large_image",
    title: "folio · Rules-based Solana token baskets",
    description: SHARE_DESCRIPTION,
    images: ["/covers/dots/money-makers.jpg"],
  },
};

function fmtSignedPct(value: number): string {
  const abs = Math.abs(value).toFixed(1);
  return value >= 0 ? `+${abs}%` : `−${abs}%`;
}

function fmtSignedPts(value: number): string {
  const abs = Math.abs(value).toFixed(1);
  return value >= 0 ? `+${abs} pts vs SOL` : `−${abs} pts vs SOL`;
}

function fmtUsd(value: number): string {
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtMonthDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

export default async function LandingPage() {
  // Same source as the app (backtest plus live days), so figures here match Explore and detail.
  const live = await getLive();
  const swapCostPct = (live.cost * 100).toFixed(2);

  const basketSummaries = live.baskets
    .filter((b) => b.kind === "fundamental" && b.series.length > 1)
    .map((b) => {
      const first = b.series[0];
      const last = b.series[b.series.length - 1];
      const sol = b.series.map((p) => ({ t: p.t, v: p.sol ?? NaN }));
      const r1 = retWindow(b.series, 365, true);
      const solR1 = sol.length === b.series.length ? retWindow(sol, 365, true) : null;
      const yr1 = r1 == null ? null : r1 * 100;
      const solYr1 = solR1 == null ? null : solR1 * 100;
      // Series start at $1 less the entry swap cost, so $100 in is simply v × 100.
      const usd = (v: number) => v * 100;
      return {
        id: b.id,
        name: b.name,
        subtitle: b.subtitle,
        from: isoDay(first.t),
        to: isoDay(last.t),
        rebalanceDate: b.month,
        yr1,
        solYr1,
        spreadPts: yr1 != null && solYr1 != null ? yr1 - solYr1 : null,
        endUsd: usd(last.v),
        solEndUsd: usd(last.sol ?? NaN),
        navUsd: b.series.map((p) => usd(p.v)),
        solUsd: b.series.map((p) => usd(p.sol ?? NaN)),
        holdings: b.rows.map((r) => ({ id: r.id, symbol: r.symbol, name: r.name, image: r.image, weight: r.weight, receipt: r.receipt })),
        cover: `/covers/dots/${b.id}.jpg`,
      };
    });

  const moneyMakers =
    basketSummaries.find((b) => b.id === "money-makers") ?? basketSummaries[0];
  if (!moneyMakers) {
    return (
      <main className={styles.page}>
        <section className={styles.section}>
          <div className={styles.wrap}>
            <h1 className={styles.heroTitle}>Solana token baskets picked by revenue.</h1>
            <p className={styles.heroLead}>Live basket data is refreshing. Open the app to compare strategies.</p>
            <div className={styles.actions}>
              <Link href="/explore" className={styles.btnPrimary}>Compare the baskets</Link>
              <Link href="/build" className={styles.btnSecondary}>Build your own</Link>
            </div>
          </div>
        </section>
      </main>
    );
  }
  const otherBaskets = basketSummaries
    .filter((b) => b.id !== moneyMakers.id)
    .sort((a, b) => (b.yr1 ?? -Infinity) - (a.yr1 ?? -Infinity));
  // The mosaic is a fixed 7-tile, 2-row grid: lead + 6. Stock Money Makers always gets a tile so tokenized stocks
  // are always shown, in slot 5 when it would otherwise fall off the end.
  const mosaicOthers = otherBaskets.slice(0, 6);
  const stockLead = otherBaskets.find((b) => b.id === "stock-money-makers");
  if (stockLead && !mosaicOthers.includes(stockLead)) {
    mosaicOthers.splice(4, 1, stockLead);
  }

  const rated = basketSummaries.filter((b) => b.yr1 != null && b.solYr1 != null);
  const beatSolCount = rated.filter((b) => b.yr1! > b.solYr1!).length;
  const solYr1Pct = rated[0]?.solYr1 ?? moneyMakers.solYr1;

  return (
    <main className={styles.page}>
      {/* 1. Hero */}
      <section className={styles.hero} id="hero" data-enter="">
        <div className={`${styles.wrap} ${styles.heroWrap}`}>
          <div className={styles.heroTop}>
            <h1 className={styles.heroTitle} data-enter-item="1">
              Solana token baskets picked by revenue.
            </h1>
            <div className={styles.heroRight} data-enter-item="2">
              <p className={styles.heroLead}>
                Each basket is one public rule on Solana apps (DefiLlama) or tokenized stocks (SEC EDGAR),
                never mixed, priced with CoinGecko data and re-picked on the 1st of every month. Over the last 12 months,{" "}
                <span className={styles.figure}>
                  {beatSolCount} of {rated.length}
                </span>{" "}
                beat SOL.
              </p>
              <div className={styles.actions}>
                <Link href="/explore" className={styles.btnPrimary}>
                  Compare the baskets
                </Link>
                <Link href="/build" className={styles.btnSecondary}>
                  Build your own
                </Link>
              </div>
            </div>
          </div>

          <div className={styles.heroVisual} data-enter-item="3">
            <div className={styles.mosaic}>
              {[moneyMakers, ...mosaicOthers].map((basket, i) => (
                <Link
                  key={basket.id}
                  href={`/b/${basket.id}`}
                  className={i === 0 ? `${styles.tile} ${styles.tileLead}` : styles.tile}
                >
                  <Image
                    src={basket.cover}
                    alt=""
                    fill
                    priority={i < 3}
                    sizes={i === 0 ? "(max-width: 1024px) 100vw, 540px" : "(max-width: 1024px) 50vw, 270px"}
                    className={styles.tileImg}
                  />
                  <span className={styles.tileLabel}>
                    <span className={styles.tileRow}>
                      <span className={styles.tileName}>{basket.name}</span>
                      <span className={styles.tileRet}>{basket.yr1 == null ? "New" : fmtSignedPct(basket.yr1)}</span>
                    </span>
                    <span className={`${styles.tileRow} ${styles.tileMeta}`}>
                      <span className={styles.tokenStack} aria-label="Current holdings">
                        {basket.holdings.map((t) => (
                          <LandingTokenIcon key={t.id} src={t.image} symbol={t.symbol} name={t.name} size={18} />
                        ))}
                      </span>
                      <span className={styles.tileVs}>{basket.spreadPts == null ? "Under 1Y" : fmtSignedPts(basket.spreadPts)}</span>
                    </span>
                  </span>
                </Link>
              ))}
            </div>
            <p className={styles.mosaicNote}>
              12-month backtest returns to {fmtMonthDate(moneyMakers.to)}, after {swapCostPct}% swap
              cost per trade. SOL returned {solYr1Pct == null ? "—" : fmtSignedPct(solYr1Pct)}.
            </p>
          </div>
        </div>
      </section>

      {/* 2. How it works + Money Makers holdings ledger */}
      <section className={styles.section} id="how-it-works">
        <div className={styles.wrap}>
          <div className={styles.sectionHead}>
            <h2 className={styles.sectionTitle}>How each basket runs</h2>
            <p className={styles.sectionLead}>
              On the 1st of every month the rule ranks Solana tokens and picks six. Auto-rebalance
              then keeps your wallet at these weights, checking daily, weekly or monthly as you
              choose.
            </p>
          </div>

          <div className={styles.receiptPanel}>
            <div className={styles.receiptHead}>
              <h3 className={styles.subHeading}>
                Money Makers picks for {fmtMonthDate(moneyMakers.rebalanceDate)}
              </h3>
              <span className={styles.receiptMeta}>
                Top 6 by annualized 30-day revenue per $100 of market cap · 25% cap
              </span>
            </div>
            <ul className={styles.receiptList}>
              {moneyMakers.holdings.map((h) => {
                const weightPct = (h.weight * 100).toFixed(1);
                const barWidth = Math.min(100, (h.weight / 0.25) * 100);
                return (
                  <li key={h.id} className={styles.receiptRow}>
                    <span className={styles.receiptToken}>
                      <LandingTokenIcon
                        src={h.image}
                        symbol={h.symbol}
                        name={h.name}
                        size={24}
                        decorative
                      />
                      <span className={styles.receiptSymbol}>{h.symbol}</span>
                      <span className={styles.receiptName}>{h.name}</span>
                    </span>
                    <span className={styles.receiptMetric}>{h.receipt}</span>
                    <span className={styles.receiptBarTrack} aria-hidden="true">
                      <span
                        className={styles.receiptBarFill}
                        style={{ width: `${barWidth.toFixed(1)}%` }}
                      />
                    </span>
                    <span className={styles.receiptWeight}>{weightPct}%</span>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </section>

      {/* 4. Backtest chart: Money Makers vs SOL since May 2024 */}
      <section className={styles.section} id="backtest">
        <div className={styles.wrap}>
          <div className={styles.sectionHead}>
            <h2 className={styles.sectionTitle}>Money Makers vs SOL since {monthYear(moneyMakers.from)}</h2>
          </div>

          <div className={styles.chartCard}>
            <div className={styles.chartLegend}>
              <div className={styles.chartSeriesGroup}>
                <div className={styles.chartMetric}>
                  <span className={styles.chartSeriesName}>
                    <span className={styles.swatchBasket} aria-hidden="true" />
                    Money Makers backtest
                  </span>
                  <div className={styles.chartValueRow}>
                    <span className={styles.chartBigNum}>{fmtUsd(moneyMakers.endUsd)}</span>
                    <span className={styles.chartSubNum}>
                      {moneyMakers.yr1 == null ? "—" : fmtSignedPct(moneyMakers.yr1)} last 12m
                    </span>
                  </div>
                </div>

                <div className={styles.chartMetric}>
                  <span className={styles.chartSeriesName}>
                    <span className={styles.swatchSol} aria-hidden="true" />
                    SOL benchmark
                  </span>
                  <div className={styles.chartValueRow}>
                    <span className={styles.chartBigNum}>{fmtUsd(moneyMakers.solEndUsd)}</span>
                    <span className={styles.chartSubNum}>
                      {moneyMakers.solYr1 == null ? "—" : fmtSignedPct(moneyMakers.solYr1)} last 12m
                    </span>
                  </div>
                </div>
              </div>

              <span className={styles.chartRangeNote}>
                {fmtMonthDate(moneyMakers.from)} – {fmtMonthDate(moneyMakers.to)} · $100 start
              </span>
            </div>

            <BacktestChart
              series={{
                from: moneyMakers.from,
                to: moneyMakers.to,
                basketLabel: "Money Makers",
                solLabel: "SOL",
                basket: moneyMakers.navUsd,
                sol: moneyMakers.solUsd,
              }}
            />

            <div className={styles.chartCaveat}>
              Monthly backtest from DefiLlama revenue and CoinGecko prices, after {swapCostPct}% swap
              cost on every buy and rebalance.{" "}
              <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
                Data by CoinGecko API
              </a>{" "}
              and{" "}
              <a href="https://defillama.com" target="_blank" rel="noreferrer">
                DefiLlama
              </a>
              .
            </div>
          </div>
        </div>
      </section>

      {/* 5. Non-custodial ownership + custom builder */}
      <section className={styles.section} id="custody">
        <div className={styles.wrap}>
          <div className={styles.sectionHead}>
            <h2 className={styles.sectionTitle}>Non-custodial Solana wallets</h2>
            <p className={styles.sectionLead}>
              Tokens stay in your own Solana address. folio charges no platform fee and never holds
              your money.
            </p>
          </div>

          <div className={styles.custodyLayout}>
            <ul className={styles.custodyList}>
              <li className={styles.custodyItem}>
                <h3 className={styles.subHeading}>Wallet keys stay with you</h3>
                <p className={styles.custodyBody}>
                  Connect an existing Solana wallet or use an embedded wallet whose private key you
                  can export any time from the account menu.
                </p>
              </li>
              <li className={styles.custodyItem}>
                <h3 className={styles.subHeading}>Direct SPL token ownership</h3>
                <p className={styles.custodyBody}>
                  Every trade routes through Jupiter directly into SPL tokens held at your Solana
                  address, verifiable on Solscan.
                </p>
              </li>
              <li className={styles.custodyItem}>
                <h3 className={styles.subHeading}>Instant USDC exits, no lockups</h3>
                <p className={styles.custodyBody}>
                  Turn off auto-rebalance or sell back to USDC whenever you choose, with no
                  withdrawal queues or custody pools.
                </p>
              </li>
            </ul>

            <aside className={styles.diagramPanel}>
              <div className={styles.custodyDiagram} aria-hidden="true">
                <svg
                  viewBox="0 0 460 112"
                  fill="none"
                  className={styles.custodyDiagramSvg}
                >
                  {/* Node 1: Your wallet */}
                  <rect x="1" y="24" width="124" height="64" rx="8" fill="#ffffff" stroke="#0a0a0a" strokeWidth="1.25" />
                  <text x="15" y="51" fill="#0a0a0a" fontSize="13" fontWeight="600" fontFamily="var(--font-sans)">
                    Your wallet
                  </text>
                  <text x="15" y="70" fill="#555555" fontSize="11" fontFamily="var(--font-sans)">
                    USDC / SOL
                  </text>

                  {/* Connector 1 -> 2 */}
                  <line x1="125" y1="56" x2="167" y2="56" stroke="#0a0a0a" strokeWidth="1.25" />
                  <polygon points="167,52 174,56 167,60" fill="#0a0a0a" />

                  {/* Node 2: Jupiter router */}
                  <rect x="175" y="24" width="112" height="64" rx="8" fill="#f4f4f4" stroke="#e6e6e6" strokeWidth="1.25" />
                  <circle cx="192" cy="46" r="4" fill="#1f3dff" />
                  <text x="202" y="50" fill="#0a0a0a" fontSize="13" fontWeight="600" fontFamily="var(--font-sans)">
                    Jupiter
                  </text>
                  <text x="188" y="70" fill="#555555" fontSize="11" fontFamily="var(--font-sans)">
                    Direct swaps
                  </text>

                  {/* Connector 2 -> 3 */}
                  <line x1="287" y1="56" x2="327" y2="56" stroke="#1f3dff" strokeWidth="1.5" />
                  <polygon points="327,52 334,56 327,60" fill="#1f3dff" />

                  {/* Node 3: 6 SPL tokens */}
                  <rect x="335" y="24" width="124" height="64" rx="8" fill="#ffffff" stroke="#0a0a0a" strokeWidth="1.25" />
                  <text x="349" y="51" fill="#0a0a0a" fontSize="13" fontWeight="600" fontFamily="var(--font-sans)">
                    6 SPL tokens
                  </text>
                  <text x="349" y="70" fill="#555555" fontSize="11" fontFamily="var(--font-sans)">
                    In your address
                  </text>
                </svg>
              </div>

            </aside>
          </div>
        </div>
      </section>

      {/* 6. Closing CTA (full-bleed surface band) */}
      <section className={styles.closingSection} id="start">
        <div className={styles.wrap}>
          <div className={styles.closingGrid}>
            <div className={styles.closingContent}>
              <h2 className={styles.sectionTitle}>Pick a basket</h2>
              <p className={styles.closingLead}>
                See all {basketSummaries.length} side by side, Solana app baskets and tokenized-stock baskets, with
                this month&apos;s holdings and the rule behind each.
              </p>
              <div className={styles.actions}>
                <Link href="/explore" className={styles.btnPrimary}>
                  Compare the baskets
                </Link>
                <Link href="/build" className={styles.textLink}>
                  or build your own
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
