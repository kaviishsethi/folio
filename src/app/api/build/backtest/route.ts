import { NextResponse, type NextRequest } from "next/server";
import bf from "../../../../../data/baskets.json";
import { equalWeightPicker, holdSol, maxDrawdown, simulate } from "@/engine/backtest";
import {
  FACTOR_BY_ID,
  cadenceDays,
  customPicker,
  describeSpec,
  type BuilderCadence,
  type BuilderSpec,
  type FactorId,
  type WeightingMode,
} from "@/engine/builder";
import { at } from "@/engine/series";
import { DAY, type BasketUniverse } from "@/engine/types";
import { hasFundamentalDataset, loadFundamentalDataset } from "@/server/dataset";
import { HttpError, errorResponse } from "@/server/privy";
import { rateLimitResponse } from "@/server/rate-limit";

const COST = bf.cost;

function parseSpec(raw: unknown): BuilderSpec {
  if (!raw || typeof raw !== "object") throw new HttpError(400, "Invalid strategy payload");
  const r = raw as Record<string, unknown>;
  const universe: BasketUniverse = r.universe === "equity" ? "equity" : "protocol";
  const rawFactors = Array.isArray(r.factors) ? r.factors : [];
  const seen = new Set<FactorId>();
  const factors: BuilderSpec["factors"] = [];
  for (const item of rawFactors.slice(0, 4)) {
    if (!item || typeof item !== "object") continue;
    const f = item as Record<string, unknown>;
    const id = f.id as FactorId;
    const weight = Number(f.weight);
    if (FACTOR_BY_ID.get(id)?.universe !== universe) throw new HttpError(400, "Every factor must come from the strategy's universe");
    if (seen.has(id) || !Number.isFinite(weight) || weight <= 0) continue;
    seen.add(id);
    factors.push({ id, weight: Math.min(1000, weight) });
  }
  if (factors.length === 0) throw new HttpError(400, "Select at least one fundamental factor");

  const topN = Math.max(3, Math.min(10, Math.round(Number(r.topN) || 6)));
  const cap = Math.max(0.15, Math.min(0.5, Number(r.cap) || 0.25));
  const weighting: WeightingMode = r.weighting === "equal" || r.weighting === "mcap" ? r.weighting : "score";
  const cadence: BuilderCadence = r.cadence === "weekly" || r.cadence === "quarterly" ? r.cadence : "monthly";
  const minVolume30d = Math.max(100_000, Math.min(50_000_000, Number(r.minVolume30d) || 1_000_000));
  const maxMcap = universe === "equity" ? 5_000_000_000_000 : 2_000_000_000;
  const minMcap = Math.max(0, Math.min(maxMcap, Number(r.minMcap) || 0));
  const requireRevenue = Boolean(r.requireRevenue);

  return { universe, factors, topN, cap, weighting, cadence, minVolume30d, minMcap, requireRevenue };
}

export async function POST(req: NextRequest) {
  const limited = rateLimitResponse(req, { bucket: "build-backtest", limit: 30, windowMs: 60_000 });
  if (limited) return limited;

  try {
    const spec = parseSpec(await req.json().catch(() => null));
    if (!hasFundamentalDataset()) throw new HttpError(503, "Historical dataset is unavailable");
    const ds = loadFundamentalDataset();
    const pick = customPicker(ds, spec);
    const rebalDays = cadenceDays(ds, "2023-01-01", spec.cadence);

    // Prefer first rebalance date that fills all `topN` slots; otherwise fall back to at least 3 slots.
    let from: number | null = null;
    for (const d of rebalDays) {
      const t = pick(d);
      if (t && t.holdings.length >= spec.topN) {
        from = d;
        break;
      }
    }
    if (from == null) {
      for (const d of rebalDays) {
        const t = pick(d);
        if (t && t.holdings.length >= 3) {
          from = d;
          break;
        }
      }
    }

    const latestDay = ds.days - 1;
    const latestPick = pick(latestDay);
    const solPrice = at(ds.sol, latestDay, 3);
    const byId = new Map(ds.tokens.map((t) => [t.id, t]));
    const startMs = Date.parse(ds.start + "T00:00:00Z");

    const holdings = (latestPick?.holdings ?? []).map((h) => {
      const t = byId.get(h.id)!;
      return {
        id: h.id,
        symbol: t.symbol,
        name: t.name,
        mint: t.mint,
        decimals: t.decimals ?? 6,
        image: t.image,
        weight: Math.round(h.weight * 1e4) / 1e4,
        receipt: h.receipt,
        price: at(t.price, latestDay, 3),
        assetClass: t.assetClass ?? "protocol",
      };
    });
    const solOverflow = Math.round((latestPick?.sol ?? 0) * 1e4) / 1e4;
    const eligibleNow = latestPick?.eligible ?? 0;

    if (from == null) {
      return NextResponse.json({
        spec,
        summary: describeSpec(spec),
        universe: spec.universe ?? "protocol",
        hasEquities: spec.universe === "equity",
        snapshot: ds.snapshot,
        solPrice,
        cost: COST,
        eligibleNow,
        holdings,
        sol: solOverflow,
        series: [],
        stats: null,
        note: "Too few tokens matched these filters historically to run a full backtest. Try relaxing the volume or market cap floor.",
      });
    }

    const run = simulate(ds, pick, rebalDays, from, COST);
    const ew = simulate(ds, equalWeightPicker(ds, spec.universe ?? "protocol"), rebalDays, from, COST);
    const sol = holdSol(ds, from, COST);
    const fromMs = startMs + from * DAY;
    const fromIso = new Date(fromMs).toISOString().slice(0, 10);

    const series = run.nav.map((v, i) => ({
      t: fromMs + i * DAY,
      v: Math.round(v * 1e4) / 1e4,
      sol: Math.round((sol[i] ?? 1) * 1e4) / 1e4,
      ew: Math.round((ew.nav[i] ?? 1) * 1e4) / 1e4,
    }));

    const lastOf = (xs: number[]) => xs[xs.length - 1] ?? 1;
    const ret = lastOf(run.nav) - 1;
    const solRet = lastOf(sol) - 1;
    const ewRet = lastOf(ew.nav) - 1;
    const avgTurnover =
      run.rebalances.slice(1).reduce((a, r) => a + r.turnover, 0) / Math.max(1, run.rebalances.length - 1);

    return NextResponse.json({
      spec,
      summary: describeSpec(spec),
      universe: spec.universe ?? "protocol",
      hasEquities: spec.universe === "equity",
      snapshot: ds.snapshot,
      solPrice,
      cost: COST,
      eligibleNow,
      holdings,
      sol: solOverflow,
      series,
      stats: {
        ret,
        sol: solRet,
        ew: ewRet,
        maxDrawdown: maxDrawdown(run.nav),
        avgTurnover,
        from: fromIso,
        rebalances: run.rebalances.length,
        beatSol: ret > solRet,
      },
      note: null,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
