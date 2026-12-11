// Shared by the server rebalancer and the client UI. Plain data only.

export type RebalanceStatus = "ok" | "partial" | "skipped" | "error";
export type RebalanceTrigger = "cron" | "manual";
export type RebalanceInterval = "15m" | "hourly" | "daily" | "weekly" | "monthly";

export const REBALANCE_INTERVALS: { id: RebalanceInterval; label: string; shortLabel: string; ms: number }[] = [
  { id: "15m", label: "Every 15m", shortLabel: "15m", ms: 15 * 60_000 },
  { id: "hourly", label: "Hourly", shortLabel: "1h", ms: 60 * 60_000 },
  { id: "daily", label: "Daily", shortLabel: "Daily", ms: 24 * 60 * 60_000 },
  { id: "weekly", label: "Weekly", shortLabel: "Weekly", ms: 7 * 24 * 60 * 60_000 },
  { id: "monthly", label: "Monthly", shortLabel: "Monthly", ms: 30 * 24 * 60 * 60_000 },
];

export function isRebalanceInterval(x: unknown): x is RebalanceInterval {
  return typeof x === "string" && REBALANCE_INTERVALS.some((i) => i.id === x);
}

export type RebalanceSwapLog = {
  label: string;
  inputMint: string;
  outputMint: string;
  usd: number;
  ok: boolean;
  signature?: string;
  error?: string;
};

export type RebalanceHistoryEntry = {
  at: string; // ISO time
  trigger: RebalanceTrigger;
  status: RebalanceStatus;
  summary: string;
  swapUsd: number;
  swaps: RebalanceSwapLog[];
};

export type AutoEnrollmentPublic = {
  basketId: string;
  walletAddress: string;
  enabled: boolean;
  needsReview?: boolean;
  interval?: RebalanceInterval;
  driftThresholdPct: number;
  lastMonth: string; // rebalance date (ISO) the holdings follow
  amounts: Record<string, string>; // mint → raw amount owned by this basket
  meta: Record<string, { id: string; symbol: string; name?: string; decimals: number; image?: string | null }>;
  invested: number;
  enrolledAt: string;
  lastCheckedAt?: string;
  lastRebalancedAt?: string;
  history: RebalanceHistoryEntry[];
};

export type RebalanceRunResult = {
  basketId: string;
  walletAddress: string;
  status: RebalanceStatus;
  summary: string;
  swapUsd: number;
  swaps: RebalanceSwapLog[];
  enrollment?: AutoEnrollmentPublic;
};

export type RebalanceStatusResponse = {
  configured: boolean;
  signerConfigured: boolean;
  wallet: { id: string; address: string; delegated: boolean } | null;
  enrollments: AutoEnrollmentPublic[];
};
