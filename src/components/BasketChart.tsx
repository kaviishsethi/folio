"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { pct, shortDate } from "@/lib/format";
import s from "./BasketDetail.module.css";

type Point = { t: number; v: number };
const ALL_RANGES = [
  { label: "7D", days: 7 },
  { label: "30D", days: 30 },
  { label: "90D", days: 90 },
  { label: "1Y", days: 365 },
  { label: "All", days: Infinity },
] as const;
const LIVE_RANGES = ALL_RANGES.slice(0, 2);
type RangeLabel = (typeof ALL_RANGES)[number]["label"];

const H = 210;
const PAD_T = 14;
const PAD_B = 22;
const PAD_R = 52;

/** Return for the chosen range, an area chart, and a scrub readout. Backtest vs live (or live current-mix) is marked honestly. */
export function BasketChart({ series, liveFrom, isLiveStrategy = false }: { series: Point[]; liveFrom: number; isLiveStrategy?: boolean }) {
  const ranges = isLiveStrategy ? LIVE_RANGES : ALL_RANGES;
  const [range, setRange] = useState<RangeLabel>("30D");
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState<number | null>(null); // measured width; the SVG draws once it is known
  const activeRange = ranges.some((r) => r.label === range) ? range : "30D";

  const pts = useMemo(() => {
    const days = ALL_RANGES.find((r) => r.label === activeRange)!.days;
    const end = series[series.length - 1]?.t ?? 0;
    return series.filter((p) => p.t > end - days * 86_400_000);
  }, [series, activeRange]);
  const hasPlot = pts.length >= 2;

  // Draw in real pixels so the stroke, ring and labels stay crisp at any width.
  useEffect(() => {
    const el = box.current;
    if (!el || !hasPlot) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasPlot]);

  const tabs = (
    <div className="seg" role="tablist" aria-label="Chart range">
      {ranges.map((r) => (
        <button key={r.label} role="tab" aria-selected={r.label === activeRange} className={r.label === activeRange ? "on" : ""} onClick={() => setRange(r.label)}>
          {r.label}
        </button>
      ))}
    </div>
  );

  const w = W ?? 0;
  const geom = useMemo(() => {
    if (pts.length < 2) return null;
    const plotW = Math.max(80, w - PAD_R);
    const base = pts[0].v;
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of pts) {
      if (p.v < lo) lo = p.v;
      if (p.v > hi) hi = p.v;
    }
    const span = hi - lo || 1;
    const x = (i: number) => (i / (pts.length - 1)) * plotW;
    const y = (v: number) => PAD_T + (1 - (v - lo) / span) * (H - PAD_T - PAD_B);
    const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
    const area = `${line}L${plotW},${H - PAD_B}L0,${H - PAD_B}Z`;
    const refs = [hi, (hi + lo) / 2, lo];
    const liveIdx = isLiveStrategy ? -1 : pts.findIndex((p) => p.t >= liveFrom);
    return { plotW, base, x, y, line, area, refs, liveIdx };
  }, [pts, w, isLiveStrategy, liveFrom]);

  if (!geom) {
    return (
      <div className={`card ${s.chartCard}`}>
        <div className={s.chartHead}>
          <span className="dim small">Not enough history</span>
          {tabs}
        </div>
      </div>
    );
  }

  const { plotW, base, x, y, line, area, refs, liveIdx } = geom;
  const shown = hover ?? pts.length - 1;
  const change = pts[shown].v / base - 1;
  const tag = isLiveStrategy
    ? "current mix"
    : hover == null && liveIdx > 0
      ? "backtest + live"
      : pts[shown].t < liveFrom
        ? "backtest"
        : "live";

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * w;
    const i = Math.round((px / plotW) * (pts.length - 1));
    setHover(Math.max(0, Math.min(pts.length - 1, i)));
  };

  return (
    <div className={`card ${s.chartCard}`}>
      <div className={s.chartHead}>
        <div>
          <div className={`${s.chartBig} ${change >= 0 ? "up" : "dn"}`}>{pct(change)}</div>
          <div className={`mono small dim ${s.chartSub}`} aria-live="polite">
            {hover == null ? activeRange : shortDate(pts[shown].t)} · {tag}
          </div>
        </div>
        {tabs}
      </div>
      <div ref={box} className={s.plot}>
        {W != null && (
        <svg
          width={w}
          height={H}
          viewBox={`0 0 ${w} ${H}`}
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={`${activeRange} change ${pct(pts[pts.length - 1].v / base - 1)}`}
        >
          <defs>
            <linearGradient id="bc-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#2355FF" stopOpacity="0.12" />
              <stop offset="1" stopColor="#2355FF" stopOpacity="0" />
            </linearGradient>
          </defs>
          {refs.map((v, i) => (
            <g key={i}>
              <line x1={0} x2={plotW} y1={y(v)} y2={y(v)} stroke="#0B0D12" strokeOpacity=".07" strokeDasharray="3 4" />
              <text x={w - 2} y={y(v) + 3.5} textAnchor="end" className={s.refLabel}>
                {pct(v / base - 1)}
              </text>
            </g>
          ))}
          {liveIdx > 0 && (
            <g>
              <line x1={x(liveIdx)} x2={x(liveIdx)} y1={PAD_T} y2={H - PAD_B} stroke="#0B0D12" strokeOpacity=".22" strokeDasharray="2 3" />
              {x(liveIdx) > plotW - 44 ? (
                <text x={x(liveIdx) - 6} y={H - 4} textAnchor="end" className={s.refLabel}>live since {shortDate(pts[liveIdx].t)}</text>
              ) : (
                <>
                  <text x={x(liveIdx) - 6} y={H - 4} textAnchor="end" className={s.refLabel}>backtest</text>
                  <text x={x(liveIdx) + 6} y={H - 4} className={s.refLabel}>live</text>
                </>
              )}
            </g>
          )}
          <path d={area} fill="url(#bc-fill)" />
          <path d={line} fill="none" stroke="#2355FF" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          {hover != null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} stroke="#0B0D12" strokeOpacity=".28" />
              <circle cx={x(hover)} cy={y(pts[hover].v)} r="9" fill="#2355FF" fillOpacity=".14" />
              <circle cx={x(hover)} cy={y(pts[hover].v)} r="4.5" fill="#fff" stroke="#2355FF" strokeWidth="2" />
            </g>
          )}
        </svg>
        )}
      </div>
    </div>
  );
}
