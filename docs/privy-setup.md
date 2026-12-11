# Privy setup for automatic rebalancing

Folio can sign Jupiter swaps for an enrolled Privy embedded wallet. This requires a revocable key quorum and a Solana policy. Review the [limits of delegated signing and settlement recovery](audit.md#remaining-exposure) before enabling it. Check that the deployed policy matches your intended permissions, including for previously delegated wallets.

Everything below goes in `.env.local` (see `.env.example`).

---

## 1. Create the Privy app & get App ID + App Secret

1. Go to [dashboard.privy.io](https://dashboard.privy.io) and create an app.
2. Open **Configuration → App settings → Basics** (or **API Keys**) and copy:
   - **App ID** → `NEXT_PUBLIC_PRIVY_APP_ID`
   - **App Secret** → `PRIVY_APP_SECRET`
3. Under **Wallet infrastructure → Embedded wallets**, enable **Solana** and automatic wallet creation on login.
4. Under **App settings → Domains**, allow `http://localhost:3000` for local dev.

---

## 2. Create the Key Quorum (signer) & Jupiter-only Policy

### Fastest way — one command (recommended)

Once `NEXT_PUBLIC_PRIVY_APP_ID` and `PRIVY_APP_SECRET` are in `.env.local`, run:

```sh
npm run privy:setup
```

This script uses `@privy-io/node`'s `generateP256KeyPair()` locally (your private key never leaves your Mac), registers a **Key Quorum** (`threshold = 1`) via Privy's API, creates the **Jupiter-only Solana policy**, and writes `NEXT_PUBLIC_PRIVY_SIGNER_ID`, `PRIVY_AUTHORIZATION_PRIVATE_KEY`, and `NEXT_PUBLIC_PRIVY_POLICY_ID` straight into `.env.local`.

### Manual way — Privy Dashboard (current Key Quorum flow)

Privy no longer generates authorization private keys in the browser. To set it up manually:

1. Generate a P-256 keypair locally:
   ```sh
   openssl ecparam -name prime256v1 -genkey -noout -out private.pem && \
   openssl pkcs8 -topk8 -nocrypt -in private.pem -out private-pkcs8.pem && \
   openssl ec -in private.pem -pubout -out public.pem
   ```
2. In the Privy Dashboard, go to **Wallet infrastructure → Authorization keys → New key → Register key quorum**.
3. Paste the contents of `public.pem` into **Public keys**, set **Authorization threshold** to `1`, name it `folio-rebalancer`, and create it.
4. Copy the resulting **Key Quorum ID** to `NEXT_PUBLIC_PRIVY_SIGNER_ID`.
5. Copy the base64 body of `private-pkcs8.pem` (single line without `BEGIN/END` headers, or full PEM — `src/server/privy.ts` normalizes both) to `PRIVY_AUTHORIZATION_PRIVATE_KEY`.
6. **Required for automation.** Under **Wallet infrastructure → Policies → New policy**, choose **Solana**, add the Jupiter-only `signTransaction` `ALLOW` rules below, and copy the **Policy ID** to `NEXT_PUBLIC_PRIVY_POLICY_ID`:

```json
{
  "version": "1.0",
  "name": "folio: Jupiter swaps only",
  "chain_type": "solana",
  "rules": [
    {
      "name": "Jupiter swap programs",
      "method": "signTransaction",
      "action": "ALLOW",
      "conditions": [
        {
          "field_source": "solana_program_instruction",
          "field": "programId",
          "operator": "in",
          "value": [
            "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
            "61DFfeTKM7trxYcPQCM78bJ794ddZprZpAwAnLiwTpYH"
          ]
        }
      ]
    },
    {
      "name": "Compute budget",
      "method": "signTransaction",
      "action": "ALLOW",
      "conditions": [
        {
          "field_source": "solana_program_instruction",
          "field": "programId",
          "operator": "eq",
          "value": "ComputeBudget111111111111111111111111111111"
        }
      ]
    },
    {
      "name": "Create token accounts",
      "method": "signTransaction",
      "action": "ALLOW",
      "conditions": [
        {
          "field_source": "solana_program_instruction",
          "field": "programId",
          "operator": "eq",
          "value": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        }
      ]
    },
    {
      "name": "Wrap and unwrap SOL only",
      "method": "signTransaction",
      "action": "ALLOW",
      "conditions": [
        {
          "field_source": "solana_token_program_instruction",
          "field": "instructionName",
          "operator": "in",
          "value": ["SyncNative", "CloseAccount", "InitializeAccount3"]
        }
      ]
    }
  ]
}
```

> This policy omits System transfers. A swap requiring native SOL wrapping may be rejected. Review each result before making a manual trade. A failed or incomplete policy setup leaves automated trading disabled. Rerun setup to reuse the saved signer and retry policy creation.

---

## 3. Run the background rebalancer

`REBALANCE_CRON_SECRET` is a random password protecting `POST /api/rebalance/cron`. With the app running, one check is:

```sh
npm run rebalance:run
```

Schedule it every 15 minutes (`crontab -e` or macOS `launchd`). Each enrolled basket only trades when its user-chosen timing (`15m`, `hourly`, `daily`, `weekly`, or `monthly`) is due and weights have drifted past threshold.
