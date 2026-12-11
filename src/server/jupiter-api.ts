// Shared by the local publication scripts and server routes. Never pass the API key to the browser.
export const JUPITER_SWAP = "https://api.jup.ag/swap/v2";
export const getJupHeaders = (): Record<string, string> => (process.env.JUPITER_API_KEY ? { "x-api-key": process.env.JUPITER_API_KEY } : {});
