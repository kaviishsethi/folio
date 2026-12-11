// Shape of the files the pipeline writes and the app reads.

export type TokenMeta = {
  symbol: string;
  name: string;
  mint: string;
  decimals: number | null;
  image: string | null;
  assetClass?: "protocol" | "equity";
  issuer?: string;
};

export type MonthHolding = { id: string; weight: number; receipt: string };

export type Month = {
  date: string; // rebalance date (ISO), first of the month
  holdings: MonthHolding[];
  sol: number; // weight the cap could not place, held in SOL
  out?: { id: string; receipt: string }[]; // held last month, dropped now, and why
  eligible?: number;
  turnover?: number;
};

export type BasketsFile = {
  snapshot: string;
  start: string;
  cost: number; // one-way swap cost charged in the backtest
  costSample: number;
  universe: number; // Solana app tokens
  equityUniverse?: number; // BackedFi xStocks in the dataset
  equitySecUniverse?: number; // of those, with SEC EDGAR fundamentals
  tokens: Record<string, TokenMeta>;
  baskets: {
    id: string;
    from: string; // first backtest day
    months: Month[];
    nav: number[]; // daily, from `from`, starts near 1
    sol: number[];
    ew: number[];
    stats: { ret: number; sol: number; ew: number; maxDrawdown: number; avgTurnover: number; beatRandom: number; randomRuns: number };
  }[];
  equalWeight: { date: string; ids: string[] }; // Solana app tokens
  equalWeightEquity?: { date: string; ids: string[] }; // tokenized stocks
};

/** Live record: one frozen entry per month from launch. Never rewritten. */
export type LiveFile = {
  since: string; // launch day (ISO)
  months: {
    date: string;
    frozenAt: string;
    baskets: Record<string, { frozenAt?: string; holdings: MonthHolding[]; sol: number; out?: { id: string; receipt: string }[] }>;
    equalWeight: string[];
    equalWeightEquity?: string[];
  }[];
};
