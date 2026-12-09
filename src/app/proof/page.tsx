import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { ProofChart } from "@/components/ProofChart";
import { RULES } from "@/engine/rules";
import { STRATEGIES } from "@/engine/strategies";
import { BRAND } from "@/lib/brand";
import { getLive } from "@/server/live";
import { monthYear, pct, shortDate } from "@/lib/format";
import s from "@/components/Proof.module.css";

export const metadata: Metadata = { title: `Proof · ${BRAND.title}` };

export default async function Proof() {
  const live = await getLive();
  const fundamental = live.baskets.filter((b): b is typeof b & { test: NonNullable<typeof b.test> } => b.kind === "fundamental" && b.test != null);
  const ranked = [...fundamental].sort((a, b) => b.test.ret - b.test.sol - (a.test.ret - a.test.sol));
  return (
    <div className={`wrap ${s.page}`}>
      <header className={s.head}>
        <span className="lbl">Methodology</span>
        <h1>Track record</h1>
        <p>Every fundamental basket vs. SOL and the equal-weight mix, wins and losses included.</p>
      </header>

      <section aria-labelledby="tracks-h" className={s.section}>
        <h2 id="tracks-h" className={s.h2}>Tracks</h2>
        <div className={s.grid2}>
          <article className={`card ${s.track}`}>
            <div className={s.trackH}>
              <span className="badge pos">Backtested</span>
              <span className="mono small muted">{fundamental.length} baskets · monthly</span>
            </div>
            <h3>Fundamentals</h3>
            <p>Monthly picks from revenue, growth, and holder data. Point-in-time backtested.</p>
            <ul className={s.chips}>
              {fundamental.map((b) => (
                <li key={b.id}>
                  <a href={`#${b.id}`} className="pill">{b.name}</a>
                </li>
              ))}
            </ul>
          </article>
          <article className={`card ${s.track}`}>
            <div className={s.trackH}>
              <span className="badge cobalt">
                <span className="live-dot" aria-hidden /> Live
              </span>
              <span className="mono small muted">{STRATEGIES.length} strategies · 15m</span>
            </div>
            <h3>Live strategies</h3>
            <p>CoinGecko &amp; GeckoTerminal signals refreshed every 15m with onchain DEX liquidity checks. Not backtested.</p>
            <ul className={s.chips}>
              {STRATEGIES.map((d) => (
                <li key={d.id}>
                  <Link href={`/b/${d.id}`} className="pill">{d.name}</Link>
                </li>
              ))}
            </ul>
          </article>
        </div>
      </section>

      <section aria-labelledby="live-h" className={s.section}>
        <div className={s.sectionH}>
          <h2 id="live-h" className={s.h2}>Live since {shortDate(live.since)}</h2>
          <span className="small muted">Fundamental baskets</span>
        </div>
        <div className="table-scroll">
          <table className={`screener-table ${s.board}`}>
            <thead>
              <tr>
                <th scope="col">Basket</th>
                <th scope="col">Return</th>
                <th scope="col">SOL</th>
                <th scope="col">Mix</th>
              </tr>
            </thead>
            <tbody>
              {fundamental.map((b) => (
                <tr key={b.id}>
                  <th scope="row">
                    <Link href={`/b/${b.id}`} className={s.boardName}>
                      <Image src={`/covers/${b.id}.jpg`} alt="" width={40} height={25} className={s.thumb} />
                      {b.name}
                    </Link>
                  </th>
                  {b.live ? (
                    <>
                      <td className={b.live.basket >= 0 ? "up" : "dn"}>{pct(b.live.basket)}</td>
                      <td>{pct(b.live.sol)}</td>
                      <td>{pct(b.live.ew)}</td>
                    </>
                  ) : (
                    <td colSpan={3} className="dim">starts tomorrow</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={s.fine}>Picks lock on the 1st of each month, net of backtest swap cost.</p>
      </section>

      <section aria-labelledby="test-h" className={s.section}>
        <div className={s.sectionH}>
          <h2 id="test-h" className={s.h2}>Backtest</h2>
          <span className="small muted">Ranked by return over SOL</span>
        </div>
        {ranked.map((b) => {
          const beat = b.test.ret > b.test.sol;
          return (
            <article key={b.id} id={b.id} className={`card ${s.panel}`}>
              <div className={s.panelMain}>
                <div className={s.panelH}>
                  <Image src={`/covers/${b.id}.jpg`} alt="" width={48} height={30} className={s.thumb} />
                  <h3>{b.name}</h3>
                  <span className={`badge ${beat ? "pos" : "neg"} ${s.verdict}`}>{beat ? "Beat SOL" : "Lost to SOL"}</span>
                </div>
                <p className={s.formula}>{b.sentence}</p>
                <ProofChart points={live.tests[b.id]} name={b.name} />
              </div>
              <aside className={s.panelSide}>
                <dl className={s.stats}>
                  <div>
                    <dt>Since {monthYear(b.test.from)}</dt>
                    <dd className={b.test.ret >= 0 ? "up" : "dn"}>{pct(b.test.ret, 0)}</dd>
                  </div>
                  <div><dt>SOL</dt><dd>{pct(b.test.sol, 0)}</dd></div>
                  <div><dt>Mix</dt><dd>{pct(b.test.ew, 0)}</dd></div>
                  <div><dt>Worst drop</dt><dd>{pct(b.test.maxDrawdown, 0)}</dd></div>
                </dl>
                <p className={s.fine}>
                  Beat {Math.round(b.test.beatRandom * 100)}% of {b.test.randomRuns} random baskets.
                </p>
              </aside>
            </article>
          );
        })}
      </section>

      <section aria-labelledby="method-h" className={s.section}>
        <h2 id="method-h" className={s.h2}>Method</h2>
        <div className={s.grid2}>
          <div className={`card ${s.method}`}>
            <h3>Rules</h3>
            <p>
              Universe: {live.universe} Solana app tokens (≥50% Solana revenue on DefiLlama, Solana mint on CoinGecko, delisted included).
              Monthly on the 1st: filter for ${(RULES.minVolume30d / 1e6).toFixed(0)}M+ 30d daily volume and 90d history, hold the top {RULES.topN} score-weighted
              (max {RULES.cap * 100}% each), and charge {(live.cost * 100).toFixed(2)}% per swap (75th-percentile Jupiter round-trip). Delisted tokens go to zero.
            </p>
            <p>Benchmarks: SOL buy-and-hold and an equal-weighted mix of all qualifying tokens.</p>
          </div>
          <div className={`card ${s.method}`}>
            <h3>Limits</h3>
            <p>
              DefiLlama backfills historical revenue when adding protocols, CoinGecko volume includes CEXs, and holder counts include dust wallets.
            </p>
            <p>
              Dropped after review: <b>Shrinkers</b> (supply recounts, not burns) and <b>Crowd Favorites</b> (no vote history). Money Makers uses market cap, not FDV.
              Live strategies are not backtested.
            </p>
          </div>
        </div>
      </section>

      <p className={`${s.fine} ${s.attr}`}>
        <a href="https://www.coingecko.com" target="_blank" rel="noreferrer">CoinGecko</a> ·{" "}
        <a href="https://defillama.com" target="_blank" rel="noreferrer">DefiLlama</a> · snapshot {live.snapshot}
      </p>
    </div>
  );
}
