import Link from "next/link";
import type { Metadata } from "next";
import { Glyph } from "@/components/Glyph";
import { ProofChart } from "@/components/ProofChart";
import { RULES } from "@/engine/rules";
import { getLive } from "@/server/live";
import { monthYear, pct, shortDate } from "@/lib/format";

export const metadata: Metadata = { title: "Proof · receipts." };

export default async function Proof() {
  const live = await getLive();
  const ranked = [...live.baskets].sort((a, b) => b.test.ret - b.test.sol - (a.test.ret - a.test.sol));
  return (
    <div className="screen proof">
      <div className="back-row">
        <Link href="/" className="back" aria-label="Back to baskets">←</Link>
      </div>
      <div className="p">
        <h1>Proof</h1>
        <p className="lead flush">Every basket against SOL and against all Solana app tokens. Losing baskets stay on this page.</p>
      </div>

      <section className="p" aria-labelledby="live-h">
        <h2 id="live-h" className="lbl sec">Live since {shortDate(live.since)}</h2>
        <table className="board">
          <thead>
            <tr>
              <th scope="col"><span className="sr">Basket</span></th>
              <th scope="col">Return</th>
              <th scope="col">SOL</th>
              <th scope="col">Mix</th>
            </tr>
          </thead>
          <tbody>
            {live.baskets.map((b) => (
              <tr key={b.id}>
                <th scope="row">{b.name}</th>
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
        <p className="fine left">Picks are frozen on the 1st of each month and never recomputed. Same swap cost as the backtest.</p>
      </section>

      <section className="p" aria-labelledby="test-h">
        <h2 id="test-h" className="lbl sec">Backtest</h2>
        {ranked.map((b) => {
          const beat = b.test.ret > b.test.sol;
          return (
            <article key={b.id} id={b.id} className="panel">
              <div className="panel-h">
                <Glyph id={b.id} tint={b.tint} ink={b.ink} size={28} />
                <h3>{b.name}</h3>
                <span className={`verdict ${beat ? "win" : "loss"}`}>{beat ? "Beat SOL" : "Lost to SOL"}</span>
              </div>
              <p className="formula">{b.sentence}</p>
              <ProofChart points={live.tests[b.id]} name={b.name} />
              <dl className="stats mono">
                <div><dt>Since {monthYear(b.test.from)}</dt><dd className={b.test.ret >= 0 ? "up" : "dn"}>{pct(b.test.ret, 0)}</dd></div>
                <div><dt>SOL</dt><dd>{pct(b.test.sol, 0)}</dd></div>
                <div><dt>Mix</dt><dd>{pct(b.test.ew, 0)}</dd></div>
                <div><dt>Worst drop</dt><dd>{pct(b.test.maxDrawdown, 0)}</dd></div>
              </dl>
              <p className="fine left">
                Beat {Math.round(b.test.beatRandom * 100)}% of {b.test.randomRuns} random baskets built with the same rules. Starts when six tokens first qualify.
              </p>
            </article>
          );
        })}
      </section>

      <section className="p" aria-labelledby="method-h">
        <h2 id="method-h" className="lbl sec">Method</h2>
        <p className="method">
          The universe is every token whose app earns at least half its revenue on Solana (DefiLlama) and that CoinGecko lists with a Solana
          mint: {live.universe} tokens in all, delisted ones included. On the 1st of each month, each basket ranks the tokens
          that pass a liquidity floor (${(RULES.minVolume30d / 1e6).toFixed(0)}M average daily volume over 30 days, 90 days of price history)
          using only data published before that day, holds the top {RULES.topN} weighted by their score with at most{" "}
          {RULES.cap * 100}% each, and pays {(live.cost * 100).toFixed(2)}% on every dollar it swaps, the 75th-percentile round-trip cost
          measured on Jupiter today. A delisted token with no price for 30 days counts as zero. The benchmarks are SOL held from day one and an
          equal-weighted mix of every token that passes the floor, rebalanced monthly at the same cost. Known limits: DefiLlama backfills revenue
          when it adds an app, so the test sees some revenue earlier than anyone could have; CoinGecko volume includes centralised exchanges; and
          holder counts include dust wallets.
        </p>
        <p className="method">
          Cut after data checks: <b>Shrinkers</b> (CoinGecko supply recounts, not burns, drove most of its picks) and <b>Crowd Favorites</b>{" "}
          (votes have no history to test). Money Makers divides by market cap because fully diluted value cannot be rebuilt for past dates.
        </p>
      </section>

      <div className="foot attr">
        <span>
          Prices, market caps, volume and holders: <a href="https://www.coingecko.com" target="_blank" rel="noreferrer">CoinGecko</a> ·
          revenue: <a href="https://defillama.com" target="_blank" rel="noreferrer">DefiLlama</a> · data {live.snapshot}
        </span>
      </div>
    </div>
  );
}
