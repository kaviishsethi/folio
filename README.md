# folio

Non-custodial Solana investment baskets built on fundamentals and live CoinGecko signals.

Invest in one click through Jupiter Ultra, straight to your own wallet, with optional revocable auto-rebalancing via Privy embedded wallets.

## Baskets

### Fundamentals (monthly · point-in-time backtested)

| Basket | Metric |
|---|---|
| **Money Makers** | Annualized 30-day revenue divided by market cap |
| **Rising Fast** | 90-day revenue growth vs. prior 90 days ($250k minimum base) |
| **Most Used** | 90-day growth in onchain token holders via CoinGecko |

Shared rules: top 6 tokens, score-weighted with a 25% cap per token, $1M+ 30d average daily volume, 90d history, monthly rebalance on the 1st.

Backtest (snapshot 2026-12-08, net of 0.44% one-way Jupiter swap cost):

| Basket | Since | Basket | SOL | Equal-weight mix | Beat random (500 runs) |
|---|---|---|---|---|---|
| Money Makers | May 2024 | −5% | −54% | −84% | 100% |
| Rising Fast | Dec 2024 | −78% | −75% | −91% | 95% |
| Most Used | Feb 2025 | −94% | −75% | −88% | 5% |

Evidence and cut strategies (Shrinkers, Crowd Favorites): [docs/data-checks.md](docs/data-checks.md) and `/proof`.

### Live CoinGecko Strategies (refreshed every 15m · onchain liquidity checked)

- **Signals:** Trending on Solana, Crowd Bullish, Relative Strength, Net Buyer Flow, Fair Float
- **Sectors:** Solana DeFi, Solana AI & DePIN, Solana Memes

## Run locally

Requires Node 22.18 or later.

```bash
git clone git@github.com:kaviishsethi/folio.git && cd folio
npm install
cp .env.example .env.local   # fill in COINGECKO_API_KEY, SOLANA_RPC_URL, and optional Privy keys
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
src/app/        Explore (/), Basket (/b/[id]), Portfolio (/portfolio), Proof (/proof), API routes
src/components/ light-mode UI components
scripts/        data pipeline, Privy bootstrap, rebalance cron runner
docs/           methodology, cover-art guidelines, Privy setup
```

Data: [CoinGecko](https://www.coingecko.com), [DefiLlama](https://defillama.com). Execution: [Jupiter Ultra](https://jup.ag).
