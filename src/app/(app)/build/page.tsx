import type { Metadata } from "next";
import { BuilderClient } from "@/components/BuilderClient";
import { BRAND } from "@/lib/brand";
import { getLive } from "@/server/live";

export const metadata: Metadata = { title: `Build · ${BRAND.title}` };

export default async function BuildPage() {
  const live = await getLive();
  return <BuilderClient solPrice={live.solPrice} />;
}
