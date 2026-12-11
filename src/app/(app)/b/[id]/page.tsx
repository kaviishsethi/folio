import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { pct, shortDate } from "@/lib/format";
import { notFound } from "next/navigation";
import { BasketScreen } from "@/components/BasketScreen";
import { BASKETS } from "@/engine/baskets";
import { STRATEGIES } from "@/engine/strategies";
import { BRAND } from "@/lib/brand";
import { getForwardRecord, getLive, monthlyBaskets } from "@/server/live";

const ALL_META = [...BASKETS, ...STRATEGIES];

// Published baskets render without waiting for live prices.
export const instant = false;
export const generateStaticParams = () => ALL_META.map((b) => ({ id: b.id }));

export async function generateMetadata({ params }: PageProps<"/b/[id]">) {
  const { id } = await params;
  const b = ALL_META.find((x) => x.id === id);
  return { title: b ? `${b.name} · ${BRAND.title}` : BRAND.title };
}

export default async function BasketPage({ params }: PageProps<"/b/[id]">) {
  const { id } = await params;
  const def = ALL_META.find((b) => b.id === id);
  if (!def) notFound();
  const monthly = BASKETS.some((b) => b.id === id);
  const live = monthly ? monthlyBaskets() : await getLive();
  const view = live.baskets.find((b) => b.id === id);
  if (!view)
    return (
      <section className="wrap stack" style={{ paddingBlock: 64 }}>
        <h1>{def.name}</h1>
        <p>Current picks are unavailable. No trades can start from this strategy.</p>
        <Link href="/explore">Compare monthly baskets</Link>
      </section>
    );
  return (
    <BasketScreen
      view={view}
      forward={
        monthly && (
          <Suspense fallback={null}>
            <Forward id={id} />
          </Suspense>
        )
      }
      meta={live.tokens}
      method={{
        cost: live.cost,
        universe: live.universe,
        equityUniverse: live.equityUniverse,
        equitySecUniverse: live.equitySecUniverse,
        snapshot: live.snapshot,
      }}
    />
  );
}

async function Forward({ id }: { id: string }) {
  await connection();
  const record = await getForwardRecord(id).catch(() => null);
  if (!record) return <p className="lbl">Forward results need complete daily prices after publication.</p>;
  return (
    <p className="lbl">
      Frozen picks · {shortDate(record.from)} – {shortDate(record.end)} · simulated after costs
      <br />
      Basket {pct(record.basket)} · SOL {pct(record.sol)} · Equal weight {pct(record.ew)}
    </p>
  );
}
