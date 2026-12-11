import { HttpError, errorResponse, verifyPrivyRequest } from "@/server/privy";
import { rateLimitResponse } from "@/server/rate-limit";
import { sendAndConfirmSignedTx } from "@/server/solana";
import { verifyDepositTransaction } from "@/server/tx-verify";

// POST /api/deposit/send {signedTransaction} → verifies destination/instructions, then broadcasts & confirms a user-signed deposit tx.
export async function POST(req: Request) {
  const limited = rateLimitResponse(req, { bucket: "deposit-send", limit: 20, windowMs: 60_000 });
  if (limited) return limited;

  try {
    const { wallet } = await verifyPrivyRequest(req);
    if (!wallet) throw new HttpError(400, "No Solana account found");
    const body = (await req.json().catch(() => ({}))) as { signedTransaction?: unknown };
    if (typeof body.signedTransaction !== "string") {
      throw new HttpError(400, "Invalid signedTransaction");
    }
    try {
      verifyDepositTransaction(body.signedTransaction, wallet.address);
    } catch (e) {
      throw new HttpError(400, e instanceof Error ? e.message : "Invalid deposit transaction");
    }
    const signature = await sendAndConfirmSignedTx(body.signedTransaction);
    return Response.json({ ok: true, signature });
  } catch (e) {
    return errorResponse(e);
  }
}
