import type { Metadata } from "next";
import { BuilderClient } from "@/components/BuilderClient";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = { title: `Build · ${BRAND.title}` };

export default function BuildPage() {
  return <BuilderClient />;
}
