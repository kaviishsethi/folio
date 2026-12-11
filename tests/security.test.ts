import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AddressLookupTableAccount,
  AddressLookupTableProgram,
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { isMint } from "../src/server/jupiter.ts";
import { redact } from "../src/server/log.ts";
import { checkRateLimit, rateLimitResponse, resetRateLimits } from "../src/server/rate-limit.ts";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  SOL_MINT,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  USDC_MINT,
  ataOf,
  verifyDepositTransaction,
  verifyRebalanceTransaction,
} from "../src/server/tx-verify.ts";

const BLOCKHASH = "11111111111111111111111111111111";
const JUP_V6 = new PublicKey("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");

function buildSignedTx(payer: Keypair, instructions: TransactionInstruction[]): string {
  const msg = new TransactionMessage({
    payerKey: payer.publicKey,
    recentBlockhash: BLOCKHASH,
    instructions,
  }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  tx.sign([payer]);
  return Buffer.from(tx.serialize()).toString("base64");
}

function buildUnsignedTx(payer: PublicKey, instructions: TransactionInstruction[]): string {
  const msg = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: BLOCKHASH,
    instructions,
  }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  return Buffer.from(tx.serialize()).toString("base64");
}

function transferCheckedIx(
  programId: PublicKey,
  source: PublicKey,
  mint: PublicKey,
  dest: PublicKey,
  owner: PublicKey,
  amount: bigint,
  decimals: number,
): TransactionInstruction {
  const data = Buffer.alloc(10);
  data.writeUInt8(12, 0);
  data.writeBigUInt64LE(amount, 1);
  data.writeUInt8(decimals, 9);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: source, isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: dest, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data,
  });
}

function createAtaIx(payer: PublicKey, ata: PublicKey, owner: PublicKey, mint: PublicKey): TransactionInstruction {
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

describe("isMint", () => {
  it("accepts canonical 32-byte Solana addresses and rejects invalid inputs", () => {
    assert.equal(isMint(SOL_MINT), true);
    assert.equal(isMint(USDC_MINT), true);
    assert.equal(isMint(Keypair.generate().publicKey.toBase58()), true);
    assert.equal(isMint(""), false);
    assert.equal(isMint(null), false);
    assert.equal(isMint("0x1234567890abcdef1234567890abcdef"), false);
    assert.equal(isMint("111111111111111111111111111111111"), false);
  });
});

describe("verifyDepositTransaction", () => {
  const sender = Keypair.generate();
  const dest = Keypair.generate().publicKey;
  const attacker = Keypair.generate().publicKey;
  const usdc = new PublicKey(USDC_MINT);

  it("accepts signed SOL and USDC deposits with optional ComputeBudget", () => {
    const solTx = buildSignedTx(sender, [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
      SystemProgram.transfer({ fromPubkey: sender.publicKey, toPubkey: dest, lamports: 1_000_000n }),
    ]);
    assert.doesNotThrow(() => verifyDepositTransaction(solTx, dest.toBase58()));

    const fromAta = ataOf(sender.publicKey, usdc);
    const toAta = ataOf(dest, usdc);
    const usdcTx = buildSignedTx(sender, [
      createAtaIx(sender.publicKey, toAta, dest, usdc),
      transferCheckedIx(TOKEN_PROGRAM_ID, fromAta, usdc, toAta, sender.publicKey, 50_000_000n, 6),
    ]);
    assert.doesNotThrow(() => verifyDepositTransaction(usdcTx, dest.toBase58()));
  });

  it("rejects unsigned, misdirected, arbitrary-program, or no-op transactions", () => {
    const unsigned = buildUnsignedTx(sender.publicKey, [
      SystemProgram.transfer({ fromPubkey: sender.publicKey, toPubkey: dest, lamports: 1_000_000n }),
    ]);
    assert.throws(() => verifyDepositTransaction(unsigned, dest.toBase58()), /signed/);

    const stolenSol = buildSignedTx(sender, [
      SystemProgram.transfer({ fromPubkey: sender.publicKey, toPubkey: attacker, lamports: 1_000_000n }),
    ]);
    assert.throws(() => verifyDepositTransaction(stolenSol, dest.toBase58()), /destination/);

    const stolenUsdc = buildSignedTx(sender, [
      transferCheckedIx(
        TOKEN_PROGRAM_ID,
        ataOf(sender.publicKey, usdc),
        usdc,
        ataOf(attacker, usdc),
        sender.publicKey,
        50_000_000n,
        6,
      ),
    ]);
    assert.throws(() => verifyDepositTransaction(stolenUsdc, dest.toBase58()), /mismatch/);

    const arbitraryProg = buildSignedTx(sender, [
      new TransactionInstruction({
        programId: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
        keys: [],
        data: Buffer.from("hi"),
      }),
    ]);
    assert.throws(() => verifyDepositTransaction(arbitraryProg, dest.toBase58()), /Disallowed program/);

    const cbOnly = buildSignedTx(sender, [ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 })]);
    assert.throws(() => verifyDepositTransaction(cbOnly, dest.toBase58()), /no SOL or USDC transfer/);

    // Verify address lookup table lookups are rejected
    const [, lutAddr] = AddressLookupTableProgram.createLookupTable({
      authority: sender.publicKey,
      payer: sender.publicKey,
      recentSlot: 1,
    });
    const lut = new AddressLookupTableAccount({
      key: lutAddr,
      state: {
        addresses: [attacker],
        deactivationSlot: 18_446_744_073_709_551_615n,
        lastExtendedSlot: 0,
        lastExtendedSlotStartIndex: 0,
      },
    });
    const lutMsg = new TransactionMessage({
      payerKey: sender.publicKey,
      recentBlockhash: BLOCKHASH,
      instructions: [SystemProgram.transfer({ fromPubkey: sender.publicKey, toPubkey: attacker, lamports: 1_000_000n })],
    }).compileToV0Message([lut]);
    const lutTx = new VersionedTransaction(lutMsg);
    lutTx.sign([sender]);
    assert.throws(
      () => verifyDepositTransaction(Buffer.from(lutTx.serialize()).toString("base64"), dest.toBase58()),
      /lookup tables/i,
    );
  });
});

describe("verifyRebalanceTransaction", () => {
  const wallet = Keypair.generate().publicKey;
  const attacker = Keypair.generate().publicKey;
  const usdc = new PublicKey(USDC_MINT);
  const wsol = new PublicKey(SOL_MINT);
  const wsolAta = ataOf(wallet, wsol);
  const jupIx = new TransactionInstruction({ programId: JUP_V6, keys: [{ pubkey: wallet, isSigner: true, isWritable: true }], data: Buffer.from([1, 2, 3]) });

  it("accepts Jupiter swap with ComputeBudget, ATA, SyncNative, and optional wSOL wrap", () => {
    const syncNative = new TransactionInstruction({ programId: TOKEN_PROGRAM_ID, keys: [], data: Buffer.from([17]) });
    const tx = buildUnsignedTx(wallet, [
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1000 }),
      createAtaIx(wallet, wsolAta, wallet, wsol),
      SystemProgram.transfer({ fromPubkey: wallet, toPubkey: wsolAta, lamports: 5_000_000n }),
      syncNative,
      jupIx,
    ]);
    assert.doesNotThrow(() => verifyRebalanceTransaction(tx, wallet.toBase58(), 5_000_000n));
    assert.throws(() => verifyRebalanceTransaction(tx, wallet.toBase58(), 4_999_999n), /exceeds planned/);
    assert.throws(() => verifyRebalanceTransaction(tx, wallet.toBase58(), 0n), /Disallowed System/);
  });

  it("rejects wrong fee payer, missing Jupiter ix, SPL/Token-2022 transfers, and external SOL transfers", () => {
    const wrongPayer = buildUnsignedTx(attacker, [jupIx]);
    assert.throws(() => verifyRebalanceTransaction(wrongPayer, wallet.toBase58(), 0n), /fee payer/);

    const noJup = buildUnsignedTx(wallet, [ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 })]);
    assert.throws(() => verifyRebalanceTransaction(noJup, wallet.toBase58(), 0n), /does not invoke Jupiter/);

    const drainSpl = buildUnsignedTx(wallet, [
      jupIx,
      transferCheckedIx(TOKEN_PROGRAM_ID, ataOf(wallet, usdc), usdc, ataOf(attacker, usdc), wallet, 1000n, 6),
    ]);
    assert.throws(() => verifyRebalanceTransaction(drainSpl, wallet.toBase58(), 0n), /Disallowed SPL Token/);

    const drainT22 = buildUnsignedTx(wallet, [
      jupIx,
      transferCheckedIx(TOKEN_2022_PROGRAM_ID, ataOf(wallet, usdc, TOKEN_2022_PROGRAM_ID), usdc, ataOf(attacker, usdc, TOKEN_2022_PROGRAM_ID), wallet, 1000n, 6),
    ]);
    assert.throws(() => verifyRebalanceTransaction(drainT22, wallet.toBase58(), 0n), /Disallowed Token-2022/);

    const drainSol = buildUnsignedTx(wallet, [
      jupIx,
      SystemProgram.transfer({ fromPubkey: wallet, toPubkey: attacker, lamports: 1_000_000n }),
    ]);
    assert.throws(() => verifyRebalanceTransaction(drainSol, wallet.toBase58(), 5_000_000n), /Disallowed System/);
  });
});

describe("rate limiting & log redaction", () => {
  it("enforces limits, resets after window, and returns 429 with Retry-After", () => {
    resetRateLimits();
    const now = 1_000_000;
    assert.equal(checkRateLimit("k1", 2, 10_000, now).allowed, true);
    assert.equal(checkRateLimit("k1", 2, 10_000, now + 100).allowed, true);
    const blocked = checkRateLimit("k1", 2, 10_000, now + 200);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.retryAfterSec, 10);
    assert.equal(checkRateLimit("k1", 2, 10_000, now + 10_001).allowed, true);

    const req = new Request("http://localhost/api/test", { headers: { "x-forwarded-for": "203.0.113.5" } });
    assert.equal(rateLimitResponse(req, { bucket: "b", limit: 1, windowMs: 60_000 }), null);
    const resp = rateLimitResponse(req, { bucket: "b", limit: 1, windowMs: 60_000 });
    assert.equal(resp?.status, 429);
    assert.ok(resp?.headers.get("Retry-After"));
  });

  it("scrubs secrets from log strings", () => {
    const raw =
      "Error calling https://mainnet.helius-rpc.com/?api-key=secret-123 with Bearer eyJhbGciOi.token CG-AbCdEf12345 wallet-auth:abc123 -----BEGIN PRIVATE KEY-----\nMII\n-----END PRIVATE KEY-----";
    const out = redact(raw);
    assert.equal(out.includes("secret-123"), false);
    assert.equal(out.includes("eyJhbGciOi"), false);
    assert.equal(out.includes("CG-AbCdEf12345"), false);
    assert.equal(out.includes("wallet-auth:abc123"), false);
    assert.equal(out.includes("MII"), false);
    assert.ok(out.includes("[REDACTED]"));
  });
});
