"use client";
import { useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { pct, shortDate } from "@/lib/format";
import s from "./Proof.module.css";

type P = { t: number; basket: number; sol: number; ew: number };
const W = 640;
const H = 220;
const PAD = { l: 2, r: 2, t: 10, b: 10 };
const SERIES = [
  { key: "basket", label: "Basket", color: "#2355FF", dash: "", width: 2.25 },
  { key: "sol", label: "SOL", color: "#0B0D12", dash: "", width: 1.5 },
  { key: "ew", label: "Mix", color: "#8A909C", dash: "5 4", width: 1.5 },
] as const;

/** Growth of $1: the basket against SOL and the equal-weighted mix. Log scale, one axis. */
export function ProofChart({ points, name }: { points: P[]; name: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = points.length;
  const geom = useMemo(() => {
    if (n < 2) return null;
    let loVal = 1;
    let hiVal = 1;
    for (const p of points) {
      for (const v of [p.basket, p.sol, p.ew]) {
        if (v > 0) {
          if (v < loVal) loVal = v;
          if (v > hiVal) hiVal = v;
        }
      }
    }
    const lo = Math.log(loVal);
    const hi = Math.log(hiVal);
    const span = hi - lo || 1;
    const x = (i: number) => PAD.l + (i / Math.max(1, n - 1)) * (W - PAD.l - PAD.r);
    const y = (v: number) => PAD.t + (1 - (Math.log(Math.max(v, 1e-6)) - lo) / span) * (H - PAD.t - PAD.b);
    const paths = {
      basket: points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.basket).toFixed(1)}`).join(""),
      sol: points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.sol).toFixed(1)}`).join(""),
      ew: points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.ew).toFixed(1)}`).join(""),
    };
    return { x, y, paths };
  }, [points, n]);
  const clamp = (i: number) => Math.max(0, Math.min(n - 1, i));

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(clamp(Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (n - 1))));
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const step = e.shiftKey ? 8 : 1;
    if (e.key === "ArrowLeft") setHover((h) => clamp((h ?? n - 1) - step));
    else if (e.key === "ArrowRight") setHover((h) => clamp((h ?? n - 1) + step));
    else if (e.key === "Escape") setHover(null);
    else return;
    e.preventDefault();
  };

  if (!geom) return null;
  const { x, y, paths } = geom;
  const i = hover ?? n - 1;
  const p = points[i];

  return (
    <figure className={s.chart}>
      <div className={s.readout}>
        <span className={s.readDate}>{hover == null ? `Latest · ${shortDate(p.t)}` : shortDate(p.t)}</span>
        {SERIES.map((sr) => (
          <span key={sr.key} className={s.readItem}>
            <i className={s.key} data-dash={!!sr.dash} style={{ color: sr.color }} aria-hidden />
            {sr.label}
            <b className={p[sr.key] >= 1 ? "up" : "dn"}>{pct(p[sr.key] - 1, 0)}</b>
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        tabIndex={0}
        aria-label={`${name}: growth of $1 against SOL and all Solana app tokens. Use arrow keys to inspect dates.`}
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setHover(null)}
        onKeyDown={onKey}
        onBlur={() => setHover(null)}
      >
        <line x1={PAD.l} x2={W - PAD.r} y1={y(1)} y2={y(1)} stroke="#0B0D12" strokeOpacity=".12" strokeDasharray="2 3" />
        <text x={PAD.l + 2} y={y(1) - 5} fontSize="10.5" fill="#8A909C" className="mono">$1</text>
        {[...SERIES].reverse().map((sr) => (
          <path key={sr.key} d={paths[sr.key]} fill="none" stroke={sr.color} strokeWidth={sr.width} strokeDasharray={sr.dash} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        ))}
        {hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.t - 6} y2={H - PAD.b + 6} stroke="#0B0D12" strokeOpacity=".28" vectorEffect="non-scaling-stroke" />
            {SERIES.map((sr) => (
              <circle key={sr.key} cx={x(hover)} cy={y(p[sr.key])} r="4" fill={sr.color} stroke="#fff" strokeWidth="2" />
            ))}
          </g>
        )}
      </svg>
      <figcaption className={s.caption}>Log scale. Mix = equal-weighted liquid Solana app tokens.</figcaption>
    </figure>
  );
}
