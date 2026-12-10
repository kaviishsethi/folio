"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import styles from "./landing.module.css";

export type ChartSeries = {
  from: string;
  to: string;
  basketLabel: string;
  solLabel: string;
  /** Dollar value of $100 invested on `from` (already net of modeled swap costs). */
  basket: number[];
  /** Dollar value of $100 invested in SOL on `from` (net of entry swap cost). */
  sol: number[];
};

const UTC_LONG: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
};

const UTC_AXIS: Intl.DateTimeFormatOptions = {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
};

function fmtUsd(v: number): string {
  return `$${v.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtSignedPct(v: number): string {
  const abs = Math.abs(v).toFixed(1);
  return v >= 0 ? `+${abs}%` : `−${abs}%`;
}

function dateForIndex(fromIso: string, toIso: string, index: number, lastIndex: number): Date {
  const t0 = Date.parse(`${fromIso}T00:00:00Z`);
  const t1 = Date.parse(`${toIso}T00:00:00Z`);
  const frac = lastIndex > 0 ? index / lastIndex : 0;
  return new Date(t0 + (t1 - t0) * frac);
}

export function BacktestChart({ series }: { series: ChartSeries }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 960, h: 360 });
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradId = useId();

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;

    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) setSize({ w, h });
    };
    measure();

    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = series.basket.length - 1;
  const compact = size.w < 520;
  const pr = compact ? 52 : 66;
  const pt = 14;
  const pb = 32;
  const plotW = Math.max(120, size.w - pr);
  const plotH = Math.max(140, size.h - pt - pb);

  const { lo, hi, ticks } = useMemo(() => {
    const all = [...series.basket, ...series.sol, 100];
    const minVal = Math.min(...all);
    const maxVal = Math.max(...all);
    const span = Math.max(10, maxVal - minVal);
    const rawLo = Math.max(0, minVal - span * 0.08);
    const rawHi = maxVal + span * 0.08;
    const step =
      [10, 20, 25, 50, 100, 200, 250].find((s) => (rawHi - rawLo) / s <= 5) ?? 100;
    const low = Math.max(0, Math.floor(rawLo / step) * step);
    const high = Math.ceil(rawHi / step) * step;
    const list: number[] = [];
    for (let v = low; v <= high + 1e-6; v += step) {
      list.push(Math.round(v));
    }
    return { lo: low, hi: high, ticks: list };
  }, [series.basket, series.sol]);

  const xAt = useCallback(
    (i: number) => (n > 0 ? (i / n) * plotW : 0),
    [n, plotW],
  );
  const yAt = useCallback(
    (v: number) => pt + (1 - (v - lo) / Math.max(1, hi - lo)) * plotH,
    [hi, lo, plotH],
  );

  const basketPath = useMemo(
    () =>
      series.basket
        .map((v, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`)
        .join(""),
    [series.basket, xAt, yAt],
  );

  const areaPath = useMemo(() => {
    if (!basketPath) return "";
    const baseY = (pt + plotH).toFixed(1);
    return `${basketPath}L${xAt(n).toFixed(1)},${baseY}L0,${baseY}Z`;
  }, [basketPath, n, plotH, xAt]);

  const solPath = useMemo(
    () =>
      series.sol
        .map((v, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`)
        .join(""),
    [series.sol, xAt, yAt],
  );

  const xTicks = useMemo(() => {
    const indices = compact
      ? [0, Math.round(n / 2), n]
      : [0, Math.round(n / 3), Math.round((2 * n) / 3), n];
    return indices.map((idx, pos) => ({
      idx,
      x: xAt(idx),
      anchor: pos === 0 ? "start" : pos === indices.length - 1 ? "end" : "middle",
      label: dateForIndex(series.from, series.to, idx, n).toLocaleDateString("en-US", UTC_AXIS),
    }));
  }, [compact, n, series.from, series.to, xAt]);

  const updateFromClientX = useCallback(
    (clientX: number, target: Element) => {
      const rect = target.getBoundingClientRect();
      const relX = clientX - rect.left;
      const clamped = Math.max(0, Math.min(plotW, relX));
      const idx = Math.round((clamped / plotW) * n);
      setHoverIdx(Math.max(0, Math.min(n, idx)));
    },
    [n, plotW],
  );

  const activeIdx = hoverIdx;
  const activeX = activeIdx !== null ? xAt(activeIdx) : null;
  const activeBasket = activeIdx !== null ? series.basket[activeIdx] : null;
  const activeSol = activeIdx !== null ? series.sol[activeIdx] : null;
  const activeDate =
    activeIdx !== null
      ? dateForIndex(series.from, series.to, activeIdx, n).toLocaleDateString("en-US", UTC_LONG)
      : null;

  const tooltipLeft =
    activeX !== null
      ? Math.min(Math.max(activeX - 96, 0), Math.max(0, plotW - 196))
      : 0;

  return (
    <div className={styles.chartStage}>
      <div
        ref={boxRef}
        className={styles.chartCanvas}
        onPointerMove={(e) => updateFromClientX(e.clientX, e.currentTarget)}
        onPointerDown={(e) => updateFromClientX(e.clientX, e.currentTarget)}
        onPointerLeave={() => setHoverIdx(null)}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 30 : 7;
          if (e.key === "ArrowRight") {
            e.preventDefault();
            setHoverIdx((prev) => Math.min(n, (prev ?? 0) + step));
          } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            setHoverIdx((prev) => Math.max(0, (prev ?? n) - step));
          } else if (e.key === "Escape") {
            setHoverIdx(null);
          }
        }}
        tabIndex={0}
        role="img"
        aria-label={`Backtest chart of $100 in ${series.basketLabel} compared with ${series.solLabel} from ${series.from} to ${series.to}. ${series.basketLabel} ends at ${fmtUsd(series.basket[n])}, ${series.solLabel} ends at ${fmtUsd(series.sol[n])}. Use left and right arrow keys to inspect dates.`}
      >
        <svg
          width={size.w}
          height={size.h}
          viewBox={`0 0 ${size.w} ${size.h}`}
          className={styles.chartSvg}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#1f3dff" stopOpacity="0.09" />
              <stop offset="100%" stopColor="#1f3dff" stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Horizontal gridlines and right-aligned Geist Mono Y-axis ticks */}
          {ticks.map((v) => {
            const y = yAt(v);
            return (
              <g key={v}>
                <line
                  x1={0}
                  x2={plotW}
                  y1={y}
                  y2={y}
                  className={styles.chartGrid}
                />
                <text
                  x={plotW + 12}
                  y={y + 4}
                  className={styles.chartTick}
                >
                  {`$${v}`}
                </text>
              </g>
            );
          })}

          {/* Dotted $100 start line */}
          <line
            x1={0}
            x2={plotW}
            y1={yAt(100)}
            y2={yAt(100)}
            className={styles.chartBase}
          />

          {/* Subtle tint under basket curve */}
          <path d={areaPath} fill={`url(#${gradId})`} />

          {/* SOL dashed grey line */}
          <path d={solPath} className={styles.chartLineSol} />

          {/* Basket solid electric-blue line */}
          <path d={basketPath} className={styles.chartLineBasket} />

          {/* Terminal dot on basket line */}
          <circle
            cx={xAt(n)}
            cy={yAt(series.basket[n])}
            r={4}
            className={styles.chartDotBasket}
          />

          {/* Bottom X-axis ticks (Geist Mono) */}
          {xTicks.map((t) => (
            <text
              key={t.idx}
              x={t.x}
              y={size.h - 8}
              textAnchor={t.anchor as "start" | "middle" | "end"}
              className={styles.chartTick}
            >
              {t.label}
            </text>
          ))}

          {/* Interactive crosshair and active markers */}
          {activeX !== null && activeBasket !== null && activeSol !== null && (
            <g>
              <line
                x1={activeX}
                x2={activeX}
                y1={pt}
                y2={pt + plotH}
                className={styles.chartCrosshair}
              />
              <circle
                cx={activeX}
                cy={yAt(activeSol)}
                r={4}
                className={styles.chartDotSol}
              />
              <circle
                cx={activeX}
                cy={yAt(activeBasket)}
                r={5}
                className={styles.chartDotBasket}
              />
            </g>
          )}
        </svg>

        {activeIdx !== null && activeBasket !== null && activeSol !== null && activeDate && (
          <div
            className={styles.chartTooltip}
            style={{ left: `${tooltipLeft}px` }}
            aria-live="polite"
          >
            <span className={styles.chartTipDate}>{activeDate}</span>
            <div className={styles.chartTipRow}>
              <span className={styles.chartTipKey}>
                <span className={styles.swatchBasket} aria-hidden="true" />
                {series.basketLabel}
              </span>
              <span className={styles.chartTipVal}>
                {fmtUsd(activeBasket)} ({fmtSignedPct(activeBasket - 100)})
              </span>
            </div>
            <div className={styles.chartTipRow}>
              <span className={styles.chartTipKey}>
                <span className={styles.swatchSol} aria-hidden="true" />
                {series.solLabel}
              </span>
              <span className={styles.chartTipVal}>
                {fmtUsd(activeSol)} ({fmtSignedPct(activeSol - 100)})
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
