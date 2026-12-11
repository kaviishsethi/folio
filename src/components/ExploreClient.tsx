"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Cover } from "./Cover";
import { DotCanvas } from "./DotCanvas";
import { Sparkline } from "./LineChart";
import { heroScene } from "@/lib/dots";
import { pct, shortDate } from "@/lib/format";
import type { BasketUniverse } from "@/engine/types";
import s from "./ExploreClient.module.css";

export type ExploreBasket = {
  id: string;
  name: string;
  subtitle: string;
  kind: "fundamental" | "strategy";
  group: "signal" | "sector" | undefined;
  universe?: BasketUniverse;
  days: number; // the window `ret`, `solRet` and `spark` cover
  ret: number | null;
  solRet: number | null;
  spark: number[];
};

type Filter = { label: string; test: (b: ExploreBasket) => boolean };

// Themes cut across baskets, so they are explicit id lists rather than a field on the basket.
const ids = (...list: string[]) => (b: ExploreBasket) => list.includes(b.id);
const FUNDAMENTAL_FILTERS: Filter[] = [
  { label: "Solana apps", test: (b) => b.universe !== "equity" },
  { label: "Tokenized stocks", test: (b) => b.universe === "equity" },
  { label: "Earnings", test: ids("money-makers", "fee-yield", "holder-yield", "stock-money-makers", "stock-earnings") },
  { label: "Growth", test: ids("rising-fast", "most-used", "stock-growth") },
  { label: "Size", test: ids("revenue-leaders", "fee-leaders") },
];
const STRATEGY_FILTERS: Filter[] = [
  { label: "Signals", test: (b) => b.group !== "sector" },
  { label: "Sectors", test: (b) => b.group === "sector" },
];

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const count = (n: number) => WORDS[n] ?? String(n);

/** "62.4 pts ahead of SOL" over the same window. */
function versusSol(ret: number | null, sol: number | null) {
  if (ret == null || sol == null) return null;
  const pts = (ret - sol) * 100;
  return `${Math.abs(pts).toFixed(1)} pts ${pts >= 0 ? "ahead of" : "behind"} SOL`;
}

const CG_API = (
  <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
    Data by CoinGecko API
  </a>
);

const byReturn = (a: ExploreBasket, b: ExploreBasket) => (b.ret ?? -Infinity) - (a.ret ?? -Infinity);

export function ExploreClient({ baskets, snapshot }: { baskets: ExploreBasket[]; snapshot: string }) {
  const fundamentals = baskets.filter((b) => b.kind === "fundamental").sort(byReturn);
  const strategies = baskets.filter((b) => b.kind === "strategy").sort(byReturn);
  const lead = fundamentals.find((b) => b.ret != null) ?? fundamentals[0];
  const rated = fundamentals.filter((b) => b.ret != null && b.solRet != null);
  const beat = rated.filter((b) => b.ret! > b.solRet!).length;
  const sol = rated[0]?.solRet ?? null;

  return (
    <div className={`wrap ${s.page}`}>
      <section className={s.hero}>
        <div>
          <div className="lbl">
            {count(fundamentals.length)} baskets · picked fresh on the 1st of every month
          </div>
          <h1 className={s.title}>Baskets of Solana apps or tokenized stocks.</h1>
          <p className={s.lead}>Check the rule, see which tokens qualified and compare the results with SOL. You choose whether to rebalance automatically.</p>
          <div className={s.ctas}>
            {lead && (
              <Link href={`/b/${lead.id}`} className="btn ink">
                See {lead.name}
              </Link>
            )}
            <Link href="/build" className="btn">
              Build your own
            </Link>
          </div>
          {rated.length > 0 && sol != null && (
            <p className={s.proof}>
              <b>
                {beat} of {rated.length}
              </b>{" "}
              backtests beat SOL in the year through {shortDate(snapshot)}{" "}
              <span className="dim">
                · SOL {sol >= 0 ? "rose" : "fell"} {Math.abs(sol * 100).toFixed(1)}%
              </span>
            </p>
          )}
        </div>
        <DotCanvas field={heroScene} className={`dots ${s.art}`} label="Dot drawing: a bare sun in a dense halo with rays, clouds, a ridge and horizon bands" />
      </section>

      <Section
        title="Monthly baskets"
        rows={fundamentals}
        filters={FUNDAMENTAL_FILTERS}
        window="Last 12 months"
        sort="1Y return"
        note={
          <>
            Backtests after swap costs over the last 12 months. The dotted line in each sparkline is where the year started.
            Tokenized-stock backtests start Oct 2025. {CG_API},{" "}
            <a href="https://defillama.com" target="_blank" rel="noreferrer">
              DefiLlama
            </a>
            , and{" "}
            <a href="https://www.sec.gov/edgar/searchedgar/companysearch" target="_blank" rel="noreferrer">
              SEC EDGAR
            </a>
            .
          </>
        }
      />
      {strategies.length === 0 ? (
        <p className="lbl">Live strategies are unavailable. Monthly backtests run through {shortDate(snapshot)}.</p>
      ) : (
        <Section
          title="Live strategies"
          rows={strategies}
          filters={STRATEGY_FILTERS}
          window="Last 30 days"
          sort="30-day return"
          note={
            <>
              Live CoinGecko signals, re-picked every 15 minutes. Returns are today&apos;s mix over the last 30 days, not a point-in-time backtest.{" "}
              {CG_API}.
            </>
          }
        />
      )}
    </div>
  );
}

function Section({ title, rows, filters, window, sort, note }: { title: string; rows: ExploreBasket[]; filters: Filter[]; window: string; sort: string; note: ReactNode }) {
  const [on, setOn] = useState<string | null>(null);
  const active = filters.find((f) => f.label === on);
  const shown = active ? rows.filter(active.test) : rows;
  const tabs = filters.filter((f) => rows.some(f.test));
  return (
    <section className={s.section} aria-label={title}>
      <h2 className={s.h2}>{title}</h2>
      <div className={s.bar}>
        <div className="chips" role="group" aria-label={`Filter ${title.toLowerCase()}`}>
          <button type="button" className="chip" aria-pressed={!active} onClick={() => setOn(null)}>
            All {rows.length}
          </button>
          {tabs.map((f) => (
            <button key={f.label} type="button" className="chip" aria-pressed={active === f} onClick={() => setOn(active === f ? null : f.label)}>
              {f.label}
            </button>
          ))}
        </div>
        <div className={`lbl ${s.cols}`}>
          <span>{window}</span>
          <span>{sort} ↓</span>
        </div>
      </div>
      <div className={s.rows}>
        {shown.map((b, i) => (
          <BasketRow key={b.id} b={b} eager={i < 4} />
        ))}
      </div>
      <p className={`lbl ${s.note}`}>{note}</p>
    </section>
  );
}

function BasketRow({ b, eager }: { b: ExploreBasket; eager: boolean }) {
  const vs = versusSol(b.ret, b.solRet);
  return (
    <Link href={`/b/${b.id}`} className={s.row}>
      <Cover id={b.id} kind={b.kind} eager={eager} />
      <span className={s.text}>
        <span className={s.name}>{b.name}</span>
        <span className={s.sub}>{b.subtitle}</span>
      </span>
      <Sparkline points={b.spark} className={s.spark} />
      <span className={s.ret}>
        <span className={s.rv}>{b.ret == null ? "—" : pct(b.ret)}</span>
        <span className={s.vs}>{b.ret == null ? "Incomplete history" : (vs ?? "")}</span>
      </span>
    </Link>
  );
}
