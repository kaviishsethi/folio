import { readableSwapError } from "./rebalance-plan";

export type Order = {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  requestId: string;
  transaction: string;
  errorMessage?: string;
  errorCode?: number;
  error?: string;
};
export type LegResult =
  | { ok: true; signature: string; inAmount: string; outAmount: string }
  | { ok: false; error: string; uncertain?: boolean; signature?: string };

function raw(v: unknown): v is string {
  return typeof v === "string" && /^[1-9]\d{0,19}$/.test(v) && BigInt(v) <= (1n << 64n) - 1n;
}

export function checkOrder(o: Partial<Order>, leg: { inputMint: string; outputMint: string; amount: string }) {
  if (
    o?.errorCode != null ||
    o?.errorMessage ||
    o?.error ||
    typeof o?.transaction !== "string" ||
    !o.transaction ||
    typeof o.requestId !== "string" ||
    !o.requestId.trim()
  ) {
    throw new Error(readableSwapError(String(o?.errorMessage || o?.error || "No route"), 100));
  }
  checkQuote(o, leg);
}

export function checkQuote(o: Partial<Order>, leg: { inputMint: string; outputMint: string; amount: string }) {
  if (
    o.errorCode != null ||
    o.error ||
    o.errorMessage ||
    o.inputMint !== leg.inputMint ||
    o.outputMint !== leg.outputMint ||
    o.inAmount !== leg.amount ||
    !raw(o.inAmount) ||
    !raw(o.outAmount)
  ) {
    throw new Error("Quote does not match the requested swap");
  }
}

/** A timeout after submission does not establish that a transaction failed.
 * Never substitute an estimate for a fill or offer a fresh signature on an unknown outcome. */
export function settlement(body: unknown, expectedInput: string): LegResult {
  const data = body as Record<string, unknown> | null;
  const signature =
    typeof data?.signature === "string" && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(data.signature) ? data.signature : undefined;
  const input = data?.inputAmountResult ?? data?.totalInputAmount;
  const output = data?.outputAmountResult ?? data?.totalOutputAmount;
  if (data?.status === "Success" && signature && raw(input) && input === expectedInput && raw(output)) {
    return { ok: true, signature, inAmount: input, outAmount: output };
  }
  return { ok: false, uncertain: true, signature, error: "Settlement unconfirmed. Check wallet activity before trading again." };
}
