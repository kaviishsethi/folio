"use client";
import { useState } from "react";
import { pct, shortDate } from "@/lib/format";

type P = { t: number; basket: number; sol: number; ew: number };
const W = 320;
const H = 150;
const PAD = { l: 4, r: 64, t: 8, b: 8 };
const SERIES = [
  { key: "basket", label: "Basket", color: "#2D4BFF", dash: "", width: 2 },
  { key: "sol", label: "SOL", color: "#17150F", dash: "", width: 1.5 },
  { key: "ew", label: "All app tokens", color: "#7A7466", dash: "4 3", width: 1.5 },
] as const;

/** Growth of $1: the basket against SOL and the equal-weighted mix. Log scale, one axis. */
export function ProofChart({ points, name }: { points: P[]; name: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const all = points.flatMap((p) => [p.basket, p.sol, p.ew]).filter((v) => v > 0);
  const lo = Math.log(Math.min(...all));
  const hi = Math.log(Math.max(...all));
  const x = (i: number) => PAD.l + (i / (points.length - 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (Math.log(Math.max(v, 1e-6)) - lo) / (hi - lo || 1)) * (H - PAD.t - PAD.b);
  const path = (k: "basket" | "sol" | "ew") => points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join("");
  const last = points[points.length - 1];

  // End labels: keep them at least 12px apart.
  const ends = SERIES.map((s) => ({ ...s, y: y(last[s.key]), v: last[s.key] })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 12);

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  };
  const h = hover != null ? points[hover] : null;

  return (
    <figure className="proof-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={`${name}: growth of $1 against SOL and all Solana app tokens`}
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <line x1={PAD.l} x2={W - PAD.r} y1={y(1)} y2={y(1)} stroke="#17150F" strokeOpacity=".15" />
        {SERIES.map((s) => (
          <path key={s.key} d={path(s.key)} fill="none" stroke={s.color} strokeWidth={s.width} strokeDasharray={s.dash} strokeLinejoin="round" />
        ))}
        {ends.map((s) => (
          <text key={s.key} x={W - PAD.r + 6} y={s.y + 3.5} fontSize="9.5" className="mono" fill="#17150F">
            {s.label === "Basket" ? "Basket" : s.label === "SOL" ? "SOL" : "Mix"} {pct(s.v - 1, 0)}
          </text>
        ))}
        {h && hover != null && (
          <>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} stroke="#17150F" strokeOpacity=".4" />
            {SERIES.map((s) => (
              <circle key={s.key} cx={x(hover)} cy={y(h[s.key])} r="3.5" fill={s.color} stroke="#fff" strokeWidth="1.5" />
            ))}
          </>
        )}
      </svg>
      <figcaption className="mono small dim proof-tip">
        {h
          ? `${shortDate(h.t)} · basket ${pct(h.basket - 1, 0)} · SOL ${pct(h.sol - 1, 0)} · mix ${pct(h.ew - 1, 0)}`
          : "Growth of $1, log scale. Mix = every liquid Solana app token, equal weight."}
      </figcaption>
    </figure>
  );
}
