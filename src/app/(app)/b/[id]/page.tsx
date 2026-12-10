import { notFound } from "next/navigation";
import { BasketScreen } from "@/components/BasketScreen";
import { BASKETS } from "@/engine/baskets";
import { STRATEGIES } from "@/engine/strategies";
import { BRAND } from "@/lib/brand";
import { getLive } from "@/server/live";

const ALL_META = [...BASKETS, ...STRATEGIES];

// All known fundamental baskets & CoinGecko strategies are prerendered; unknown ids 404.
export const instant = false;
export const generateStaticParams = () => ALL_META.map((b) => ({ id: b.id }));

export async function generateMetadata({ params }: PageProps<"/b/[id]">) {
  const { id } = await params;
  const b = ALL_META.find((x) => x.id === id);
  return { title: b ? `${b.name} · ${BRAND.title}` : BRAND.title };
}

export default async function BasketPage({ params }: PageProps<"/b/[id]">) {
  const { id } = await params;
  const live = await getLive();
  const view = live.baskets.find((b) => b.id === id);
  if (!view) notFound();
  return (
    <BasketScreen
      view={view}
      solPrice={live.solPrice}
      meta={live.tokens}
      method={{ cost: live.cost, universe: live.universe, equityUniverse: live.equityUniverse, equitySecUniverse: live.equitySecUniverse, snapshot: live.snapshot }}
    />
  );
}
