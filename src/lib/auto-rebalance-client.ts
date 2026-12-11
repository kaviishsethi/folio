"use client";
// Typed calls to /api/rebalance/*. Every call carries the user's Privy access token;
// the server resolves the wallet from it, never from the request body.
import type { AutoEnrollmentPublic, RebalanceInterval, RebalanceRunResult, RebalanceStatusResponse } from "@/lib/rebalance-types";

export type { RebalanceInterval, RebalanceRunResult, RebalanceStatusResponse };
export type AutoEnrollment = AutoEnrollmentPublic;

export type EnrollInput = {
  basketId: string;
  enabled?: boolean;
  interval?: RebalanceInterval;
  driftThresholdPct?: number;
  month?: string;
  amounts?: Record<string, string>;
  meta?: AutoEnrollment["meta"];
  invested?: number;
};

async function call<T>(path: string, accessToken: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { Authorization: `Bearer ${accessToken}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    cache: "no-store",
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error((body && typeof body.error === "string" && body.error) || `Request failed (${res.status})`);
  return body as T;
}

export const fetchRebalanceStatus = (accessToken: string) => call<RebalanceStatusResponse>("/api/rebalance/status", accessToken);

export const enrollAutoRebalance = (accessToken: string, input: EnrollInput) =>
  call<{ ok: true; enrollment: AutoEnrollment }>("/api/rebalance/enroll", accessToken, { method: "POST", body: JSON.stringify(input) });

/** One basket, or every enrollment for this wallet when `basketId` is omitted. */
export const unenrollAutoRebalance = (accessToken: string, basketId?: string) =>
  call<{ ok: true }>(`/api/rebalance/enroll?${basketId ? `basketId=${encodeURIComponent(basketId)}` : "all=1"}`, accessToken, { method: "DELETE" });

export const runAutoRebalanceNow = (accessToken: string, basketId?: string) =>
  call<{ ok: true; results: RebalanceRunResult[] }>("/api/rebalance/run", accessToken, { method: "POST", body: JSON.stringify(basketId ? { basketId } : { all: true }) });

/** Fired after any enrollment or signer change so every status view refetches. */
export const REBALANCE_CHANGED = "folio:rebalance-changed";
export const notifyRebalanceChanged = () => window.dispatchEvent(new Event(REBALANCE_CHANGED));
