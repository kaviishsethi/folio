import "server-only";

const SECRET_QUERY_RE = /([?&](?:api[-_]?key|apikey|key|token|secret|password|auth)=)([^&\s"']+)/gi;
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi;
const CG_HEADER_RE = /(x-cg-pro-api-key["']?\s*[:=]\s*["']?)[^\s"',}]+/gi;
const CG_KEY_RE = /\bCG-[A-Za-z0-9_-]{8,}\b/g;
const WALLET_AUTH_RE = /wallet-auth:[A-Za-z0-9+/=_-]+/gi;
const PEM_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;

/** Scrub API keys, Bearer tokens, URL query secrets, and PEM keys before logging. */
export function redact(input: string): string {
  return input
    .replace(PEM_RE, "[REDACTED_KEY]")
    .replace(WALLET_AUTH_RE, "wallet-auth:[REDACTED]")
    .replace(BEARER_RE, "$1[REDACTED]")
    .replace(SECRET_QUERY_RE, "$1[REDACTED]")
    .replace(CG_HEADER_RE, "$1[REDACTED]")
    .replace(CG_KEY_RE, "[REDACTED]");
}

/** Redacted, single-line message safe for server logs. */
export function safeErrorMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : typeof e === "string" ? e : "Unknown error";
  return redact(raw || "Unknown error");
}

function sanitizeValue(v: unknown): unknown {
  if (typeof v === "string") return redact(v);
  if (v instanceof Error) return safeErrorMessage(v);
  if (Array.isArray(v)) return v.map(sanitizeValue);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) out[k] = sanitizeValue(val);
    return out;
  }
  return v;
}

function emit(level: "info" | "warn" | "error", event: string, fields?: Record<string, unknown>) {
  const body = fields ? (sanitizeValue(fields) as Record<string, unknown>) : {};
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...body });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

export const logInfo = (event: string, fields?: Record<string, unknown>) => emit("info", event, fields);
export const logWarn = (event: string, fields?: Record<string, unknown>) => emit("warn", event, fields);
export const logError = (event: string, err: unknown, fields?: Record<string, unknown>) =>
  emit("error", event, { ...fields, error: safeErrorMessage(err) });
