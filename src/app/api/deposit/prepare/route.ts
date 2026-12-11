import { PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { isMint } from "@/server/jupiter";
import { HttpError, errorResponse, verifyPrivyRequest } from "@/server/privy";
import { rateLimitResponse } from "@/server/rate-limit";
import { getLatestBlockhash } from "@/server/solana";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  MAX_SOL_LAMPORTS,
  MAX_USDC_RAW,
  TOKEN_PROGRAM_ID,
  USDC_MINT,
  ataOf,
} from "@/server/tx-verify";

const USDC_KEY = new PublicKey(USDC_MINT);
const USDC_DECIMALS = 6;

function createAtaIdempotentIx(payer: PublicKey, ata: PublicKey, owner: PublicKey, mint: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: ASSOCIATED_TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: ata, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]),
  });
}

function transferCheckedIx(source: PublicKey, mint: PublicKey, dest: PublicKey, owner: PublicKey, amount: bigint, decimals: number): TransactionInstruction {
  const data = Buffer.alloc(10);
  data.writeUInt8(12, 0); // SPL Token TransferChecked
  data.writeBigUInt64LE(amount, 1);
  data.writeUInt8(decimals, 9);
  return new TransactionInstruction({
    programId: TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: source, isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: dest, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data,
  });
}

function parseNonNegInt(v: unknown, max: bigint, name: string): bigint {
  if (v === undefined || v === null || v === 0 || v === "0") return 0n;
  const s = typeof v === "number" && Number.isSafeInteger(v) ? String(v) : typeof v === "string" ? v : "";
  if (!/^\d{1,20}$/.test(s)) throw new HttpError(400, `Invalid ${name}`);
  const n = BigInt(s);
  if (n > max) throw new HttpError(400, `${name} exceeds limit`);
  return n;
}

// POST /api/deposit/prepare {from, solLamports?, usdcRaw?} → unsigned v0 tx funding the authenticated user's account.
export async function POST(req: Request) {
  const limited = rateLimitResponse(req, { bucket: "deposit-prepare", limit: 20, windowMs: 60_000 });
  if (limited) return limited;

  try {
    const { wallet } = await verifyPrivyRequest(req);
    if (!wallet) throw new HttpError(400, "No Solana account found");
    const body = (await req.json().catch(() => ({}))) as { from?: unknown; solLamports?: unknown; usdcRaw?: unknown };
    if (typeof body.from !== "string" || !isMint(body.from)) throw new HttpError(400, "Valid sender wallet required");
    if (body.from === wallet.address) throw new HttpError(400, "Sender and destination are identical");

    const solLamports = parseNonNegInt(body.solLamports, MAX_SOL_LAMPORTS, "solLamports");
    const usdcRaw = parseNonNegInt(body.usdcRaw, MAX_USDC_RAW, "usdcRaw");
    if (solLamports === 0n && usdcRaw === 0n) throw new HttpError(400, "Nothing to deposit");

    const from = new PublicKey(body.from);
    const to = new PublicKey(wallet.address);
    const instructions: TransactionInstruction[] = [];

    if (solLamports > 0n) {
      instructions.push(SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports: solLamports }));
    }
    if (usdcRaw > 0n) {
      const fromAta = ataOf(from, USDC_KEY);
      const toAta = ataOf(to, USDC_KEY);
      instructions.push(createAtaIdempotentIx(from, toAta, to, USDC_KEY));
      instructions.push(transferCheckedIx(fromAta, USDC_KEY, toAta, from, usdcRaw, USDC_DECIMALS));
    }

    const { blockhash } = await getLatestBlockhash();
    const msg = new TransactionMessage({ payerKey: from, recentBlockhash: blockhash, instructions }).compileToV0Message();
    const tx = new VersionedTransaction(msg);
    return Response.json({ transaction: Buffer.from(tx.serialize()).toString("base64"), to: wallet.address });
  } catch (e) {
    return errorResponse(e);
  }
}
