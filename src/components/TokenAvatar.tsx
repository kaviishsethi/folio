"use client";
import { useEffect, useRef, useState } from "react";

// Muted slate tones for monogram fallbacks; picked by a stable hash of the symbol.
const MONO_TONES = [
  ["#EEF0F3", "#3F4552"],
  ["#E9ECF1", "#2F3643"],
  ["#F1EFEC", "#4A4640"],
  ["#ECEFEE", "#3B4744"],
  ["#EFEDF2", "#443F4E"],
] as const;

function tone(symbol: string) {
  let h = 0;
  for (let i = 0; i < symbol.length; i++) h = (h * 31 + symbol.charCodeAt(i)) >>> 0;
  return MONO_TONES[h % MONO_TONES.length];
}

function monogram(symbol: string) {
  const s = symbol.replace(/[^a-z0-9]/gi, "").toUpperCase();
  return (s || "?").slice(0, s.length > 3 ? 2 : 3);
}

export function TokenAvatar({ src, symbol, name, size = 28 }: { src: string | null; symbol: string; name?: string; size?: number }) {
  const [failed, setFailed] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const label = name ? `${name} (${symbol})` : symbol;
  const style = { width: size, height: size };

  // Catch images that already failed during SSR before React hydration attached onError.
  useEffect(() => {
    const el = imgRef.current;
    if (el && src && el.complete && el.naturalWidth === 0) {
      setFailed(src);
    }
  }, [src]);

  if (!src || failed === src) {
    const [bg, fg] = tone(symbol);
    const text = monogram(symbol);
    return (
      <span
        className="token-av token-av-mono"
        role="img"
        aria-label={label}
        style={{ ...style, background: bg, color: fg, fontSize: Math.max(8, size * (text.length > 2 ? 0.3 : 0.36)) }}
      >
        {text}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={imgRef}
      className="token-av"
      src={src}
      alt={label}
      width={size}
      height={size}
      style={style}
      decoding="async"
      onError={() => setFailed(src)}
    />
  );
}

export function TokenStack({
  tokens,
  max = 3,
  size = 24,
}: {
  tokens: { id: string; symbol: string; name?: string; image: string | null }[];
  max?: number;
  size?: number;
}) {
  const shown = tokens.slice(0, max);
  const extra = tokens.length - shown.length;
  return (
    <span className="token-stack">
      {shown.map((t) => (
        <TokenAvatar key={t.id} src={t.image} symbol={t.symbol} name={t.name} size={size} />
      ))}
      {extra > 0 && (
        <span className="token-stack-more" style={{ height: size, minWidth: size }} aria-label={`${extra} more`}>
          +{extra}
        </span>
      )}
    </span>
  );
}
