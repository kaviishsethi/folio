import Link from "next/link";
import { Glyph } from "@/components/Glyph";
import { YourBaskets } from "@/components/YourBaskets";
import { getLive, allTokens } from "@/server/live";
import { pct } from "@/lib/format";


export default async function Home() {
  const live = await getLive();
  const ret30 = (s: { t: number; v: number }[]) => {
    const end = s[s.length - 1];
    const start = s.find((p) => p.t >= end.t - 30 * 86_400_000) ?? s[0];
    return end.v / start.v - 1;
  };
  return (
    <div className="screen">
      <div className="wm">receipts<i>.</i></div>
      <p className="lead">Crypto baskets built on fundamentals. Each one is tested in public.</p>
      <YourBaskets baskets={live.baskets.map((b) => ({ id: b.id, name: b.name, month: b.month }))} meta={allTokens()} />
      <div className="p list-h">
        <span className="lbl">Baskets</span>
        <span className="lbl">30d</span>
      </div>
      <div className="p">
        {live.baskets.map((b) => {
          const r = ret30(b.series);
          return (
            <Link key={b.id} href={`/b/${b.id}`} className="row">
              <Glyph id={b.id} tint={b.tint} ink={b.ink} />
              <div>
                <b>{b.name}</b>
                <small>{b.subtitle}</small>
              </div>
              <span className={`r ${r >= 0 ? "up" : "dn"}`}>{pct(r)}</span>
            </Link>
          );
        })}
        <Link href="/proof" className="row proof-row">
          <span className="gl ink-gl" aria-hidden>✓</span>
          <div>
            <b>Proof</b>
            <small>Every basket against SOL, wins and losses</small>
          </div>
          <span className="r">→</span>
        </Link>
      </div>
      <div className="foot home-foot">
        <span>
          Data: <a href="https://www.coingecko.com" target="_blank" rel="noreferrer">CoinGecko</a>, <a href="https://defillama.com" target="_blank" rel="noreferrer">DefiLlama</a>
        </span>
        <Link href="/proof">How it works ↗</Link>
      </div>
    </div>
  );
}
