import "server-only";
import { PrivyClient } from "@privy-io/node";

const PRIVY_APP_ID = process.env.PRIVY_APP_ID ?? process.env.NEXT_PUBLIC_PRIVY_APP_ID;
const PRIVY_APP_SECRET = process.env.PRIVY_APP_SECRET;
const PRIVY_AUTHORIZATION_PRIVATE_KEY = process.env.PRIVY_AUTHORIZATION_PRIVATE_KEY;
const PRIVY_SIGNER_ID = process.env.NEXT_PUBLIC_PRIVY_SIGNER_ID;

/** Accepts raw base64 PKCS8, legacy `wallet-auth:...`, or full PEM (`-----BEGIN PRIVATE KEY-----`). */
function normalizeAuthKey(raw: string): string {
  return raw
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, "")
    .replace(/-----END [A-Z0-9 ]+-----/g, "")
    .replace(/\\n/g, "")
    .replace(/\s+/g, "")
    .trim();
}

export const isPrivyServerConfigured = () => !!(PRIVY_APP_ID && PRIVY_APP_SECRET);
export const isPrivySignerConfigured = () => isPrivyServerConfigured() && !!(PRIVY_AUTHORIZATION_PRIVATE_KEY && PRIVY_SIGNER_ID);

/** An error that carries the HTTP status a route should answer with. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

let client: PrivyClient | null = null;
function privy(): PrivyClient {
  if (!isPrivyServerConfigured()) throw new HttpError(503, "Privy is not configured on this server");
  client ??= new PrivyClient({ appId: PRIVY_APP_ID!, appSecret: PRIVY_APP_SECRET! });
  return client;
}

export type PrivyWallet = { id: string; address: string; delegated: boolean };

/**
 * Authenticates `Authorization: Bearer <privy access token>` and returns the
 * user with their Solana embedded wallet, read from Privy (never the request).
 * Throws HttpError 503 (not configured) or 401 (bad token).
 */
export async function verifyPrivyRequest(req: Request): Promise<{ userId: string; wallet: PrivyWallet | null }> {
  const p = privy();
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token) throw new HttpError(401, "Missing access token");
  let userId: string;
  try {
    userId = (await p.utils().auth().verifyAccessToken(token)).user_id;
  } catch {
    throw new HttpError(401, "Invalid or expired access token");
  }
  const user = await p.users()._get(userId);
  let wallet: PrivyWallet | null = null;
  for (const a of user.linked_accounts) {
    const isEmbedded = a.type === "wallet" && "chain_type" in a && a.chain_type === "solana" && (a.wallet_client_type === "privy" || a.wallet_client_type === "privy-v2");
    if (isEmbedded && "id" in a && a.id) {
      wallet = { id: a.id, address: a.address, delegated: "delegated" in a ? !!a.delegated : false };
      break;
    }
  }
  return { userId, wallet };
}

/** Signs a base64 unsigned transaction with the app's session signer; returns the base64 signed transaction. */
export async function signSolanaTxWithPrivy(walletId: string, base64Tx: string): Promise<string> {
  if (!isPrivySignerConfigured()) throw new HttpError(503, "Privy session signer is not configured");
  const res = await privy()
    .wallets()
    .solana()
    .signTransaction(walletId, {
      transaction: base64Tx,
      authorization_context: { authorization_private_keys: [normalizeAuthKey(PRIVY_AUTHORIZATION_PRIVATE_KEY!)] },
    });
  return res.signed_transaction;
}

/** JSON response for an error thrown by a route: HttpError keeps its status, anything else is 500. */
export function errorResponse(e: unknown): Response {
  const status = e instanceof HttpError ? e.status : 500;
  const message = e instanceof Error ? e.message : "Internal error";
  if (status >= 500 && !(e instanceof HttpError)) console.error(e);
  return Response.json({ error: message }, { status });
}
