/**
 * Static definitions for live CoinGecko-powered Solana strategies.
 * Kept free of server-only imports so routes, metadata, and glyphs can read them cleanly.
 */

export type StrategyGroup = "signal" | "sector";

export type StrategyDef = {
  id: string;
  name: string;
  subtitle: string;
  sentence: string;
  group: StrategyGroup;
  cadence: string;
  source: string;
};

export const STRATEGIES: StrategyDef[] = [
  // ---- Signal strategies (live CoinGecko Pro & GeckoTerminal feeds) ----
  {
    id: "trending-solana",
    name: "Trending on Solana",
    subtitle: "Top trending Solana DEX pools",
    sentence: "Trending GeckoTerminal pools weighted by 24h volume ($150k+ liq, $200k+ vol).",
    group: "signal",
    cadence: "Live · 15m",
    source: "CoinGecko · GeckoTerminal",
  },
  {
    id: "crowd-sentiment",
    name: "Crowd Bullish",
    subtitle: "Highest community bullishness",
    sentence: "Liquid Solana tokens (≥55% bullish) ranked by CoinGecko sentiment and watchlists.",
    group: "signal",
    cadence: "Live · 15m",
    source: "CoinGecko Pro",
  },
  {
    id: "solana-momentum",
    name: "Relative Strength",
    subtitle: "Beating SOL over 30 days",
    sentence: "Solana tokens ($25M+ mcap) outperforming SOL over 30 days, weighted by spread.",
    group: "signal",
    cadence: "Live · 15m",
    source: "CoinGecko Pro",
  },
  {
    id: "buyer-flow",
    name: "Net Buyer Flow",
    subtitle: "Strongest 24h DEX buy pressure",
    sentence: "Active Solana pools (500+ trades, $150k+ liq) weighted by 24h buy-to-sell ratio.",
    group: "signal",
    cadence: "Live · 15m",
    source: "CoinGecko · GeckoTerminal",
  },
  {
    id: "fair-float",
    name: "Fair Float",
    subtitle: "High float, low unlock overhang",
    sentence: "Non-meme Solana tokens with ≥70% of FDV circulating, market-cap weighted.",
    group: "signal",
    cadence: "Live · 15m",
    source: "CoinGecko Pro",
  },
  {
    id: "tvl-value",
    name: "TVL Value",
    subtitle: "Most Solana TVL per dollar of market cap",
    sentence: "Liquid Solana protocols ($5M+ Solana TVL) ranked by DefiLlama TVL divided by CoinGecko market cap.",
    group: "signal",
    cadence: "Live · 15m",
    source: "DefiLlama · CoinGecko",
  },
  {
    id: "capital-efficiency",
    name: "Capital Efficiency",
    subtitle: "Highest fees earned per dollar of TVL",
    sentence: "Liquid Solana protocols ($5M+ Solana TVL) ranked by annualized 30-day DefiLlama fees divided by TVL.",
    group: "signal",
    cadence: "Live · 15m",
    source: "DefiLlama · CoinGecko",
  },

  // ---- Sector baskets (CoinGecko categories verified for onchain Solana liquidity) ----
  {
    id: "solana-defi",
    name: "Solana DeFi",
    subtitle: "Largest liquid Solana DeFi protocols",
    sentence: "Top Solana DeFi tokens weighted by market cap ($150k+ DEX liquidity).",
    group: "sector",
    cadence: "Live · 15m",
    source: "CoinGecko Pro",
  },
  {
    id: "solana-ai-depin",
    name: "Solana AI & DePIN",
    subtitle: "Solana compute, AI & DePIN networks",
    sentence: "Top Solana AI and DePIN tokens weighted by market cap ($100k+ DEX liquidity).",
    group: "sector",
    cadence: "Live · 15m",
    source: "CoinGecko Pro",
  },
  {
    id: "solana-memes",
    name: "Solana Memes",
    subtitle: "Most liquid Solana memes",
    sentence: "Top Solana meme tokens weighted by market cap ($150k+ DEX liquidity, 25% cap).",
    group: "sector",
    cadence: "Live · 15m",
    source: "CoinGecko Pro",
  },
];
