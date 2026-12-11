import type { Book, Position, SavedTokenMeta } from "./positions";
import {
  addRaw,
  subRaw,
  LAMPORTS,
  NEW_ACCOUNT_LAMPORTS,
  SOL_MINT,
  SOL_RESERVE_LAMPORTS,
  TX_LAMPORTS,
  USDC_MINT,
  type WalletBalances,
} from "./rebalance-plan";
import type { Leg, LegResult } from "./swaps";

export type TradeLeg = Leg & { label: string; usd: number };
export type Trade = {
  kind: "buy" | "update" | "sell";
  legs: TradeLeg[];
  total: number;
  keepSol?: { raw: bigint; usd: number };
  release?: { mint: string; raw: bigint; usd: number };
  valueBeforeSale?: number;
  unpriced?: boolean;
};
type Buy = Trade & { inputMint: string; budget: bigint };
type Row = { mint: string; symbol: string; weight: number };

/** Allocate the authorized input exactly once, including unswapped SOL.
 * Published weights are rounded individually, so divide by their actual sum.
 * Largest remainders get the leftover base units, ties in published order. */
export function planBuy(rows: Row[], sol: number, total: number, pay: "SOL" | "USDC", solPrice: number): Buy {
  if (pay === "SOL" && !(solPrice > 0)) throw new Error("SOL price unavailable. Use USDC or refresh.");
  const inputMint = pay === "SOL" ? SOL_MINT : USDC_MINT;
  const raw = Math.round(total * (pay === "SOL" ? LAMPORTS / solPrice : 1e6));
  if (!Number.isSafeInteger(raw) || raw <= 0 || total < 1) throw new Error("Enter a valid amount of at least $1.");
  const budget = BigInt(raw);
  const parts = [...rows];
  if (sol > 1e-10) parts.push({ mint: SOL_MINT, symbol: "SOL", weight: sol });
  if (new Set(parts.map((r) => r.mint)).size !== parts.length || rows.some((r) => r.mint === inputMint)) {
    throw new Error("Duplicate mint in basket");
  }
  const sum = parts.reduce((a, r) => a + r.weight, 0);
  if (!Number.isFinite(sol) || !Number.isFinite(sum) || Math.abs(sum - 1) > 0.001 || sol < 0 || parts.some((r) => !(r.weight > 0))) {
    throw new Error("Invalid basket weights");
  }
  const units = parts.map((p) => BigInt(Math.round(p.weight * 1e12)));
  const denominator = units.reduce((a, b) => a + b);
  const split = units.map((w, i) => ({ ...parts[i], raw: (budget * w) / denominator, remainder: (budget * w) % denominator }));
  const remaining = budget - split.reduce((a, p) => a + p.raw, 0n);
  const priority = [...split].sort((a, b) => Number(b.remainder - a.remainder));
  for (let i = 0; i < remaining; i++) priority[i].raw++;
  const legs: TradeLeg[] = [];
  let keepSol: Trade["keepSol"];
  for (const { mint, symbol, raw: amount } of split) {
    if (!amount) throw new Error("Amount too small for every token. Increase the amount.");
    const usd = total * (Number(amount) / raw);
    if (mint === inputMint) keepSol = { raw: amount, usd };
    else legs.push({ key: mint, inputMint, outputMint: mint, amount: String(amount), label: symbol, usd });
  }
  if (!legs.length) throw new Error("No tokens to buy.");
  return { kind: "buy", inputMint, budget, total, legs, keepSol };
}

export function fundingGap(plan: Buy, balance: WalletBalances, reservedSol: bigint) {
  const newAccounts = plan.legs.filter((l) => l.outputMint !== SOL_MINT && !balance.tokens[l.outputMint]).length;
  const fees = Math.max(SOL_RESERVE_LAMPORTS, newAccounts * NEW_ACCOUNT_LAMPORTS + plan.legs.length * TX_LAMPORTS + 1_000_000);
  const sol = reservedSol + BigInt(fees) + (plan.inputMint === SOL_MINT ? plan.budget : 0n) - BigInt(balance.sol);
  const usdc = (plan.inputMint === USDC_MINT ? plan.budget : 0n) - BigInt(balance.tokens[USDC_MINT]?.amount ?? 0);
  return sol > 0n || usdc > 0n ? { needSol: sol > 0n ? sol : 0n, needUsdc: usdc > 0n ? usdc : 0n } : null;
}

/** Shared mints can be short after an external transfer. Divide the balance
 * proportionally across recorded claims, carrying integer dust to the next claim. */
export function allocateBook(book: Book, wallet: WalletBalances | null): Book {
  if (!wallet) return book;
  const totals = new Map<string, bigint>();
  const left = new Map<string, bigint>();
  for (const p of Object.values(book)) {
    for (const [mint, amount] of Object.entries(p.amounts)) {
      totals.set(mint, (totals.get(mint) ?? 0n) + BigInt(amount));
    }
  }
  const allocated: Book = {};
  for (const [id, p] of Object.entries(book)) {
    const amounts: Position["amounts"] = {};
    for (const [mint, raw] of Object.entries(p.amounts)) {
      const remaining = left.get(mint) ?? BigInt(mint === SOL_MINT ? wallet.sol : (wallet.tokens[mint]?.amount ?? 0));
      const claims = totals.get(mint)!;
      const mine = BigInt(raw);
      const share = remaining < claims ? (remaining * mine) / claims : mine;
      amounts[mint] = share.toString();
      left.set(mint, remaining - share);
      totals.set(mint, claims - mine);
    }
    allocated[id] = { ...p, amounts };
  }
  return allocated;
}

export const reservedSol = (book: Book) => Object.values(book).reduce((sum, p) => sum + BigInt(p.amounts[SOL_MINT] ?? 0), 0n);

/** Apply just this confirmed fill. Unsigned legs, failed legs and quotes never
 * enter the book. Keep/release belongs to the first success in this order. */
export function applyFill(
  previous: Position | undefined,
  trade: Trade,
  leg: TradeLeg,
  fill: Extract<LegResult, { ok: true }>,
  first: boolean,
  complete: boolean,
  month: string,
  token?: SavedTokenMeta,
): Position {
  const next: Position = {
    month: previous?.month ?? month,
    invested: previous?.invested ?? 0,
    amounts: { ...previous?.amounts },
    meta: { ...previous?.meta },
  };
  const debit = (mint: string, raw: string | bigint) => {
    const amount = subRaw(next.amounts[mint], raw);
    if (amount === "0") delete next.amounts[mint];
    else next.amounts[mint] = amount;
  };
  if (trade.kind !== "buy") debit(leg.inputMint, fill.inAmount);
  if (trade.kind !== "sell") {
    next.amounts[leg.outputMint] = addRaw(next.amounts[leg.outputMint], fill.outAmount);
    if (token) next.meta![leg.outputMint] = token;
  }
  if (trade.kind === "buy") {
    const known = !previous || previous.invested > 0;
    if (known) next.invested += leg.usd;
    if (first && trade.keepSol) {
      next.amounts[SOL_MINT] = addRaw(next.amounts[SOL_MINT], trade.keepSol.raw);
      if (known) next.invested += trade.keepSol.usd;
    }
  } else if (trade.kind === "sell") {
    if (first && trade.release) debit(trade.release.mint, trade.release.raw);
    const sold = leg.usd + (first ? (trade.release?.usd ?? 0) : 0);
    const value = trade.valueBeforeSale ?? 0;
    if (trade.unpriced)
      next.invested = 0; // unknown cost basis after a partial exit
    else if (value > 0) next.invested = (next.invested * Math.max(0, value - sold)) / value;
  } else if (complete) next.month = month;
  return next;
}
