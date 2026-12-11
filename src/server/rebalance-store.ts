import "server-only";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { addRaw, subRaw } from "@/lib/rebalance-plan";
import type { LegResult } from "@/lib/settlement";
import type { AutoEnrollmentPublic } from "@/lib/rebalance-types";

/** Server-side record: the public shape plus who owns it and which Privy wallet signs for it. */
export type AutoEnrollment = AutoEnrollmentPublic & { userId: string; walletId: string; pendingSwap?: string };
type StoreFile = { version: 1; enrollments: Record<string, AutoEnrollment> };

const storeFile = () => process.env.REBALANCE_STORE_PATH || path.join(process.cwd(), "data", "auto-rebalance.json");

export const enrollmentKey = (userId: string, basketId: string) => `${userId}:${basketId}`;

/** A queued run is only valid for the exact enrollment it was planned against.
 * The same store serializer supplies both snapshots. */
export function mayTrade(expected: AutoEnrollment, current: AutoEnrollment | undefined): boolean {
  return !!current?.enabled && !current.pendingSwap && JSON.stringify(current) === JSON.stringify(expected);
}

export function toPublic(e: AutoEnrollment): AutoEnrollmentPublic {
  return {
    basketId: e.basketId,
    walletAddress: e.walletAddress,
    enabled: e.enabled,
    needsReview: !!e.pendingSwap,
    interval: e.interval,
    driftThresholdPct: e.driftThresholdPct,
    lastMonth: e.lastMonth,
    amounts: e.amounts,
    meta: e.meta,
    invested: e.invested,
    enrolledAt: e.enrolledAt,
    lastCheckedAt: e.lastCheckedAt,
    lastRebalancedAt: e.lastRebalancedAt,
    history: e.history,
  };
}

// One queue per process (kept on globalThis so dev reloads and separately
// bundled routes share it): every read-modify-write runs alone.
const g = globalThis as typeof globalThis & { __folioRebalanceQueue?: Promise<unknown> };
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = (g.__folioRebalanceQueue ?? Promise.resolve()).then(fn, fn);
  g.__folioRebalanceQueue = run.catch(() => {});
  return run;
}

async function load(): Promise<StoreFile> {
  try {
    const j = JSON.parse(await readFile(/*turbopackIgnore: true*/ storeFile(), "utf8")) as StoreFile;
    if (j?.version !== 1 || !j.enrollments || typeof j.enrollments !== "object" || Array.isArray(j.enrollments)) {
      throw new Error("Invalid rebalance store");
    }
    return j;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, enrollments: {} };
    throw e; // a corrupt file is surfaced, never silently replaced
  }
}

async function save(s: StoreFile): Promise<void> {
  const file = storeFile();
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(s, null, 2), { mode: 0o600, flush: true });
    await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true });
  }
}

export function listEnrollments(filter: (e: AutoEnrollment) => boolean = () => true): Promise<AutoEnrollment[]> {
  return serialized(async () => Object.values((await load()).enrollments).filter(filter));
}

export function getEnrollment(userId: string, basketId: string): Promise<AutoEnrollment | undefined> {
  return serialized(async () => (await load()).enrollments[enrollmentKey(userId, basketId)]);
}

/** Atomically replace one record with `fn(current)`; returning null deletes it. */
export function updateEnrollment(
  userId: string,
  basketId: string,
  fn: (cur: AutoEnrollment | undefined) => AutoEnrollment | null,
): Promise<AutoEnrollment | null> {
  return serialized(async () => {
    const s = await load();
    const k = enrollmentKey(userId, basketId);
    const next = fn(s.enrollments[k]);
    if (next) s.enrollments[k] = next;
    else delete s.enrollments[k];
    await save(s);
    return next;
  });
}

/** Delete one basket's record, or every record of the user when basketId is omitted. Returns how many were removed. */
export function removeEnrollments(userId: string, basketId?: string): Promise<number> {
  return serialized(async () => {
    const s = await load();
    const keys = Object.keys(s.enrollments).filter((k) =>
      basketId ? k === enrollmentKey(userId, basketId) : s.enrollments[k].userId === userId,
    );
    for (const k of keys) delete s.enrollments[k];
    if (keys.length) await save(s);
    return keys.length;
  });
}

/** Reserve exactly one submission. A restart cannot convert it back into an unsigned order. */
export function beginSwap(expected: AutoEnrollment, requestId: string) {
  return updateEnrollment(expected.userId, expected.basketId, (current) => {
    if (!current || !mayTrade(expected, current) || !requestId) throw new Error("Enrollment changed");
    return { ...current, pendingSwap: requestId };
  });
}

export async function commitSwap(
  expected: AutoEnrollment,
  requestId: string,
  leg: { inputMint: string; outputMint: string },
  fill: Extract<LegResult, { ok: true }>,
  token?: AutoEnrollment["meta"][string],
) {
  const saved = await updateEnrollment(expected.userId, expected.basketId, (cur) => {
    if (!cur || cur.pendingSwap !== requestId || cur.enrolledAt !== expected.enrolledAt || cur.walletId !== expected.walletId) {
      throw new Error("Enrollment changed after submission");
    }
    const amounts = { ...cur.amounts };
    amounts[leg.inputMint] = subRaw(amounts[leg.inputMint], fill.inAmount);
    if (amounts[leg.inputMint] === "0") delete amounts[leg.inputMint];
    amounts[leg.outputMint] = addRaw(amounts[leg.outputMint], fill.outAmount);
    const meta = { ...cur.meta };
    if (token) meta[leg.outputMint] = token;
    return { ...cur, amounts, meta, pendingSwap: undefined, lastRebalancedAt: new Date().toISOString() };
  });
  if (!saved) throw new Error("Enrollment removed");
  return saved;
}
