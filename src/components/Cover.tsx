import Image from "next/image";

/**
 * A basket's 16:9 cover tile. Fundamental baskets use the dot-halftone render from `npm run covers`
 * (public/covers/dots); live strategies have no render yet, so their photo shows in greyscale.
 */
export function Cover({ id, kind, width = 120, className, eager }: { id: string; kind: "fundamental" | "strategy"; width?: number; className?: string; eager?: boolean }) {
  const dotted = kind === "fundamental";
  return (
    <Image
      className={`cover ${className ?? ""}`}
      src={dotted ? `/covers/dots/${id}.jpg` : `/covers/${id}.jpg`}
      alt=""
      width={width}
      height={Math.round((width * 9) / 16)}
      loading={eager ? "eager" : "lazy"}
      data-grey={dotted ? undefined : ""}
    />
  );
}
