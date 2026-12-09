const OBSIDIAN = "#0B0D12";
const COBALT = "#2355FF";

/** Folded origami folio: a top flap, a spine below the crease, and a cobalt signal facet. */
function Folds({ primary }: { primary: string }) {
  return (
    <>
      <polygon points="6.2,8.4 14.4,3.6 26.8,10.8 18.6,15.6" fill={primary} />
      <polygon points="6.2,9.2 14.4,14.0 14.4,28.8 6.2,24.0" fill={primary} />
      <polygon points="14.9,14.8 23.0,19.5 14.9,24.2" fill={COBALT} />
    </>
  );
}

export function FolioMark({ size = 28, variant = "plain" }: { size?: number; variant?: "plain" | "tile" }) {
  if (variant === "tile") {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden focusable="false">
        <rect width="32" height="32" rx="8" fill={OBSIDIAN} />
        <g transform="translate(16 16) scale(0.72) translate(-16.5 -16.2)">
          <Folds primary="#FFFFFF" />
        </g>
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden focusable="false">
      <Folds primary={OBSIDIAN} />
    </svg>
  );
}
