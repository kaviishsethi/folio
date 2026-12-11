import assert from "node:assert/strict";
import { it } from "node:test";
import { DAY } from "../src/engine/types.ts";
import { currentMix, forwardRecord, type Charts } from "../src/engine/performance.ts";

it("won't backfill a new token or silently remove it from the current mix", () => {
  const history = (start: number): [number, number][] =>
    Array.from({ length: 31 - start }, (_, i) => [(i + start) * DAY, 1 + i / 30]);
  const charts: Charts = new Map([
    ["a", history(0)],
    ["solana", history(0)],
  ]);
  const rows = [
    { id: "a", weight: 0.5 },
    { id: "b", weight: 0.5 },
  ];
  assert.deepEqual(currentMix(rows, 0, charts, DAY * 30), []);
  charts.set("b", history(2));
  assert.deepEqual(currentMix(rows, 0, charts, DAY * 30), []);
  charts.set("b", history(0));
  assert.equal(currentMix(rows, 0, charts, DAY * 30).at(-1)?.v, 2);
});

it("starts after publication, charges entry once and never converts a missing chart into a loss", () => {
  const months = [{ frozenAt: "1970-01-01T02:00:00Z", holdings: [{ id: "a", weight: 1 }], sol: 0, benchmark: ["b"] }];
  const charts: Charts = new Map([
    [
      "a",
      [
        [0, 1],
        [DAY, 10],
        [2 * DAY, 20],
      ],
    ],
    [
      "solana",
      [
        [DAY, 10],
        [2 * DAY, 10],
      ],
    ],
  ]);
  assert.equal(forwardRecord(months, charts, DAY * 2, 0.01), null);
  charts.set("b", [
    [DAY, 10],
    [2 * DAY, 5],
  ]);
  const record = forwardRecord(months, charts, DAY * 2, 0.01)!;
  assert.equal(record.from, DAY);
  assert.ok(Math.abs(record.basket - 0.98) < 1e-10);
  assert.ok(Math.abs(record.sol + 0.01) < 1e-10);
  assert.ok(Math.abs(record.ew + 0.505) < 1e-10);
});
