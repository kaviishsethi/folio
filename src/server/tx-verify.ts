import "server-only";
import { PublicKey, SystemProgram, VersionedTransaction } from "@solana/web3.js";

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const TOKEN_2022_PROGRAM_ID = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const COMPUTE_BUDGET_PROGRAM_ID = new PublicKey("ComputeBudget111111111111111111111111111111");
export const JUPITER_PROGRAM_IDS = new Set([
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
  "61DFfeTKM7trxYcPQCM78bJ794ddZprZpAwAnLiwTpYH",
]);

export const MAX_SOL_LAMPORTS = 1_000n * 1_000_000_000n;
export const MAX_USDC_RAW = 1_000_000n * 1_000_000n;
export const U64_MAX = 18_446_744_073_709_551_615n;

const USDC_DECIMALS = 6;
const SYSTEM_TRANSFER_IX = 2;
const TOKEN_CLOSE_ACCOUNT_IX = 9;
const TOKEN_TRANSFER_CHECKED_IX = 12;
const TOKEN_SYNC_NATIVE_IX = 17;
const TOKEN_INITIALIZE_ACCOUNT3_IX = 18;

/** Strict base64 check with length bounds so malformed payloads fail before decoding. */
export function isStrictBase64(s: string, minLen: number, maxLen: number): boolean {
  return s.length >= minLen && s.length <= maxLen && s.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(s);
}

/** Derive the canonical Associated Token Account address for `(owner, mint, tokenProgram)`. */
export function ataOf(owner: PublicKey, mint: PublicKey, tokenProgram = TOKEN_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], ASSOCIATED_TOKEN_PROGRAM_ID)[0];
}

function decodeVersionedTx(base64: string): VersionedTransaction {
  if (!isStrictBase64(base64, 64, 4000)) {
    throw new Error("Invalid transaction encoding");
  }
  try {
    return VersionedTransaction.deserialize(Buffer.from(base64, "base64"));
  } catch {
    throw new Error("Malformed Solana transaction");
  }
}

/**
 * Verify that a user-signed deposit transaction only performs expected SOL or USDC
 * transfers into the authenticated user's own wallet (plus optional ComputeBudget / USDC ATA create).
 */
export function verifyDepositTransaction(signedBase64: string, expectedDestinationOwner: string): void {
  const tx = decodeVersionedTx(signedBase64);
  if (!tx.signatures.some((sig) => sig.some((b) => b !== 0))) {
    throw new Error("Deposit transaction must be signed");
  }
  if (tx.message.addressTableLookups.length > 0) {
    throw new Error("Address lookup tables are not permitted in deposit transactions");
  }

  const ixs = tx.message.compiledInstructions;
  if (ixs.length < 1 || ixs.length > 6) {
    throw new Error("Unexpected number of instructions in deposit transaction");
  }

  const keys = tx.message.staticAccountKeys;
  const destOwner = new PublicKey(expectedDestinationOwner);
  const usdcMint = new PublicKey(USDC_MINT);
  const expectedUsdcAta = ataOf(destOwner, usdcMint, TOKEN_PROGRAM_ID);

  let hasDeposit = false;
  for (const ix of ixs) {
    if (ix.programIdIndex >= keys.length) throw new Error("Invalid program index");
    for (const idx of ix.accountKeyIndexes) {
      if (idx >= keys.length) throw new Error("Invalid account index");
    }

    const prog = keys[ix.programIdIndex];
    const data = Buffer.from(ix.data);

    if (prog.equals(COMPUTE_BUDGET_PROGRAM_ID)) continue;

    if (prog.equals(SystemProgram.programId)) {
      if (data.length !== 12 || data.readUInt32LE(0) !== SYSTEM_TRANSFER_IX || ix.accountKeyIndexes.length < 2) {
        throw new Error("Only System Transfer instructions are allowed for SOL deposits");
      }
      const dest = keys[ix.accountKeyIndexes[1]];
      if (!dest.equals(destOwner)) {
        throw new Error("Deposit destination does not match your wallet");
      }
      const lamports = data.readBigUInt64LE(4);
      if (lamports <= 0n || lamports > MAX_SOL_LAMPORTS) {
        throw new Error("SOL deposit amount out of bounds");
      }
      hasDeposit = true;
      continue;
    }

    if (prog.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
      if (data.length > 1 || (data.length === 1 && data[0] !== 0 && data[0] !== 1) || ix.accountKeyIndexes.length < 6) {
        throw new Error("Invalid associated token account instruction");
      }
      const ata = keys[ix.accountKeyIndexes[1]];
      const owner = keys[ix.accountKeyIndexes[2]];
      const mint = keys[ix.accountKeyIndexes[3]];
      const tokenProg = keys[ix.accountKeyIndexes[5]];
      if (!ata.equals(expectedUsdcAta) || !owner.equals(destOwner) || !mint.equals(usdcMint) || !tokenProg.equals(TOKEN_PROGRAM_ID)) {
        throw new Error("ATA creation target does not match your USDC account");
      }
      continue;
    }

    if (prog.equals(TOKEN_PROGRAM_ID)) {
      if (data.length !== 10 || data[0] !== TOKEN_TRANSFER_CHECKED_IX || ix.accountKeyIndexes.length < 4) {
        throw new Error("Only SPL TransferChecked instructions are allowed for USDC deposits");
      }
      const mint = keys[ix.accountKeyIndexes[1]];
      const dest = keys[ix.accountKeyIndexes[2]];
      if (!mint.equals(usdcMint) || !dest.equals(expectedUsdcAta) || data[9] !== USDC_DECIMALS) {
        throw new Error("USDC deposit destination or mint mismatch");
      }
      const amount = data.readBigUInt64LE(1);
      if (amount <= 0n || amount > MAX_USDC_RAW) {
        throw new Error("USDC deposit amount out of bounds");
      }
      hasDeposit = true;
      continue;
    }

    throw new Error(`Disallowed program in deposit transaction: ${prog.toBase58()}`);
  }

  if (!hasDeposit) {
    throw new Error("Deposit transaction contains no SOL or USDC transfer");
  }
}

/**
 * Defense-in-depth check on Jupiter transactions before signing with the
 * delegated Privy session key: verifies fee payer, Jupiter invocation, and blocks
 * arbitrary token transfers/burns/approvals or external SOL transfers.
 */
export function verifyRebalanceTransaction(unsignedBase64: string, walletAddress: string, nativeInput: bigint): void {
  const tx = decodeVersionedTx(unsignedBase64);
  const keys = tx.message.staticAccountKeys;
  const walletKey = new PublicKey(walletAddress);
  if (keys.length === 0 || !keys[0].equals(walletKey)) {
    throw new Error("Rebalance transaction fee payer does not match delegated wallet");
  }

  const wsolAta = ataOf(walletKey, new PublicKey(SOL_MINT), TOKEN_PROGRAM_ID);
  const ixs = tx.message.compiledInstructions;
  if (ixs.length === 0) throw new Error("Empty rebalance transaction");

  let wrapped = 0n;
  let hasJupiterIx = false;
  for (const ix of ixs) {
    if (ix.programIdIndex >= keys.length) {
      throw new Error("Rebalance instruction program must be a static account key");
    }
    const prog = keys[ix.programIdIndex];
    const progId = prog.toBase58();
    const data = Buffer.from(ix.data);

    if (JUPITER_PROGRAM_IDS.has(progId)) {
      hasJupiterIx = true;
      continue;
    }
    if (prog.equals(COMPUTE_BUDGET_PROGRAM_ID) || prog.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
      continue;
    }
    if ((prog.equals(TOKEN_PROGRAM_ID) || prog.equals(TOKEN_2022_PROGRAM_ID)) && data[0] === TOKEN_CLOSE_ACCOUNT_IX) {
      if (ix.accountKeyIndexes[1] !== 0 || ix.accountKeyIndexes[2] !== 0) {
        throw new Error("Account closure must return rent to the delegated wallet");
      }
    }
    if (prog.equals(TOKEN_PROGRAM_ID)) {
      const tag = data[0];
      if (tag !== TOKEN_SYNC_NATIVE_IX && tag !== TOKEN_CLOSE_ACCOUNT_IX && tag !== TOKEN_INITIALIZE_ACCOUNT3_IX) {
        throw new Error(`Disallowed SPL Token instruction (${tag ?? "empty"}) in rebalance transaction`);
      }
      continue;
    }
    if (prog.equals(TOKEN_2022_PROGRAM_ID)) {
      const tag = data[0];
      if (tag !== TOKEN_CLOSE_ACCOUNT_IX && tag !== TOKEN_INITIALIZE_ACCOUNT3_IX) {
        throw new Error(`Disallowed Token-2022 instruction (${tag ?? "empty"}) in rebalance transaction`);
      }
      continue;
    }
    if (prog.equals(SystemProgram.programId)) {
      if (
        nativeInput <= 0n ||
        data.length !== 12 ||
        data.readUInt32LE(0) !== SYSTEM_TRANSFER_IX ||
        ix.accountKeyIndexes.length !== 2 ||
        ix.accountKeyIndexes[0] !== 0 ||
        ix.accountKeyIndexes[1] >= keys.length ||
        !keys[ix.accountKeyIndexes[1]].equals(wsolAta)
      ) {
        throw new Error("Disallowed System Program instruction in rebalance transaction");
      }
      wrapped += data.readBigUInt64LE(4);
      if (wrapped > nativeInput) throw new Error("SOL wrap exceeds planned input");
      continue;
    }
    throw new Error(`Disallowed program in rebalance transaction: ${progId}`);
  }

  if (!hasJupiterIx) {
    throw new Error("Rebalance transaction does not invoke Jupiter");
  }
}
