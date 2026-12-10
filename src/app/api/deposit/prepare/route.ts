import { PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { USDC_MINT } from "@/lib/rebalance-plan";
import { isMint } from "@/server/jupiter";
import { HttpError, errorResponse, verifyPrivyRequest } from "@/server/privy";
import { getLatestBlockhash } from "@/server/solana";

const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const USDC_KEY = new PublicKey(USDC_MINT);
const USDC_DECIMALS = 6;
const MAX_SOL_LAMPORTS = 1_000n * 1_000_000_000n;
const MAX_USDC_RAW = 1_000_000n * 1_000_000n;

function ataOf(owner: PublicKey, mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()], ASSOCIATED_TOKEN_PROGRAM_ID)[0];
}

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
