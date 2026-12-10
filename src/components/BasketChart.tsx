"use client";
import { useState } from "react";
import { pct, shortDate, usd } from "@/lib/format";
import { LineChart } from "./LineChart";
import s from "./Chart.module.css";

type Point = { t: number; v: number; sol?: number };
type BacktestStats = { ret: number; sol: number; maxDrawdown: number; avgTurnover: number; from: string };

const DAY = 86_400_000;
const RANGES = [
  { label: "1M", days: 30 },
  { label: "1Y", days: 365 },
  { label: "All", days: Infinity },
] as const;
type Range = (typeof RANGES)[number]["label"];

/**
 * Growth of $100 over 1M, 1Y or All. "All" starts from the series' own $1 basis (so the first day's swap
 * cost shows); shorter ranges rebase to $100 at their first day, the same window retWindow() reports.
 * A range shows only when the series covers it; with one range there are no chips.
 */
export function BasketChart({
  series,
  name,
  liveFrom,
  isLiveStrategy = false,
  test = null,
}: {
  series: Point[];
  name: string;
  liveFrom: number;
  isLiveStrategy?: boolean;
  test?: BacktestStats | null;
}) {
  const span = series.length > 1 ? series[series.length - 1].t - series[0].t : 0;
  const covered = RANGES.filter((r) => (r.days === Infinity ? span > 380 * DAY : span >= (r.days - 14) * DAY));
  const ranges = covered.length > 0 ? covered : RANGES.slice(-1);
  const [picked, setPicked] = useState<Range>("All");
  const range = ranges.some((r) => r.label === picked) ? picked : ranges[ranges.length - 1].label;

  // The React Compiler memoises this; no manual useMemo needed.
  const view = (() => {
    const days = RANGES.find((r) => r.label === range)!.days;
    const end = series[series.length - 1]?.t ?? 0;
    const pts = days === Infinity ? series : series.filter((p) => p.t >= end - days * DAY);
    if (pts.length < 2) return null;
    const all = days === Infinity;
    const baseV = all ? 1 : pts[0].v;
    const hasSol = pts.every((p) => p.sol != null && p.sol > 0);
    const baseSol = all ? 1 : (pts[0].sol ?? 1);
    return {
      t: pts.map((p) => p.t),
      a: pts.map((p) => (100 * p.v) / baseV),
      b: hasSol ? pts.map((p) => (100 * p.sol!) / baseSol) : null,
      from: pts[0].t,
    };
  })();

  if (!view) return <div className={s.empty}>Not enough history to chart yet.</div>;

  const last = view.a[view.a.length - 1];
  const solLast = view.b ? view.b[view.b.length - 1] : null;
  const live = !isLiveStrategy && liveFrom > view.from && liveFrom <= view.t[view.t.length - 1];
  const lead = isLiveStrategy ? `$100 in today's mix on ${shortDate(view.from)} would be` : `$100 put in on ${shortDate(view.from)} is now`;

  return (
    <div className={s.growth}>
      <div className={s.fig}>
        <div className={s.figLbl}>{lead}</div>
        <div className={s.figVal}>{usd(last)}</div>
        <div className={s.figSub}>
          <b>{pct(last / 100 - 1)}</b>
          {solLast != null && (
            <span>
              <span className={s.long}> · the same $100 in SOL is {usd(solLast)} ({pct(solLast / 100 - 1)})</span>
              <span className={s.short}> · SOL {usd(solLast)} ({pct(solLast / 100 - 1)})</span>
            </span>
          )}
        </div>
      </div>
      {ranges.length > 1 && (
        <div className={`chips ${s.chips}`} role="group" aria-label="Chart range">
          {ranges.map((r) => (
            <button key={r.label} type="button" className="chip range" aria-pressed={r.label === range} onClick={() => setPicked(r.label)}>
              {r.label}
            </button>
          ))}
        </div>
      )}
      <div className={s.plot}>
        <LineChart
          t={view.t}
          a={view.a}
          b={view.b}
          base={100}
          la={name}
          label={`Growth of $100 since ${shortDate(view.from)}: ${name} ${usd(last)}${solLast != null ? `, SOL ${usd(solLast)}` : ""}.`}
        />
      </div>
      <div className={s.legend}>
        <span>
          <i className={s.swA} />
          <span className={s.long}>{name}</span>
          <span className={s.short}>Basket</span>
        </span>
        {view.b && (
          <span>
            <i className={s.swB} />
            SOL
          </span>
        )}
        <span className={s.opt}>
          <i className={s.swBase} />
          $100 start
        </span>
        <span className={`${s.note} ${s.opt}`}>
          {isLiveStrategy
            ? "Today's mix over the window, not a point-in-time backtest. Hover for any day."
            : live
              ? `Backtest after swap costs, live since ${shortDate(liveFrom)}. Hover for any day.`
              : "Backtest after swap costs. Hover for any day."}
        </span>
      </div>
      {test && (
        <dl className={s.stats} style={{ gridColumn: "1 / -1" }}>
          <div>
            <dt>Since {shortDate(test.from)}</dt>
            <dd>{pct(test.ret)}</dd>
          </div>
          <div>
            <dt>SOL, same time</dt>
            <dd>{pct(test.sol)}</dd>
          </div>
          <div>
            <dt>Worst drop</dt>
            <dd>{pct(test.maxDrawdown)}</dd>
          </div>
          <div>
            <dt>Changes per rebalance</dt>
            <dd>{Math.round(test.avgTurnover * 100)}%</dd>
          </div>
        </dl>
      )}
    </div>
  );
}
