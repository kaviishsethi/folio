"use client";
import { useEffect, useRef, useState } from "react";
import s from "./Chart.module.css";

type Props = {
  t: number[]; // timestamps, ms
  a: number[]; // the basket (or account), drawn in --pop
  b?: number[] | null; // SOL, dashed grey
  base?: number | null; // dotted start line
  la: string;
  lb?: string;
  label: string; // aria-label summarising the chart
};

const STEPS = [0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
const money = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const tick = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: 1 })}`;
const fullDate = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Line chart with right-hand nice ticks, a dotted start line, a dashed comparison line and a hover hairline. */
export function LineChart({ t, a, b, base = null, la, lb = "SOL", label }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize(el.clientWidth && el.clientHeight ? { w: el.clientWidth, h: el.clientHeight } : null);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = a.length - 1;
  const hv = hover != null && hover <= n ? hover : null; // a range switch can shorten the series
  let body = null;
  if (size && n >= 1) {
    const { w, h } = size;
    const compact = w < 520;
    const pr = compact ? 44 : 64;
    const pt = 10;
    const pb = compact ? 26 : 30;
    const plotW = w - pr;
    const vals = b ? [...a, ...b] : a;
    let lo = Math.min(...vals, base ?? Infinity);
    let hi = Math.max(...vals, base ?? -Infinity);
    const raw = hi - lo || Math.abs(hi) * 0.1 || 1;
    lo -= raw * 0.06;
    hi += raw * 0.06;
    const step = STEPS.find((st) => (hi - lo) / st <= (compact ? 4 : 5)) ?? STEPS[STEPS.length - 1];
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
    const X = (i: number) => (i / n) * plotW;
    const Y = (v: number) => pt + (1 - (v - lo) / (hi - lo)) * (h - pt - pb);
    const path = (arr: number[]) => arr.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join("");
    const ticks: number[] = [];
    for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(Math.round(v * 100) / 100);

    const long = t[n] - t[0] > 120 * 86_400_000;
    const xFmt = (ms: number) => new Date(ms).toLocaleDateString("en-US", long ? { month: "short", year: "numeric", timeZone: "UTC" } : { month: "short", day: "numeric", timeZone: "UTC" });
    const xs = compact ? [0, n] : [0, Math.round(n / 3), Math.round((2 * n) / 3), n];

    const onMove = (e: React.PointerEvent<SVGRectElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      const i = Math.round(((e.clientX - r.left) / r.width) * n);
      setHover(Math.max(0, Math.min(n, i)));
    };
    const hx = hv == null ? 0 : X(hv);
    const tipW = compact ? 160 : 168;

    body = (
      <>
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
          {ticks.map((v) => (
            <g key={v}>
              <line className={s.grid} x1={0} x2={plotW} y1={Y(v)} y2={Y(v)} />
              <text className={s.tick} x={plotW + (compact ? 8 : 12)} y={Y(v) + 4}>
                {tick(v)}
              </text>
            </g>
          ))}
          {base != null && <line className={s.base} x1={0} x2={plotW} y1={Y(base)} y2={Y(base)} />}
          <path className={s.area} d={`${path(a)}L${X(n)},${h - pb}L0,${h - pb}Z`} />
          {b && <path className={s.b} d={path(b)} />}
          <path className={s.a} d={path(a)} />
          <circle className={s.end} cx={X(n)} cy={Y(a[n])} r={4.5} />
          {xs.map((i, k) => (
            <text key={k} className={s.tick} x={X(i)} y={h - (compact ? 6 : 8)} textAnchor={k === 0 ? "start" : k === xs.length - 1 ? "end" : "middle"}>
              {i === n ? "Today" : xFmt(t[i])}
            </text>
          ))}
          {hv != null && (
            <g>
              <line className={s.hair} x1={hx} x2={hx} y1={pt} y2={h - pb} />
              {b && <circle className={s.bdot} cx={hx} cy={Y(b[hv])} r={3.5} />}
              <circle className={s.end} cx={hx} cy={Y(a[hv])} r={4.5} />
            </g>
          )}
          <rect
            className={s.hit}
            x={0}
            y={0}
            width={plotW}
            height={h - pb}
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
        {hv != null && (
          <div className={s.tip} style={{ left: Math.min(Math.max(hx - tipW / 2, 0), Math.max(0, plotW - tipW)), width: tipW }} aria-hidden>
            <span>{fullDate(t[hv])}</span>
            <b>
              {la} {money(a[hv])}
            </b>
            {b && (
              <em>
                {lb} {money(b[hv])}
              </em>
            )}
          </div>
        )}
      </>
    );
  }
  return (
    <div ref={box} className={s.chart}>
      {body}
    </div>
  );
}

/** Tiny line: the series with a dotted line where it started. Scales to its box, no JS. */
export function Sparkline({ points, className }: { points: number[]; className?: string }) {
  if (points.length < 2) return <span className={`${s.spark} ${className ?? ""}`} aria-hidden />;
  const start = points[0];
  const lo = Math.min(...points, start);
  const hi = Math.max(...points, start);
  const span = hi - lo || 1;
  const W = 180;
  const H = 40;
  const X = (i: number) => (i / (points.length - 1)) * (W - 4) + 2;
  const Y = (v: number) => 2 + (1 - (v - lo) / span) * (H - 4);
  const d = points.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join("");
  return (
    <svg className={`${s.spark} ${className ?? ""}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
      <line className={s.sbase} x1={0} x2={W} y1={Y(start)} y2={Y(start)} />
      <path className={s.sline} d={d} />
    </svg>
  );
}
