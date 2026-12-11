import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { pct, shortDate, usd, weightPct } from "@/lib/format";
import { retWindow } from "@/lib/rebalance-plan";
import { RULES } from "@/engine/rules";
import { monthlyBaskets, type BasketView } from "@/server/live";
import { BacktestChart } from "@/components/landing/BacktestChart";
import { BasketIllustration } from "@/components/landing/BasketIllustration";
import { BasketShelf } from "@/components/landing/BasketShelf";
import { LandingTokenIcon } from "@/components/landing/LandingTokenIcon";
import styles from "@/components/landing/landing.module.css";

const title = "folio · Rules-based Solana token baskets";
const description =
  "Compare baskets of Solana app tokens or tokenized stocks. See the rule, monthly picks and backtest for each basket. Hold the tokens in your own wallet.";
const images = ["/covers/dots/money-makers.jpg"];

export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, images },
  twitter: { card: "summary_large_image", title, description, images },
};

function TokenStack({ basket, size }: { basket: BasketView; size: number }) {
  return (
    <span className={styles.tokenStack}>
      {basket.rows.map((token) => (
        <LandingTokenIcon key={token.id} src={token.image} symbol={token.symbol} name={token.name} size={size} />
      ))}
    </span>
  );
}

function Actions() {
  return (
    <div className={styles.actions}>
      <Link href="/explore" className={styles.primary}>Explore baskets <ArrowRight size={17} aria-hidden /></Link>
      <Link href="/build" className={styles.secondary}>Build your own</Link>
    </div>
  );
}

function Hero({ example }: { example?: BasketView }) {
  return (
    <section className={styles.hero} id="hero" data-enter="">
      <div className={styles.heroPanel}>
        <h1 className={styles.heroTitle}>Rules-based baskets<br />on Solana.</h1>
        <figure className={styles.diagram}>
          <BasketIllustration />
          {example && (
            <>
              <div className={styles.rule}>
                <div><span className={styles.tag}>Selection rule</span>Revenue / market cap</div>
                <div><span className={styles.tag}>New picks</span>{example.cadence}</div>
              </div>
              <Link href={`/b/${example.id}`} className={styles.sample}>
                <span>{example.name} <ArrowUpRight size={17} aria-hidden /></span>
                <TokenStack basket={example} size={28} />
              </Link>
            </>
          )}
        </figure>
        <div className={styles.heroIntro}>
          <p>Choose a basket of Solana app tokens or tokenized&nbsp;stocks. One public rule picks up to {RULES.topN} tokens each month.</p>
          <Actions />
        </div>
      </div>
    </section>
  );
}

function Catalog({ baskets, cost, snapshot }: { baskets: BasketView[]; cost: string; snapshot: string }) {
  const ranked = baskets.map((basket) => {
    const benchmark = basket.series.map(({ t, sol }) => ({ t, v: sol ?? NaN }));
    const ret = retWindow(basket.series, 365, true);
    const sol = retWindow(benchmark, 365, true);
    const spread = ret != null && sol != null ? (ret - sol) * 100 : null;
    return { basket, ret, sol, spread };
  }).sort((a, b) => (b.ret ?? -Infinity) - (a.ret ?? -Infinity));
  const rated = ranked.filter(({ spread }) => spread != null);
  const beat = rated.filter(({ spread }) => spread != null && spread > 0).length;
  const sol = rated[0]?.sol;

  return (
    <section className={styles.section} id="baskets">
      <div className={styles.wrap}>
        <div className={styles.catalogHead}>
          <h2>Compare the baskets</h2>
          <p>
            {sol != null && `${beat} of ${rated.length} baskets beat SOL in the one-year backtest ending ${shortDate(snapshot)}. SOL returned ${pct(sol)}. `}
            Returns include a {cost} swap cost per trade.
          </p>
        </div>
        <BasketShelf>
          {ranked.map(({ basket, ret, spread }) => (
            <li key={basket.id}>
              <Link className={styles.basket} href={`/b/${basket.id}`}>
                <div className={styles.cover}>
                  <Image src={`/covers/dots/${basket.id}.jpg`} alt="" fill sizes="(max-width: 640px) 84vw, (max-width: 960px) 44vw, 400px" />
                </div>
                <h3>{basket.name}<ArrowUpRight size={20} aria-hidden /></h3>
                <p>{basket.subtitle}</p>
                <div className={styles.basketStats}>
                  <TokenStack basket={basket} size={23} />
                  <div>
                    <strong>{ret == null ? "Under 1Y" : pct(ret)}</strong>
                    {spread != null && <span>{spread >= 0 ? "+" : "−"}{Math.abs(spread).toFixed(1)} pts vs SOL</span>}
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </BasketShelf>
      </div>
    </section>
  );
}

function Picks({ basket }: { basket: BasketView }) {
  return (
    <section className={`${styles.section} ${styles.picks}`} id="how-it-works">
      <div className={`${styles.wrap} ${styles.split}`}>
        <div className={styles.story}>
          <h2>What gets into a basket?</h2>
          <p>{basket.name} ranks Solana apps by revenue per dollar of market cap. It converts the last 30 days of app revenue to a yearly rate.</p>
          <p>The basket holds up to {RULES.topN} qualifying tokens, with a {weightPct(RULES.cap)} limit per token. Any unallocated share stays in SOL.</p>
          <Link className={styles.textLink} href={`/b/${basket.id}`}>View {basket.name} <ArrowUpRight size={17} aria-hidden /></Link>
        </div>
        <div className={styles.ledger}>
          <div className={styles.ledgerHead}>
            <h3>{basket.name}</h3>
            <time dateTime={basket.month}>{shortDate(basket.month)}</time>
          </div>
          <ul aria-label="Monthly holdings and weights">
            {basket.rows.map((token) => (
              <li key={token.id}>
                <LandingTokenIcon src={token.image} symbol={token.symbol} size={32} decorative />
                <div>
                  <strong>{token.symbol}</strong> <span>{token.name !== token.symbol && token.name}</span>
                  <p>{token.receipt}</p>
                </div>
                <span className={styles.weight}>{(token.weight * 100).toFixed(1)}%</span>
              </li>
            ))}
            {basket.sol > 0 && <li>Unallocated SOL <span className={styles.weight}>{(basket.sol * 100).toFixed(1)}%</span></li>}
          </ul>
        </div>
      </div>
    </section>
  );
}

function Performance({ basket, cost }: { basket: BasketView; cost: string }) {
  const { series, name } = basket;
  const benchmark = series.flatMap(({ sol }) => sol != null && Number.isFinite(sol) ? [sol * 100] : []);
  if (series.length < 2 || benchmark.length !== series.length) {
    return <p className={styles.wrap} id="backtest">The {name} backtest is currently unavailable.</p>;
  }
  const from = new Date(series[0].t).toISOString().slice(0, 10);
  const to = new Date(series[series.length - 1].t).toISOString().slice(0, 10);
  // Both published series start at one dollar less the modeled entry cost.
  const values = series.map((p) => p.v * 100);

  return (
    <section className={styles.section} id="backtest">
      <div className={styles.wrap}>
        <div className={styles.chartHead}>
          <div>
            <h2>{name} vs SOL</h2>
            <p>Backtest of $100 from {shortDate(from)} to {shortDate(to)}</p>
          </div>
          <div className={styles.legend}>
            <div><span><i className={styles.swatchBasket} />{name}</span>{usd(values[values.length - 1])}</div>
            <div><span><i className={styles.swatchSol} />SOL</span>{usd(benchmark[benchmark.length - 1])}</div>
          </div>
        </div>
        <BacktestChart series={{ from, to, basketLabel: name, solLabel: "SOL", basket: values, sol: benchmark }} />
        <p className={styles.caveat}>Simulated using DefiLlama revenue and CoinGecko prices, with a {cost} swap cost on each purchase and rebalance.</p>
      </div>
    </section>
  );
}

export default function LandingPage() {
  const { baskets, cost, snapshot } = monthlyBaskets();
  const example = baskets.find((b) => b.id === "money-makers");
  const swapCost = `${(cost * 100).toFixed(2)}%`;

  return (
    <main className={styles.page}>
      <Hero example={example} />
      {baskets.length ? (
        <Catalog baskets={baskets} cost={swapCost} snapshot={snapshot} />
      ) : (
        <p id="baskets" className={styles.wrap}>Basket data is refreshing. <Link href="/explore">Check the app for updates.</Link></p>
      )}
      {example ? (
        <>
          <Picks basket={example} />
          <Performance basket={example} cost={swapCost} />
        </>
      ) : (
        <section className={styles.section} id="how-it-works">
          <div className={styles.wrap}>
            <h2>How the baskets work</h2>
            <p>Each month a public rule selects up to {RULES.topN} qualifying tokens.</p>
            <p id="backtest">Money Makers holdings and its backtest are currently unavailable.</p>
          </div>
        </section>
      )}
      <section className={styles.custody} id="custody">
        <div className={`${styles.wrap} ${styles.split}`}>
          <div className={styles.story}>
            <h2>You hold the tokens.</h2>
            <p>Connect your Solana wallet or create one in folio. Swaps go through Jupiter, and the tokens go straight to your address. There’s no folio platform fee.</p>
          </div>
          <div className={styles.faq}>
            <details open>
              <summary>Who controls the keys?</summary>
              <p>You do. If you create an embedded wallet in folio, you can export its private key from the account menu.</p>
            </details>
            <details>
              <summary>How do I rebalance?</summary>
              <p>Review the new picks each month and approve the trades yourself. With an embedded wallet, you can also turn on automatic rebalancing and switch it off at any time.</p>
            </details>
            <details>
              <summary>How do I sell?</summary>
              <p>Sell to USDC or SOL from your portfolio. Each swap depends on available liquidity and can settle separately.</p>
            </details>
          </div>
        </div>
      </section>
      <section className={styles.closing} id="start">
        <div className={styles.wrap}>
          <h2>Pick a basket</h2>
          <Actions />
        </div>
      </section>
    </main>
  );
}
