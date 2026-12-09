import { retWindow } from "@/lib/rebalance-plan";
import { getLive } from "@/server/live";
import { CommandSearch, type SearchBasket } from "./CommandSearch";

/** Loads the cached live state once and hands the ⌘K palette a compact index. */
export async function GlobalSearch() {
  const live = await getLive();
  const items: SearchBasket[] = live.baskets.map((b) => ({
    id: b.id,
    name: b.name,
    subtitle: b.subtitle,
    kind: b.kind,
    group: b.group,
    cadence: b.cadence,
    ret30: retWindow(b.series, 30),
    tokens: b.rows.map((r) => ({ symbol: r.symbol, name: r.name, image: r.image })),
  }));
  return <CommandSearch items={items} />;
}
