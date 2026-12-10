import type { Metadata } from "next";
import { PortfolioClient, type PortfolioBasket } from "@/components/PortfolioClient";
import { BRAND } from "@/lib/brand";
import { retWindow } from "@/lib/rebalance-plan";
import { sparkOf } from "@/lib/spark";
import { getLive } from "@/server/live";

export const metadata: Metadata = { title: `Portfolio · ${BRAND.title}` };

export default async function Portfolio() {
  const live = await getLive();
  const baskets: PortfolioBasket[] = live.baskets.map((b) => {
    const fundamental = b.kind === "fundamental";
    return {
      id: b.id,
      name: b.name,
      subtitle: b.subtitle,
      kind: b.kind,
      month: b.month,
      sol: b.sol,
      rows: b.rows.map((r) => ({ mint: r.mint, weight: r.weight })),
      ret: fundamental ? retWindow(b.series, 365, true) : retWindow(b.series, 30),
      spark: sparkOf(b.series, fundamental ? 365 : 30),
    };
  });
  return <PortfolioClient baskets={baskets} tokens={live.tokens} solPrice={live.solPrice} />;
}
