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
if (live.months.some((m) => m.date === date)) {
  console.log(`${date} already frozen; nothing to do`);
} else {
  const baskets: LiveFile["months"][number]["baskets"] = {};
  for (const b of bf.baskets) {
    const m = b.months.find((x) => x.date === date);
    if (m) baskets[b.id] = { holdings: m.holdings, sol: m.sol, out: m.out };
  }
  live.months.push({ date, frozenAt: now, baskets, equalWeight: bf.equalWeight.ids });
  writeFileSync(path, JSON.stringify(live, null, 1) + "\n");
  console.log(`froze ${date} for ${Object.keys(baskets).length} baskets (live since ${live.since})`);
}
