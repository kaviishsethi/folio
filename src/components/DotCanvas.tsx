"use client";
import { useEffect, useRef } from "react";
import { paintDots, type FieldMaker } from "@/lib/dots";

/**
 * Decorative dot art on <canvas>, sized from its own clientWidth/clientHeight and repainted
 * on resize. Dots take the canvas's CSS `color`. Static, so reduced motion needs nothing extra.
 */
export function DotCanvas({ field, className, label }: { field: FieldMaker; className?: string; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const paint = () => {
      const w = cv.clientWidth;
      const h = cv.clientHeight;
      if (!w || !h) return;
      const r = window.devicePixelRatio || 1;
      cv.width = Math.round(w * r);
      cv.height = Math.round(h * r);
      const g = cv.getContext("2d");
      if (!g) return;
      g.setTransform(r, 0, 0, r, 0, 0);
      g.fillStyle = getComputedStyle(cv).color;
      paintDots(g, w, h, field);
    };
    paint();
    const ro = new ResizeObserver(paint);
    ro.observe(cv);
    return () => ro.disconnect();
  }, [field]);
  return label ? <canvas ref={ref} className={className} role="img" aria-label={label} /> : <canvas ref={ref} className={className} aria-hidden />;
}
