export const DAY = 86_400_000;

export const dayIndex = (ts: number, start: number) => Math.floor((ts - start) / DAY);

/** Daily series on the dataset's day axis; null = no data that day. */
export type Series = (number | null)[];

/** A basket ranks Solana app tokens or tokenized stocks, never both. */
export type BasketUniverse = "protocol" | "equity";

export type TokenData = {
  id: string; // CoinGecko id
  symbol: string;
  name: string;
  mint: string;
  decimals: number | null;
  image: string | null;
  delisted: boolean;
  apps: string[]; // DefiLlama apps whose Solana revenue counts for this token
  totalSupply: number | null; // today only (CoinGecko has no history on Analyst)
  maxSupply: number | null;
  price: Series;
  mcap: Series;
  volume: Series;
  revenue: Series; // USD revenue earned that day (DefiLlama)
  fees?: Series; // USD total user fees earned that day (DefiLlama)
  holdersRevenue?: Series; // USD revenue paid to token holders (buybacks/fee-share, DefiLlama)
  holders: Series; // weekly points (CoinGecko onchain holders_chart)
  assetClass?: "protocol" | "equity"; // absent = protocol (Solana app token)
  issuer?: string; // tokenized-stock issuer, e.g. "BackedFi xStocks"
  token2022?: {
    isToken2022: boolean;
    freezeAuthority: boolean;
    permanentDelegate: boolean;
    pausable: boolean;
    scaledUiMultiplier: number | null;
  };
  // Tokenized stocks only: SEC EDGAR XBRL fundamentals, stepping on each filing's `filed` date.
  secCik?: string;
  secRevenueTtm?: Series; // trailing 12-month GAAP revenue, USD
  secRevenueYoy?: Series; // TTM revenue vs the TTM a year earlier (0.1 = +10%)
  secNetIncomeTtm?: Series;
  secFcfTtm?: Series; // operating cash flow − capex, TTM
  secShares?: Series; // latest reported share count (diluted weighted average first)
};

export type Dataset = {
  snapshot: string;
  start: string; // ISO date of day 0
  days: number;
  sol: Series;
  tokens: TokenData[];
};
