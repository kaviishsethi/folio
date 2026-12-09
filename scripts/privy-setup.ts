// One-command Privy signer & Jupiter-only policy bootstrap:
//   npm run privy:setup
// Reads NEXT_PUBLIC_PRIVY_APP_ID + PRIVY_APP_SECRET from .env.local, generates a local
// P-256 keypair (private key never leaves this machine), registers a Privy Key Quorum
// and a Jupiter-only Solana policy, and saves the resulting IDs + key to .env.local.
import fs from "node:fs";
import path from "node:path";
import { PrivyClient, generateP256KeyPair } from "@privy-io/node";

const envPath = path.join(process.cwd(), ".env.local");
const force = process.argv.includes("--force");
if (fs.existsSync(envPath)) process.loadEnvFile(envPath);

function upsertEnv(file: string, updates: Record<string, string>) {
  const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const lines = existing ? existing.split(/\r?\n/) : [];
  const remaining = new Map(Object.entries(updates));
  const next = lines.map((line) => {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (m && remaining.has(m[1])) {
      const val = remaining.get(m[1])!;
      remaining.delete(m[1]);
      return `${m[1]}=${val}`;
    }
    return line;
  });
  for (const [k, v] of remaining) next.push(`${k}=${v}`);
  const out = next.join("\n").replace(/\n+$/, "") + "\n";
  fs.writeFileSync(file, out, { mode: 0o600 });
}

const appId = process.env.PRIVY_APP_ID ?? process.env.NEXT_PUBLIC_PRIVY_APP_ID;
const appSecret = process.env.PRIVY_APP_SECRET;

if (!appId || !appSecret) {
  console.error("Missing NEXT_PUBLIC_PRIVY_APP_ID or PRIVY_APP_SECRET in .env.local.");
  console.error("Add those two values from dashboard.privy.io first, then re-run: npm run privy:setup");
  process.exit(1);
}

if (!force && process.env.NEXT_PUBLIC_PRIVY_SIGNER_ID && process.env.PRIVY_AUTHORIZATION_PRIVATE_KEY) {
  console.log("Signer already configured in .env.local:");
  console.log(`  NEXT_PUBLIC_PRIVY_SIGNER_ID=${process.env.NEXT_PUBLIC_PRIVY_SIGNER_ID}`);
  if (process.env.NEXT_PUBLIC_PRIVY_POLICY_ID) console.log(`  NEXT_PUBLIC_PRIVY_POLICY_ID=${process.env.NEXT_PUBLIC_PRIVY_POLICY_ID}`);
  console.log("Pass --force to rotate and register a brand-new key quorum & policy.");
  process.exit(0);
}

const privy = new PrivyClient({ appId, appSecret });

console.log("1/3 Generating local P-256 authorization keypair…");
const keypair = await generateP256KeyPair();

console.log("2/3 Registering Privy Key Quorum (threshold 1)…");
const quorum = await privy.keyQuorums().create({
  display_name: "folio-rebalancer",
  authorization_threshold: 1,
  public_keys: [keypair.publicKey],
});

console.log("3/3 Creating Jupiter-only Solana policy…");
let policyId = force ? "" : (process.env.NEXT_PUBLIC_PRIVY_POLICY_ID ?? "");
try {
  const policy = await privy.policies().create({
    version: "1.0",
    name: "folio: Jupiter swaps only",
    chain_type: "solana",
    rules: [
      {
        name: "Jupiter swap programs",
        method: "signTransaction",
        action: "ALLOW",
        conditions: [
          {
            field_source: "solana_program_instruction",
            field: "programId",
            operator: "in",
            value: ["JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", "61DFfeTKM7trxYcPQCM78bJ794ddZprZpAwAnLiwTpYH"],
          },
        ],
      },
      {
        name: "Compute budget",
        method: "signTransaction",
        action: "ALLOW",
        conditions: [
          {
            field_source: "solana_program_instruction",
            field: "programId",
            operator: "eq",
            value: "ComputeBudget111111111111111111111111111111",
          },
        ],
      },
      {
        name: "Create token accounts & Token-2022",
        method: "signTransaction",
        action: "ALLOW",
        conditions: [
          {
            field_source: "solana_program_instruction",
            field: "programId",
            operator: "in",
            value: ["ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"],
          },
        ],
      },
      {
        name: "Wrap and unwrap SOL only",
        method: "signTransaction",
        action: "ALLOW",
        conditions: [
          {
            field_source: "solana_token_program_instruction",
            field: "instructionName",
            operator: "in",
            value: ["SyncNative", "CloseAccount", "InitializeAccount3"],
          },
        ],
      },
    ],
  });
  policyId = policy.id;
} catch (e) {
  console.warn("Could not auto-create policy (you can still create it in the Privy Dashboard):", (e as Error).message);
}

const updates: Record<string, string> = {
  NEXT_PUBLIC_PRIVY_SIGNER_ID: quorum.id,
  PRIVY_AUTHORIZATION_PRIVATE_KEY: keypair.privateKey,
};
if (policyId) updates.NEXT_PUBLIC_PRIVY_POLICY_ID = policyId;

upsertEnv(envPath, updates);
console.log("\nDone! Saved to .env.local (private key written silently):");
console.log(`  NEXT_PUBLIC_PRIVY_SIGNER_ID=${quorum.id}`);
if (policyId) console.log(`  NEXT_PUBLIC_PRIVY_POLICY_ID=${policyId}`);
console.log("\nRestart `npm run dev` (or rebuild) so Next.js picks up the new NEXT_PUBLIC_* values.");
