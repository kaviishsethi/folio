import "server-only";

type Bucket = { count: number; resetAt: number };

const MAX_ENTRIES = 10_000;
const g = globalThis as typeof globalThis & { __folioRateLimits?: Map<string, Bucket> };
const store = (g.__folioRateLimits ??= new Map<string, Bucket>());

/** Best-effort client IP from reverse-proxy headers, bounded in length. */
export function getClientIp(req: Request): string {
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (fwd) return fwd.slice(0, 64);
  return "local";
}

function evictIfFull(now: number) {
  if (store.size < MAX_ENTRIES) return;
  for (const [k, v] of store) {
    if (v.resetAt <= now) store.delete(k);
  }
  if (store.size < MAX_ENTRIES) return;
  for (const k of store.keys()) {
    store.delete(k);
    if (store.size < MAX_ENTRIES) break;
  }
}

/** Fixed-window counter with bounded map size so memory cannot grow unbounded under abuse. */
export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): { allowed: boolean; remaining: number; retryAfterSec: number } {
  const entry = store.get(key);
  if (!entry || entry.resetAt <= now) {
    if (entry) store.delete(key);
    evictIfFull(now);
    store.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: Math.max(0, limit - 1), retryAfterSec: Math.max(1, Math.ceil(windowMs / 1000)) };
  }
  const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
  if (entry.count >= limit) {
    return { allowed: false, remaining: 0, retryAfterSec };
  }
  entry.count += 1;
  store.delete(key);
  store.set(key, entry);
  return { allowed: true, remaining: Math.max(0, limit - entry.count), retryAfterSec };
}

/** Returns a 429 JSON response when the caller exceeds `limit` within `windowMs`, or null when allowed. */
export function rateLimitResponse(
  req: Request,
  opts: { bucket: string; limit: number; windowMs: number; keySuffix?: string },
): Response | null {
  const identity = opts.keySuffix ?? getClientIp(req);
  const res = checkRateLimit(`${opts.bucket}:${identity}`, opts.limit, opts.windowMs);
  if (res.allowed) return null;
  return Response.json(
    { error: "Too many requests. Try again shortly." },
    {
      status: 429,
      headers: {
        "Retry-After": String(res.retryAfterSec),
        "X-RateLimit-Remaining": "0",
      },
    },
  );
}

/** Clear all in-memory rate-limit counters (intended for unit tests). */
export function resetRateLimits(): void {
  store.clear();
}
