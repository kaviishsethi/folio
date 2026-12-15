# folio

**Index investing on Solana: baskets picked by real revenue, not hype.**

**Live app: [folio-baskets.up.railway.app](https://folio-baskets.up.railway.app) · Demo video: [youtu.be/EfXaAxSKQ18](https://youtu.be/EfXaAxSKQ18)**

For a Solana holder who wants exposure to the ecosystem without picking coins on vibes. Folio ranks 77 Solana app tokens and 106 tokenized US stocks (BackedFi xStocks) on fundamentals, shows an after-cost, point-in-time backtest against SOL and 500 random baskets, and buys the basket into your own wallet through Jupiter. App tokens and stocks are never mixed in one basket.

**CoinGecko is the market-data layer behind every number:** each price, market cap, volume history, holder count, liquidity check and live strategy comes from the CoinGecko API. DefiLlama (protocol revenue) and SEC EDGAR (company filings) supply only the revenue or earnings figure that a market cap is divided by.

The result that matters: from May 2024 to December 2026, a bear market in which the average Solana app token lost 84% (equal-weight mix of every eligible token) and SOL fell 53–67%, **Money Makers finished 15–51 points ahead of SOL after costs on every rebalance day we tested (median about 32)**. On the published 1st-of-month schedule it lost 3% against SOL's −54% and beat all 500 random baskets. Baskets that failed are shown too.

Entry for Long Tail: a CoinGecko API Hackathon on Solana, [Trading & Financial Markets track](https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data).

## For judges: 2 minutes

1. Open [Money Makers](https://folio-baskets.up.railway.app/b/money-makers): the backtest against SOL, the random-basket result, and the metric behind each pick.
2. Open [Stock Growth](https://folio-baskets.up.railway.app/b/stock-growth): a basket that lost to its benchmark and beat only 3% of random baskets. It stays on the table.
3. Open [Build](https://folio-baskets.up.railway.app/build): write your own rule over Solana apps or tokenized stocks and backtest it on the same engine.
4. Open a live CoinGecko strategy, e.g. [Solana Memes](https://folio-baskets.up.railway.app/b/solana-memes), refreshed every 15 minutes.
5. Check [`/api/health`](https://folio-baskets.up.railway.app/api/health): dataset snapshot and configured services.

Then read [Are the numbers right?](#are-the-numbers-right) and [Is the risk handled?](#is-the-risk-handled) below. The [architecture and product audit](docs/audit.md) has the full evidence and remaining risks, and the [glossary](GLOSSARY.md) defines the return series and wallet records.

| | |
|---|---|
| ![Landing page](docs/screenshots/landing.png) | ![Explore: ten fundamental baskets and live strategies](docs/screenshots/explore.png) |
| ![Money Makers basket: backtest, holdings and the metric behind each pick](docs/screenshots/basket.png) | ![Build: a custom strategy over Solana apps or tokenized stocks](docs/screenshots/build.png) |

## Baskets

### Monthly (point-in-time backtested)

| Universe | Basket | Metric | Data |
|---|---|---|---|
| Solana apps | **Money Makers** | Annualized 30-day revenue ÷ market cap | DefiLlama + CoinGecko |
| Solana apps | **Fee Yield** | Annualized 30-day protocol fees ÷ market cap | DefiLlama + CoinGecko |
| Solana apps | **Fee Giants** | Top Solana apps by 30-day user fees | DefiLlama |
| Solana apps | **Revenue Giants** | Top Solana apps by 30-day protocol revenue | DefiLlama |
| Solana apps | **Holder Yield** | Annualized 30-day holders revenue (buybacks, burns, fee-share) ÷ market cap | DefiLlama + CoinGecko |
| Solana apps | **Rising Fast** | 90-day revenue growth vs. the prior 90 days ($250k minimum base) | DefiLlama |
| Solana apps | **Most Used** | 90-day growth in onchain token holders | CoinGecko |
| Tokenized stocks | **Stock Money Makers** | Trailing 12-month GAAP revenue ÷ corporate market cap | SEC EDGAR + CoinGecko |
| Tokenized stocks | **Stock Earnings** | Trailing 12-month GAAP net income ÷ corporate market cap | SEC EDGAR + CoinGecko |
| Tokenized stocks | **Stock Growth** | Year-over-year trailing 12-month GAAP revenue growth | SEC EDGAR |

Universes: 77 Solana app tokens; 117 BackedFi xStocks (106 active, 11 delisted), of which 41 have SEC EDGAR revenue series. Corporate market cap is the xStock price × SEC-reported common shares. Shared rules: top 6 tokens, score-weighted with a 25% cap per token, $1M+ 30-day average daily volume, 90 days of history, monthly rebalance on the 1st.

Backtest (snapshot 2026-12-10, net of a 0.48% one-way Jupiter swap cost: the 75th percentile of $1,000 quotes across 22 liquid Solana app tokens):

| Basket | Since | Basket | SOL | Equal-weight mix | Worst drop | Beat random (500 runs) |
|---|---|---|---|---|---|---|
| Money Makers | May 2024 | −3% | −54% | −84% | −81% | 100% |
| Fee Yield | May 2024 | −46% | −54% | −84% | −87% | 99% |
| Fee Giants | May 2024 | −54% | −54% | −84% | −88% | 97% |
| Revenue Giants | May 2024 | −63% | −54% | −84% | −90% | 92% |
| Holder Yield | Aug 2025 | −58% | −66% | −81% | −81% | 96% |
| Rising Fast | Dec 2024 | −78% | −75% | −91% | −83% | 95% |
| Most Used | Feb 2025 | −92% | −75% | −87% | −93% | 17% |
| Stock Money Makers* | Oct 2025 | −10% | −72% | −24% | −22% | 98% |
| Stock Earnings* | Oct 2025 | −23% | −72% | −24% | −33% | 72% |
| Stock Growth* | Oct 2025 | −40% | −72% | −24% | −44% | 3% |

\*Tokenized stock baskets have a short window (Oct 2025 to Dec 2026, 15 rebalances, one market regime). Their equal-weight mix is the liquid BackedFi xStocks, dragged to −24% by the crypto equities (MSTRX −80%, COINX −70%, CRCLX −65%). SEC EDGAR filings are used only from their `filed` date. Every xStock is a Token-2022 mint whose issuer holds a freeze authority, a permanent delegate (can move or burn any balance) and a pause switch, and xStocks are offered under Regulation S to non-U.S. persons only. Stock Growth lost to its equal-weight mix and beat only 3% of random baskets; it stays on the table next to the winners, because Folio does not cherry-pick.

Evidence, issuer choice (BackedFi xStocks over Ondo Global Markets and Backpack Securities), fundamentals source (SEC EDGAR over Yahoo Finance) and cut strategies (Shrinkers, Crowd Favorites): [docs/data-checks.md](docs/data-checks.md).

### Live CoinGecko Strategies (refreshed every 15m · onchain liquidity checked · not backtested)

These rank today's CoinGecko data. They have no point-in-time backtest yet; their 30-day chart applies today's picks to past prices and is labelled as such in the app.

- **Signals:** Trending on Solana, Crowd Bullish, Relative Strength, Net Buyer Flow, Fair Float, TVL Value, Capital Efficiency
- **Sectors:** Solana DeFi, Solana AI & DePIN, Solana Memes

## Are the numbers right?

- **Point in time.** Each monthly rebalance uses only data dated on or before that day. CoinGecko `market_chart` market caps are recorded daily, so the denominator is what was known then. SEC EDGAR facts are used only from their `filed` date, with the latest restatement per period.
- **Dead tokens included.** Delisted tokens (8 Solana apps, 11 xStocks) come from CoinGecko's inactive coin list, so the backtest does not only see survivors. A token with no price for 30 days is valued at zero.
- **Costs from real quotes.** Every trade is charged 0.48% one way: the 75th percentile of Jupiter round-trip quotes at $1,000 across 22 liquid Solana app tokens, deliberately worse than a typical token today.
- **A control, not just a benchmark.** Each basket is compared with SOL, with an equal-weight mix of every eligible token, and with 500 random baskets drawn each month from the same eligible pool under the same top-6, 25%-cap and cost rules.
- **Reproducible.** The published numbers replay from one snapshot whose SHA-256 is checked before every build (`data/manifest.json`).
- **Metrics that failed data checks were cut**, not tuned: fully diluted value (rebuilt history is wrong for inflating and burning tokens) and Shrinkers (supply moves were mostly CoinGecko recounts). See [docs/data-checks.md](docs/data-checks.md).

**Robustness and limits, stated up front:**

- **Rebalance day.** The table rebalances on the 1st of each month. We re-ran the same monthly schedule starting 1, 3, 7, 14 and 21 days later:

  | Start | Money Makers | SOL, same window | Lead over SOL |
  |---|---|---|---|
  | 1st (published) | −3% | −54% | 51 points |
  | +1 day | −21% | −56% | 35 points |
  | +3 days | −44% | −59% | 15 points |
  | +7 days | −45% | −60% | 15 points |
  | +14 days | −30% | −58% | 28 points |
  | +21 days | −19% | −67% | 48 points |

  The absolute return depends on the start day; the lead over SOL holds on every one. Stock Money Makers is stable at −8% to −19% across the same start days. Fee Yield and Fee Giants roughly track SOL.
- **Small pools early.** In the first months of the DefiLlama baskets only 5–8 tokens were eligible, so early random baskets differ from the basket mostly in weights, not selection.
- **SOL parking.** When fewer than 6 tokens score above zero, the unused weight sits in SOL; random baskets do not. This flatters Rising Fast, which held SOL often; it barely affects Money Makers, Fee Yield or Holder Yield.
- **Revenue data.** DefiLlama backfills revenue when it adds an app, so some revenue is visible earlier than it was in reality. Days DefiLlama does not report are treated as zero revenue.
- **Flat cost.** One cost rate for every token and every year; it does not scale with trade size or per-token depth.
- **Short stock history.** The tokenized stock baskets cover 15 rebalances in one market regime.

## Is the risk handled?

- **Non-custodial by default.** You review the basket and approve the swaps in your own wallet. Folio never holds funds.
- **Nothing partial is submitted.** If any leg of a basket fails to get a Jupiter quote, the whole batch stops before signing.
- **Fills are recorded only when they settle.** A position is credited only after a matching input, a reported output, a valid signature and a successful settlement. An uncertain outcome prompts a wallet review instead of a retry.
- **Liquidity gates.** A token needs $1M+ 30-day average daily volume and 90 days of price history to be picked, and no token can exceed 25% of a basket.
- **Delegated rebalancing is opt-in and revocable.** It needs an explicit enrollment, a Privy signer and a policy that allows only Jupiter, compute-budget and token-account instructions. The server also checks the fee payer, allowed programs, closed-account destinations and SOL wrapping before signing. An enrollment is re-checked before signing and before sending, and a pending swap pauses automation until it is reconciled.
- **Issuer risk disclosed.** Every xStock is a Token-2022 mint whose issuer holds a freeze authority, a permanent delegate (can move or burn any balance) and a pause switch. xStocks are offered under Regulation S to non-U.S. persons only.
- **Known gaps.** Swaps use Jupiter's default slippage; there is no separate check of the quote against the CoinGecko price yet. The signer policy limits programs, not output destinations or amounts, so delegated signing needs independent review before unattended use with real funds. Details in [docs/audit.md](docs/audit.md#remaining-exposure).

## Run locally

Requires Node 22.18 or later. The published monthly baskets and custom backtests run from the bundled dataset. Live strategies and USD prices require a CoinGecko key. Wallet and automation credentials are optional for research.

```bash
git clone git@github.com:kaviishsethi/folio.git && cd folio
npm ci
cp -n .env.example .env.local   # optional, preserves existing settings
npm run dev                  # http://localhost:3000
```

Health & verification:

```bash
npm run build                # generates Next's route types; run before typecheck
npm run typecheck
npm run lint
npm test
npm run start
# GET http://localhost:3000/api/health
```

### Automated rebalancing (optional)

Automation requires an explicit enrollment, a Privy signer and a policy. A single Node process owns `data/auto-rebalance.json` or the file specified by `REBALANCE_STORE_PATH`. Review the [signing and recovery limits](docs/audit.md#remaining-exposure) and [Privy setup](docs/privy-setup.md) before running these commands.

```bash
npm run privy:setup          # registers Key Quorum + Jupiter-only Solana policy
npm run rebalance:run        # runs due enrollments against the local app
```

`rebalance:run` calls `POST /api/rebalance/cron`; schedule it every 15 minutes. Each enrollment trades only when its own timing is due and its weights have drifted past the threshold.

### Deploy (Railway)

The live app runs on [Railway](https://railway.com) as two services:

- **web**: this repo, built with `npm run build` and started with `npm start`, health-checked at `/api/health`. Variables are the ones in `.env.example`, plus `REBALANCE_STORE_PATH=/store/auto-rebalance.json` on a mounted volume at `/store`, so enrollments survive redeploys.
- **rebalance-cron**: a cron service (`*/15 * * * *`) that sends `POST /api/rebalance/cron` with the `REBALANCE_CRON_SECRET` bearer token.

Add the deployed origin to the Privy app's allowed origins.

### Data pipeline

The app ships with committed snapshots in `data/`. To rebuild fundamental backtests from scratch:

```bash
npm run data                 # fetch → checks → backtest → freeze
```

| Step | Script | Output |
|---|---|---|
| Fetch | `scripts/fetch.ts` | `data/cache/<date>/` raw inputs and dataset hash |
| Data checks | `scripts/checks.ts` | `docs/data-checks.md` |
| Backtest | `scripts/build.ts` | `data/baskets.json`, `data/dataset.json.gz` and `data/manifest.json` |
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

- data-integrity checks and a point-in-time monthly backtest engine (dead tokens included, modeled costs from sampled quotes, 500 random-basket controls)
- 7 Solana app fundamental baskets (DefiLlama + CoinGecko)
- 3 tokenized stock baskets on BackedFi xStocks, ranked on point-in-time SEC EDGAR fundamentals
- 10 live CoinGecko signal and sector strategies
- `/build`, a custom strategy builder over Solana apps or tokenized stocks, never mixed
- non-custodial multi-leg execution through Jupiter Swap V2
- revocable auto-rebalancing through Privy embedded wallets
- the v8 editorial UI

## How CoinGecko API is used

[Data by CoinGecko API](https://www.coingecko.com/en/api). The Pro key stays server-side.

| Endpoint | Used for |
|---|---|
| `/coins/list?include_platform=true` (active and `status=inactive`) | Solana mints for the universe, delisted tokens included |
| `/coins/markets?category=…` | xStocks, Ondo and Backpack issuer coverage; stablecoin and meme filters; sector strategies |
| `/coins/{id}/market_chart` | daily price, market cap and volume history: backtests, liquidity floor, xStock price for corporate market cap |
| `/coins/{id}` | sentiment votes for Crowd Bullish; total and max supply for the data checks |
| `/simple/price` | live prices for valuation |
| `/onchain/networks/solana/tokens/{mint}/holders_chart` | holder history for Most Used and issuer history checks |
| `/onchain/networks/solana/tokens/multi/{mints}` | onchain liquidity and pool reserve checks |
| `/onchain/networks/solana/trending_pools` | Trending on Solana |

### Other data sources

- **[DefiLlama](https://defillama.com)** (Solana app baskets): daily revenue, fees and holders revenue per Solana protocol from `api.llama.fi/overview/fees/solana`, mapped to CoinGecko ids.
- **[SEC EDGAR](https://www.sec.gov/edgar/searchedgar/companysearch)** (tokenized stock baskets): XBRL facts from `data.sec.gov/api/xbrl/companyfacts` (10-K and 10-Q revenue, net income and shares), with ticker → CIK from `company_tickers.json`. Each fact is used from its `filed` date. Intraday publication times are unavailable in this dataset. Re-fetching needs `SEC_USER_AGENT` (see `.env.example`).

## How Solana is used

- **Wallets:** Solana wallet adapter for installed Wallet Standard wallets (Phantom, Solflare, Backpack), or a Privy embedded wallet.
- **Balances and mint checks over RPC:** `getBalance` and `getTokenAccountsByOwner` across the SPL Token and Token-2022 programs for positions; `getMultipleAccounts` in the data pipeline to read each xStock mint's Token-2022 extensions (`ScaledUiAmountConfig`, permanent delegate, pausable) and freeze authority; `getTokenSupply` for supply checks.
- **Funding:** a connected wallet can send SOL or USDC to the embedded wallet. The server builds the transfer (creating the USDC token account if needed) on a fresh `getLatestBlockhash`, the user signs it, and folio checks its destination and instructions before relaying it with `sendTransaction` and confirms it with `getSignatureStatuses`.
- **Swaps:** Jupiter Swap V2 `/order` and `/execute`, with batch signing for manual orders and sequential settlement.
- **Receipts:** each transaction links to Solscan.

Data: [Data by CoinGecko API](https://www.coingecko.com/en/api), [DefiLlama](https://defillama.com), [SEC EDGAR](https://www.sec.gov/edgar/searchedgar/companysearch). Execution: [Jupiter Swap V2](https://developers.jup.ag/docs/swap/migration/ultra-to-order).
