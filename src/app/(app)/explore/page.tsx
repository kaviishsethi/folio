import { ExploreClient, type ExploreBasket } from "@/components/ExploreClient";
import { retWindow } from "@/lib/rebalance-plan";
import { sparkOf } from "@/lib/spark";
import { getLive } from "@/server/live";

export default async function ExplorePage() {
  const live = await getLive();
  const baskets: ExploreBasket[] = live.baskets.map((b) => {
    // Fundamentals lead with the 1Y backtest; live strategies with 30 days of today's mix.
    const days = b.kind === "fundamental" ? 365 : 30;
    const sol = b.series.flatMap((p) => (p.sol != null ? [{ t: p.t, v: p.sol }] : []));
    return {
      id: b.id,
      name: b.name,
      subtitle: b.subtitle,
      kind: b.kind,
      group: b.group,
      universe: b.universe,
      tokens: b.rows.map(({ id, symbol, image }) => ({ id, symbol, image })),
      days,
      ret: retWindow(b.series, days, b.kind === "fundamental"),
      solRet: sol.length === b.series.length ? retWindow(sol, days, b.kind === "fundamental") : null,
      spark: sparkOf(b.series, days),
    };
  });
  return <ExploreClient baskets={baskets} snapshot={live.snapshot} />;
}
