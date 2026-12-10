# folio

Non-custodial Solana investment baskets: Solana app tokens and tokenized stocks on Solana, picked by fundamentals and live CoinGecko signals.

Invest in one click through Jupiter Ultra, straight to your own wallet, with optional revocable auto-rebalancing via Privy embedded wallets.

Entry for Long Tail: a CoinGecko API Hackathon on Solana, [Trading & Financial Markets track](https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data).

## Baskets

### Monthly (point-in-time backtested)

| Basket | Metric |
|---|---|
| **Money Makers** | Annualized 30-day revenue ÷ market cap |
| **Fee Yield** | Annualized 30-day protocol fees ÷ market cap |
| **Fee Giants** | Top Solana apps by 30-day user fees |
| **Revenue Giants** | Top Solana apps by 30-day protocol revenue |
| **Cross-Market** | 90-day price return ÷ 90-day annualized volatility, across liquid Solana app tokens and BackedFi xStocks |
| **Holder Yield** | Annualized 30-day holders revenue (buybacks, burns, fee-share) ÷ market cap |
| **Rising Fast** | 90-day revenue growth vs. the prior 90 days ($250k minimum base) |
| **Most Used** | 90-day growth in onchain token holders via CoinGecko |

Universe: 73 Solana app tokens; Cross-Market also ranks 117 BackedFi xStocks (106 active, 11 delisted). Shared rules: top 6 tokens, score-weighted with a 25% cap per token, $1M+ 30-day average daily volume, 90 days of history, monthly rebalance on the 1st.

Backtest (snapshot 2026-12-10, net of a 0.43% one-way Jupiter swap cost: the 75th percentile of $1,000 quotes across 20 liquid Solana app tokens):

| Basket | Since | Basket | SOL | Equal-weight mix | Worst drop | Beat random (500 runs) |
|---|---|---|---|---|---|---|
| Money Makers | May 2024 | −2% | −54% | −84% | −81% | 100% |
| Fee Yield | May 2024 | −39% | −54% | −84% | −87% | 100% |
| Fee Giants | May 2024 | −54% | −54% | −84% | −88% | 99% |
| Revenue Giants | May 2024 | −63% | −54% | −84% | −90% | 92% |
| Cross-Market* | Oct 2025 | −27% | −72% | −69% | −57% | 89% |
| Holder Yield | Aug 2025 | −58% | −66% | −81% | −81% | 96% |
| Rising Fast | Dec 2024 | −78% | −75% | −91% | −83% | 95% |
| Most Used | Feb 2025 | −94% | −75% | −88% | −95% | 6% |

\*Cross-Market has a short window (Oct 2025 to Dec 2026, 15 rebalances, one market regime); its equal-weight mix includes the xStocks. Every xStock is a Token-2022 mint whose issuer holds a freeze authority, a permanent delegate (can move or burn any balance) and a pause switch, and xStocks are offered under Regulation S to non-U.S. persons only.

Evidence, issuer choice (BackedFi xStocks over Ondo Global Markets and Backpack Securities) and cut strategies (Shrinkers, Crowd Favorites): [docs/data-checks.md](docs/data-checks.md).

### Live CoinGecko Strategies (refreshed every 15m · onchain liquidity checked)

- **Signals:** Trending on Solana, Crowd Bullish, Relative Strength, Net Buyer Flow, Fair Float, TVL Value, Capital Efficiency
- **Sectors:** Solana DeFi, Solana AI & DePIN, Solana Memes

## Run locally

Requires Node 22.18 or later.

```bash
git clone git@github.com:kaviishsethi/folio.git && cd folio
npm install
cp .env.example .env.local   # then fill in the keys listed in .env.example
npm run dev                  # http://localhost:3000
```

### Automated rebalancing (optional)

Automated per-user, per-basket rebalancing uses Privy embedded Solana wallets with a revocable Jupiter-only session signer. See [docs/privy-setup.md](docs/privy-setup.md) or run:

```bash
npm run privy:setup          # registers Key Quorum + Jupiter-only Solana policy
npm run rebalance:run        # runs due enrollments against the local app
```

### Data pipeline

The app ships with committed snapshots in `data/`. To rebuild fundamental backtests from scratch:

```bash
npm run data                 # fetch → checks → backtest → freeze
```

| Step | Script | Output |
|---|---|---|
| Fetch | `scripts/fetch.ts` | `data/cache/<date>/` raw snapshot + manifest |
| Data checks | `scripts/checks.ts` | `docs/data-checks.md` |
| Backtest | `scripts/build.ts` | `data/baskets.json` |
| Freeze | `scripts/freeze.ts` | appends monthly picks to `data/live.json` |

## Layout

```text
src/engine/     fundamental rules, strategy definitions, weights, backtest engine
src/lib/        shared valuation, rebalance planning, swaps, positions, brand
src/server/     CoinGecko Pro client, live state, Privy auth/signer, rebalancer
src/app/        Landing (/), Explore (/explore), Basket (/b/[id]), Build (/build), Portfolio (/portfolio), API routes
src/components/ light-mode UI components
scripts/        data pipeline, Privy bootstrap, rebalance cron runner
docs/           methodology, cover-art guidelines, Privy setup
```

## Built from Dec 1, 2026

Everything here was built in the Dec 1–15, 2026 hackathon window:

- data-integrity checks and a point-in-time monthly backtest engine (dead tokens included, real swap costs charged, 500 random-basket controls)
- 7 Solana app fundamental baskets plus Cross-Market, the mixed Solana app and BackedFi xStocks basket
- 10 live CoinGecko signal and sector strategies
- a custom strategy builder
- non-custodial multi-leg execution through Jupiter Ultra
- revocable auto-rebalancing through Privy embedded wallets
- the v8 editorial UI

## How CoinGecko API is used

[Data by CoinGecko API](https://www.coingecko.com/en/api). The Pro key stays server-side.

| Endpoint | Used for |
|---|---|
| `/coins/list?include_platform=true` (active and `status=inactive`) | Solana mints for the universe, delisted tokens included |
| `/coins/markets?category=…` | xStocks, Ondo and Backpack issuer coverage; stablecoin and meme filters; sector strategies |
| `/coins/{id}/market_chart` | daily price, market cap and volume history: backtests, liquidity floor, Cross-Market volatility |
| `/coins/{id}` | sentiment votes for Crowd Bullish; total and max supply for the data checks |
| `/simple/price` | live prices for valuation |
| `/onchain/networks/solana/tokens/{mint}/holders_chart` | holder history for Most Used and issuer history checks |
| `/onchain/networks/solana/tokens/multi/{mints}` | onchain liquidity and pool reserve checks |
| `/onchain/networks/solana/trending_pools` | Trending on Solana |

## How Solana is used

- **Wallets:** Solana wallet adapter for installed Wallet Standard wallets (Phantom, Solflare, Backpack), or a Privy embedded wallet.
- **Balances and mint checks over RPC:** `getTokenAccountsByOwner` across the SPL Token and Token-2022 programs for positions; `getMultipleAccounts` in the data pipeline to read each xStock mint's Token-2022 extensions (`ScaledUiAmountConfig`, permanent delegate, pausable) and freeze authority.
- **Swaps:** Jupiter Ultra `/order` and `/execute`, with every leg of a buy, update or sell signed together in one wallet approval.
- **Receipts:** each transaction links to Solscan.

Data: [Data by CoinGecko API](https://www.coingecko.com/en/api), [DefiLlama](https://defillama.com). Execution: [Jupiter Ultra](https://jup.ag).
