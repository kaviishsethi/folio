import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AutoEnrollmentPublic } from "@/lib/rebalance-types";

/** Server-side record: the public shape plus who owns it and which Privy wallet signs for it. */
export type AutoEnrollment = AutoEnrollmentPublic & { userId: string; walletId: string };
type StoreFile = { version: 1; enrollments: Record<string, AutoEnrollment> };

const storeFile = () => process.env.REBALANCE_STORE_PATH || path.join(process.cwd(), "data", "auto-rebalance.json");

export const enrollmentKey = (userId: string, basketId: string) => `${userId}:${basketId}`;

export function toPublic(e: AutoEnrollment): AutoEnrollmentPublic {
  return {
    basketId: e.basketId,
    walletAddress: e.walletAddress,
    enabled: e.enabled,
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
    return j && typeof j.enrollments === "object" ? j : { version: 1, enrollments: {} };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, enrollments: {} };
    throw e; // a corrupt file is surfaced, never silently replaced
  }
}

async function save(s: StoreFile): Promise<void> {
  const file = storeFile();
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeFile(tmp, JSON.stringify(s, null, 2), { mode: 0o600 });
  await rename(tmp, file); // atomic on the same filesystem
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
    const keys = Object.keys(s.enrollments).filter((k) => (basketId ? k === enrollmentKey(userId, basketId) : s.enrollments[k].userId === userId));
    for (const k of keys) delete s.enrollments[k];
    if (keys.length) await save(s);
    return keys.length;
  });
}
