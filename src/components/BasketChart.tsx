"use client";
import { useMemo, useState } from "react";
import { pct, shortDate } from "@/lib/format";

type Point = { t: number; v: number };
const RANGES = [
  { label: "7D", days: 7 },
  { label: "30D", days: 30 },
  { label: "90D", days: 90 },
  { label: "1Y", days: 365 },
  { label: "All", days: Infinity },
] as const;

const W = 300;
const H = 64;

/** Return for the chosen range, a line, and a scrub readout. Test vs live is marked. */
export function BasketChart({ series, liveFrom }: { series: Point[]; liveFrom: number }) {
  const [range, setRange] = useState<(typeof RANGES)[number]["label"]>("30D");
  const [hover, setHover] = useState<number | null>(null);
  const pts = useMemo(() => {
    const days = RANGES.find((r) => r.label === range)!.days;
    const end = series[series.length - 1]?.t ?? 0;
    return series.filter((p) => p.t > end - days * 86_400_000);
  }, [series, range]);

  if (pts.length < 2) return null;
  const vs = pts.map((p) => p.v);
  const lo = Math.min(...vs);
  const hi = Math.max(...vs);
  const x = (i: number) => (i / (pts.length - 1)) * W;
  const y = (v: number) => H - 4 - ((v - lo) / (hi - lo || 1)) * (H - 8);
  const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const liveIdx = pts.findIndex((p) => p.t >= liveFrom);
  const shown = hover ?? pts.length - 1;
  const change = pts[shown].v / pts[0].v - 1;
  const isTest = pts[shown].t < liveFrom;

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * (pts.length - 1));
    setHover(Math.max(0, Math.min(pts.length - 1, i)));
  };

  return (
    <div>
      <div className="ret-line">
        <span className={`big ${change >= 0 ? "up" : "dn"}`}>{pct(change)}</span>
        <span className="mono small dim">
          {hover == null ? range : shortDate(pts[shown].t)}
          {isTest ? " · backtest" : ""}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        height={H}
        preserveAspectRatio="none"
        className="spark"
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setHover(null)}
        role="img"
        aria-label={`${range} change ${pct(pts[pts.length - 1].v / pts[0].v - 1)}`}
      >
        {liveIdx > 0 && (
          <line x1={x(liveIdx)} x2={x(liveIdx)} y1={0} y2={H} stroke="#17150F" strokeOpacity=".25" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
        )}
        <polyline fill="none" stroke="#2D4BFF" strokeWidth="2" strokeLinejoin="round" points={line} vectorEffect="non-scaling-stroke" />
        {hover != null && (
          <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} stroke="#17150F" strokeOpacity=".5" vectorEffect="non-scaling-stroke" />
        )}
      </svg>
      {liveIdx > 0 && (
        <div className="live-tags mono" aria-hidden>
          <span style={{ width: `${(liveIdx / (pts.length - 1)) * 100}%` }}>backtest</span>
          <span>live</span>
        </div>
      )}
      <div className="seg" role="tablist" aria-label="Chart range">
        {RANGES.map((r) => (
          <button key={r.label} role="tab" aria-selected={r.label === range} className={r.label === range ? "on" : ""} onClick={() => setRange(r.label)}>
            {r.label}
          </button>
        ))}
      </div>
    </div>
  );
}
