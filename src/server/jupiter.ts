import "server-only";

// Jupiter Ultra: quotes, builds and lands swaps. With JUPITER_API_KEY set, the
// keyed endpoint is used; without it, the free lite endpoint.
const key = process.env.JUPITER_API_KEY;
export const ULTRA = key ? "https://api.jup.ag/ultra/v1" : "https://lite-api.jup.ag/ultra/v1";
export const jupHeaders: Record<string, string> = key ? { "x-api-key": key } : {};

export const isMint = (s: string | null): s is string => !!s && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
