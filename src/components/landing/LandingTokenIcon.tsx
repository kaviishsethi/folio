"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./landing.module.css";

function monogram(symbol: string): string {
  const clean = symbol.replace(/[^a-z0-9]/gi, "").toUpperCase();
  return (clean || "?").slice(0, clean.length > 3 ? 2 : 3);
}

export function LandingTokenIcon({
  src,
  symbol,
  name,
  size = 24,
  decorative = false,
}: {
  src: string | null;
  symbol: string;
  name?: string;
  size?: number;
  decorative?: boolean;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const el = imgRef.current;
    if (el && src && el.complete && el.naturalWidth === 0) {
      setFailedSrc(src);
    }
  }, [src]);

  const label = name ? `${name} (${symbol})` : symbol;

  if (!src || failedSrc === src) {
    const text = monogram(symbol);
    return (
      <span
        className={styles.tokenFallback}
        style={{
          width: size,
          height: size,
          fontSize: Math.max(9, Math.round(size * 0.36)),
        }}
        role={decorative ? undefined : "img"}
        aria-label={decorative ? undefined : label}
        aria-hidden={decorative ? "true" : undefined}
      >
        {text}
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={imgRef}
      src={src}
      alt={decorative ? "" : label}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={styles.tokenImg}
      loading="lazy"
      decoding="async"
      onError={() => setFailedSrc(src)}
    />
  );
}
