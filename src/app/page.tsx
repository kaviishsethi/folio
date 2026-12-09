import { ExploreClient, type ExploreBasket } from "@/components/ExploreClient";
import { retWindow } from "@/lib/rebalance-plan";
import { getLive } from "@/server/live";

export default async function Home() {
  const live = await getLive();
  const baskets: ExploreBasket[] = live.baskets.map((b) => ({
    id: b.id,
    name: b.name,
    subtitle: b.subtitle,
    sentence: b.sentence,
    kind: b.kind,
    group: b.group,
    cadence: b.cadence,
    source: b.source,
    month: b.month,
    sol: b.sol,
    rows: b.rows.map((r) => ({ mint: r.mint, weight: r.weight })),
    ret30: retWindow(b.series, 30),
    ret1y: b.kind === "fundamental" ? retWindow(b.series, 365, true) : null,
    topReceipt: b.rows[0]?.receipt ?? "",
    topSymbol: b.rows[0]?.symbol ?? "",
    tokens: b.rows.map((r) => ({ id: r.id, symbol: r.symbol, name: r.name, image: r.image })),
  }));
  return <ExploreClient baskets={baskets} tokens={live.tokens} solPrice={live.solPrice} />;
}
