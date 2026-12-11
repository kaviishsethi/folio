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

let signerId = force ? "" : process.env.NEXT_PUBLIC_PRIVY_SIGNER_ID;
let privateKey = force ? "" : process.env.PRIVY_AUTHORIZATION_PRIVATE_KEY;
let policyId = force ? "" : process.env.NEXT_PUBLIC_PRIVY_POLICY_ID;
if (signerId && privateKey && policyId) {
  console.log("Signer and policy already configured. Use --force only to rotate both.");
  process.exit(0);
}

const privy = new PrivyClient({ appId, appSecret });
if (!signerId || !privateKey) {
  const keypair = await generateP256KeyPair();
  const quorum = await privy.keyQuorums().create({
    display_name: "folio-rebalancer",
    authorization_threshold: 1,
    public_keys: [keypair.publicKey],
  });
  signerId = quorum.id;
  privateKey = keypair.privateKey;
}

if (!policyId) {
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
          name: "Create token accounts",
          method: "signTransaction",
          action: "ALLOW",
          conditions: [
            {
              field_source: "solana_program_instruction",
              field: "programId",
              operator: "eq",
              value: "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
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
}

upsertEnv(envPath, {
  NEXT_PUBLIC_PRIVY_SIGNER_ID: signerId,
  PRIVY_AUTHORIZATION_PRIVATE_KEY: privateKey,
  NEXT_PUBLIC_PRIVY_POLICY_ID: policyId ?? "",
});
if (!policyId) {
  console.error("Signer saved. Automation remains off until a policy is configured. Retry setup to reuse the signer.");
  process.exitCode = 1;
} else {
  console.log("Signer and policy saved. Restart the local app or rebuild to pick up the public IDs.");
}
