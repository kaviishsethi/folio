import type { Metadata } from "next";
import { PortfolioClient, type PortfolioBasket } from "@/components/PortfolioClient";
import { BRAND } from "@/lib/brand";
import { getLive } from "@/server/live";

export const metadata: Metadata = { title: `Portfolio · ${BRAND.title}` };

export default async function Portfolio() {
  const live = await getLive();
  const baskets: PortfolioBasket[] = live.baskets.map((b) => ({
    id: b.id,
    name: b.name,
    subtitle: b.subtitle,
    kind: b.kind,
    group: b.group ?? null,
    cadence: b.cadence,
    month: b.month,
    sol: b.sol,
    rows: b.rows.map((r) => ({ mint: r.mint, weight: r.weight })),
  }));
  return <PortfolioClient baskets={baskets} tokens={live.tokens} solPrice={live.solPrice} />;
}
