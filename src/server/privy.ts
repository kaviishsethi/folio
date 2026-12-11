import "server-only";
import { PrivyClient } from "@privy-io/node";
import { logError } from "./log";

const envAppId = () => process.env.PRIVY_APP_ID ?? process.env.NEXT_PUBLIC_PRIVY_APP_ID;
const envAppSecret = () => process.env.PRIVY_APP_SECRET;
const envAuthKey = () => process.env.PRIVY_AUTHORIZATION_PRIVATE_KEY;
const envSignerId = () => process.env.NEXT_PUBLIC_PRIVY_SIGNER_ID;

/** Accepts raw base64 PKCS8, legacy `wallet-auth:...`, or full PEM (`-----BEGIN PRIVATE KEY-----`). */
function normalizeAuthKey(raw: string): string {
  return raw
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, "")
    .replace(/-----END [A-Z0-9 ]+-----/g, "")
    .replace(/\\n/g, "")
    .replace(/\s+/g, "")
    .trim();
}

export const isPrivyServerConfigured = () => !!(envAppId() && envAppSecret());
export const isPrivySignerConfigured = () => isPrivyServerConfigured() && !!(envAuthKey() && envSignerId() && process.env.NEXT_PUBLIC_PRIVY_POLICY_ID);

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
let clientKey = "";
function privy(): PrivyClient {
  const appId = envAppId();
  const appSecret = envAppSecret();
  if (!appId || !appSecret) throw new HttpError(503, "Privy is not configured on this server");
  const nextKey = `${appId}:${appSecret}`;
  if (!client || clientKey !== nextKey) {
    client = new PrivyClient({ appId, appSecret });
    clientKey = nextKey;
  }
  return client;
}

export type PrivyWallet = { id: string; address: string; delegated: boolean };

/**
 * Authenticates `Authorization: Bearer <privy access token>` and returns the
 * user with their Solana embedded wallet, read from Privy (never the request).
 * Throws HttpError 503 (not configured), 401 (bad token), or 502 (upstream error).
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
  let user: Awaited<ReturnType<ReturnType<PrivyClient["users"]>["_get"]>>;
  try {
    user = await p.users()._get(userId);
  } catch (e) {
    logError("privy.users.get", e);
    throw new HttpError(502, "Account service temporarily unavailable");
  }
  let wallet: PrivyWallet | null = null;
  for (const a of user.linked_accounts) {
    const isEmbedded =
      a.type === "wallet" && "chain_type" in a && a.chain_type === "solana" && (a.wallet_client_type === "privy" || a.wallet_client_type === "privy-v2");
    if (isEmbedded && "id" in a && a.id) {
      wallet = { id: a.id, address: a.address, delegated: "delegated" in a ? !!a.delegated : false };
      break;
    }
  }
  return { userId, wallet };
}

/** Signs a base64 unsigned transaction with the app's session signer; returns the base64 signed transaction. */
export async function signSolanaTxWithPrivy(walletId: string, base64Tx: string): Promise<string> {
  const authKey = envAuthKey();
  if (!isPrivySignerConfigured() || !authKey) throw new HttpError(503, "Privy session signer is not configured");
  const res = await privy()
    .wallets()
    .solana()
    .signTransaction(walletId, {
      transaction: base64Tx,
      authorization_context: { authorization_private_keys: [normalizeAuthKey(authKey)] },
    });
  return res.signed_transaction;
}

/** JSON response for an error thrown by a route: HttpError keeps its status, unexpected errors never leak internal details. */
export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) {
    return Response.json({ error: e.message }, { status: e.status });
  }
  logError("api.unhandled", e);
  return Response.json({ error: "Internal server error" }, { status: 500 });
}
