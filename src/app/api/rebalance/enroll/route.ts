import { isRebalanceInterval } from "@/lib/rebalance-types";
import { defaultDriftPct, defaultInterval } from "@/lib/rebalance-plan";
import { isMint } from "@/server/jupiter";
import { getLive } from "@/server/live";
import { HttpError, errorResponse, isPrivySignerConfigured, verifyPrivyRequest } from "@/server/privy";
import { rateLimitResponse } from "@/server/rate-limit";
import { removeEnrollments, toPublic, updateEnrollment, type AutoEnrollment } from "@/server/rebalance-store";
import { U64_MAX } from "@/server/tx-verify";

type Body = {
  basketId?: unknown;
  enabled?: unknown;
  interval?: unknown;
  driftThresholdPct?: unknown;
  amounts?: unknown;
  meta?: unknown;
  invested?: unknown;
  month?: unknown;
};

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

function parseAmounts(x: unknown): AutoEnrollment["amounts"] {
  if (!isRecord(x)) throw new HttpError(400, "amounts must be an object of mint → raw amount");
  const entries = Object.entries(x);
  if (entries.length > 50) throw new HttpError(400, "Too many tokens in amounts");
  const out: AutoEnrollment["amounts"] = {};
  for (const [mint, v] of entries) {
    if (!isMint(mint) || typeof v !== "string" || !/^\d{1,20}$/.test(v) || BigInt(v) > U64_MAX) {
      throw new HttpError(400, `bad amount for ${mint.slice(0, 8)}`);
    }
    if (v !== "0") out[mint] = v;
  }
  return out;
}

function parseMeta(x: unknown): AutoEnrollment["meta"] {
  if (!isRecord(x)) return {};
  const out: AutoEnrollment["meta"] = {};
  for (const [mint, v] of Object.entries(x).slice(0, 50)) {
    if (
      !isMint(mint) ||
      !isRecord(v) ||
      typeof v.id !== "string" ||
      typeof v.symbol !== "string" ||
      typeof v.decimals !== "number" ||
      !Number.isFinite(v.decimals)
    ) {
      continue;
    }
    const image = typeof v.image === "string" && /^https:\/\/[^\s]{1,492}$/i.test(v.image) ? v.image : null;
    out[mint] = {
      id: v.id.slice(0, 100),
      symbol: v.symbol.slice(0, 20),
      name: typeof v.name === "string" ? v.name.slice(0, 100) : undefined,
      decimals: Math.max(0, Math.min(18, Math.floor(v.decimals))),
      image,
    };
  }
  return out;
}

// POST /api/rebalance/enroll {basketId, enabled?, driftThresholdPct?, amounts, meta?, invested?, month?}
// Upserts this user's enrollment; the wallet always comes from Privy, never the body.
export async function POST(req: Request) {
  const limited = rateLimitResponse(req, { bucket: "rebalance-enroll", limit: 30, windowMs: 60_000 });
  if (limited) return limited;

  try {
    const { userId, wallet } = await verifyPrivyRequest(req);
    if (!wallet) throw new HttpError(400, "No Solana account found");
    const body = (await req.json().catch(() => ({}))) as Body;
    if (!body || typeof body.basketId !== "string") throw new HttpError(400, "basketId required");
    if (body.enabled === true && !isPrivySignerConfigured()) throw new HttpError(503, "Auto-rebalancing is unavailable");
    const view = (await getLive()).baskets.find((b) => b.id === body.basketId);
    if (!view) throw new HttpError(404, "Unknown basket");

    const parsedAmounts = body.amounts === undefined ? undefined : parseAmounts(body.amounts);
    if (body.interval !== undefined && !isRebalanceInterval(body.interval)) throw new HttpError(400, "invalid rebalance interval");
    const interval = isRebalanceInterval(body.interval) ? body.interval : undefined;
    const drift = typeof body.driftThresholdPct === "number" && isFinite(body.driftThresholdPct) ? Math.min(50, Math.max(0.5, body.driftThresholdPct)) : undefined;
    const month = typeof body.month === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.month) ? body.month : undefined;
    const invested = typeof body.invested === "number" && isFinite(body.invested) ? Math.max(0, body.invested) : undefined;
    const parsedMeta = parseMeta(body.meta);

    // Resolve cur.amounts inside the serialized lock so updating interval never clobbers a concurrent rebalance.
    const saved = await updateEnrollment(userId, view.id, (cur) => {
      if (cur?.pendingSwap) throw new HttpError(409, "Check wallet activity and remove the paused enrollment before re-enrolling");
      if (cur && (cur.walletId !== wallet.id || cur.walletAddress !== wallet.address)) {
        throw new HttpError(409, "Remove the previous wallet enrollment first");
      }
      if (!cur && body.enabled !== true) throw new HttpError(409, "Explicit enrollment required");
      if (!cur && (!parsedAmounts || Object.keys(parsedAmounts).length === 0)) {
        throw new HttpError(400, "At least one non-zero holding is required to enroll");
      }
      return {
        userId,
        walletId: wallet.id,
        basketId: view.id,
        walletAddress: wallet.address,
        enabled: typeof body.enabled === "boolean" ? body.enabled : (cur?.enabled ?? true),
        interval: interval ?? cur?.interval ?? defaultInterval(view.kind),
        driftThresholdPct: drift ?? cur?.driftThresholdPct ?? defaultDriftPct(view.kind),
        lastMonth: month ?? cur?.lastMonth ?? view.month,
        amounts: parsedAmounts ?? cur!.amounts,
        meta: { ...cur?.meta, ...parsedMeta },
        invested: invested ?? cur?.invested ?? 0,
        enrolledAt: cur?.enrolledAt ?? new Date().toISOString(),
        lastCheckedAt: cur?.lastCheckedAt,
        lastRebalancedAt: cur?.lastRebalancedAt,
        history: cur?.history ?? [],
      };
    });
    return Response.json({ ok: true, enrollment: saved ? toPublic(saved) : null });
  } catch (e) {
    return errorResponse(e);
  }
}

// DELETE /api/rebalance/enroll?basketId=… or ?all=1 → removes this user's enrollment(s).
export async function DELETE(req: Request) {
  const limited = rateLimitResponse(req, { bucket: "rebalance-enroll", limit: 30, windowMs: 60_000 });
  if (limited) return limited;

  try {
    const { userId } = await verifyPrivyRequest(req);
    const q = new URL(req.url).searchParams;
    const basketId = q.get("basketId");
    if (q.get("all") !== "1" && !basketId) throw new HttpError(400, "basketId or all=1 required");
    const removed = await removeEnrollments(userId, q.get("all") === "1" ? undefined : basketId!);
    return Response.json({ ok: true, removed });
  } catch (e) {
    return errorResponse(e);
  }
}
