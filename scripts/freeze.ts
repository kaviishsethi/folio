// Step 3: freeze this month's picks into data/live.json. Frozen months are
// never recomputed, so the live record cannot be rewritten by later data.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib/net.ts";
import type { BasketsFile, LiveFile } from "../src/data/schema.ts";

const bf: BasketsFile = JSON.parse(readFileSync(join(ROOT, "data/baskets.json"), "utf8"));
const path = join(ROOT, "data/live.json");
const now = new Date().toISOString();
const live: LiveFile = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : { since: now.slice(0, 10), months: [] };

const date = bf.equalWeight.date;
const existing = live.months.find((m) => m.date === date);
if (existing) {
  // Never overwrite already-frozen baskets, but register any newly added basket definitions.
  let added = 0;
  for (const b of bf.baskets) {
    if (existing.baskets[b.id]) continue;
    const m = b.months.find((x) => x.date === date);
    if (m) {
      existing.baskets[b.id] = { frozenAt: now, holdings: m.holdings, sol: m.sol, out: m.out };
      added++;
    }
  }
  if (!existing.equalWeightEquity && bf.equalWeightEquity) {
    existing.equalWeightEquity = bf.equalWeightEquity.ids;
    added++;
  }
  if (added > 0) {
    writeFileSync(path, JSON.stringify(live, null, 1) + "\n");
    console.log(`added ${added} new entr${added === 1 ? "y" : "ies"} to frozen ${date}`);
  } else {
    console.log(`${date} already frozen; nothing to do`);
  }
} else {
  if (live.months.some((m) => m.date > date)) throw new Error("Cannot append a backdated freeze");
  const baskets: LiveFile["months"][number]["baskets"] = {};
  for (const b of bf.baskets) {
    const m = b.months.find((x) => x.date === date);
    if (m) baskets[b.id] = { holdings: m.holdings, sol: m.sol, out: m.out };
  }
  live.months.push({
    date, frozenAt: now, baskets, equalWeight: bf.equalWeight.ids,
    ...(bf.equalWeightEquity ? { equalWeightEquity: bf.equalWeightEquity.ids } : {}),
  });
  writeFileSync(path, JSON.stringify(live, null, 1) + "\n");
  console.log(`froze ${date} for ${Object.keys(baskets).length} baskets (live since ${live.since})`);
}
