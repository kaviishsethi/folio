// Basket glyphs from the brand board.
export function Glyph({ id, tint, ink, size = 34 }: { id: string; tint: string; ink: string; size?: number }) {
  const s = Math.round(size * 0.53);
  return (
    <span className="gl" style={{ background: tint, width: size, height: size }} aria-hidden>
      <svg width={s} height={s} viewBox="0 0 26 26">
        {id === "money-makers" && (
          <>
            <ellipse cx="13" cy="7" rx="10" ry="4" fill="none" stroke={ink} strokeWidth="2.4" />
            <path d="M3 7v6c0 2.2 4.5 4 10 4s10-1.8 10-4V7M3 13v6c0 2.2 4.5 4 10 4s10-1.8 10-4v-6" fill="none" stroke={ink} strokeWidth="2.4" />
          </>
        )}
        {id === "most-used" && (
          <g fill={ink}>
            {[5, 13, 21].flatMap((y) => [5, 13, 21].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="3" />))}
          </g>
        )}
        {id === "rising-fast" && (
          <path d="M3 21 11 13l4 4 8-11M16 6h7v7" fill="none" stroke={ink} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        )}
      </svg>
    </span>
  );
}
