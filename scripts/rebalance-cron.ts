// Run every enabled auto-rebalance once against the local app:
//   node scripts/rebalance-cron.ts
// Reads REBALANCE_CRON_SECRET (and PORT) from .env.local; the app must be running.
import { existsSync } from "node:fs";

const envFile = new URL("../.env.local", import.meta.url).pathname;
if (existsSync(envFile)) process.loadEnvFile(envFile);

const secret = process.env.REBALANCE_CRON_SECRET;
if (!secret) {
  console.error("REBALANCE_CRON_SECRET missing (put it in .env.local)");
  process.exit(1);
}
const url = `http://127.0.0.1:${process.env.PORT || 3000}/api/rebalance/cron`;
const now = () => new Date().toISOString();

type Result = { basketId: string; walletAddress: string; status: string; summary: string; swapUsd: number };
try {
  const res = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${secret}` } });
  const j = (await res.json().catch(() => ({}))) as { checked?: number; rebalanced?: number; results?: Result[]; error?: string };
  if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
  console.log(`${now()} checked ${j.checked}, rebalanced ${j.rebalanced}`);
  for (const r of j.results ?? []) {
    const who = `${r.walletAddress.slice(0, 4)}…${r.walletAddress.slice(-4)}`;
    const usd = r.swapUsd ? ` ($${r.swapUsd.toFixed(2)})` : "";
    console.log(`  ${r.status.padEnd(7)} ${r.basketId} ${who}  ${r.summary}${usd}`);
  }
} catch (e) {
  console.error(`${now()} rebalance cron failed: ${(e as Error).message}`);
  process.exit(1);
}
