import { HttpError, errorResponse, verifyPrivyRequest } from "@/server/privy";
import { sendAndConfirmSignedTx } from "@/server/solana";

// POST /api/deposit/send {signedTransaction} → broadcasts & confirms a user-signed deposit tx.
export async function POST(req: Request) {
  try {
    await verifyPrivyRequest(req);
    const body = (await req.json().catch(() => ({}))) as { signedTransaction?: unknown };
    if (typeof body.signedTransaction !== "string" || body.signedTransaction.length < 64 || body.signedTransaction.length > 4000) {
      throw new HttpError(400, "Invalid signedTransaction");
    }
    const signature = await sendAndConfirmSignedTx(body.signedTransaction);
    return Response.json({ ok: true, signature });
  } catch (e) {
    return errorResponse(e);
  }
}
