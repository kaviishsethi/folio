import { notFound } from "next/navigation";
import { BasketScreen } from "@/components/BasketScreen";
import { BASKETS } from "@/engine/baskets";
import { allTokens, getLive } from "@/server/live";

// Three known baskets, all prerendered; an unknown id blocks and 404s.
export const instant = false;
export const generateStaticParams = () => BASKETS.map((b) => ({ id: b.id }));

export async function generateMetadata({ params }: PageProps<"/b/[id]">) {
  const { id } = await params;
  const b = BASKETS.find((x) => x.id === id);
  return { title: b ? `${b.name} · receipts.` : "receipts." };
}

export default async function BasketPage({ params }: PageProps<"/b/[id]">) {
  const { id } = await params;
  const live = await getLive();
  const view = live.baskets.find((b) => b.id === id);
  if (!view) notFound();
  return <BasketScreen view={view} solPrice={live.solPrice} meta={allTokens()} />;
}
