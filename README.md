# receipts.

Crypto baskets built on fundamentals, and each one is tested in public.

Each basket is one metric, explained in one sentence. Every token shows the number that earned its place ("earns $47 a year per $100 of token"). Every basket is backtested against SOL and against all Solana app tokens, and keeps a live record from launch day. Losing baskets stay on the proof page.

Entry for **Long Tail: a CoinGecko API Hackathon on Solana**, Consumer Apps track.

**Live app:** _add the deployment URL here_ · **Demo video:** _add link here_

| Home | Basket | Proof | Monthly update |
|---|---|---|---|
| ![Home](docs/screenshots/home.png) | ![Basket](docs/screenshots/basket.png) | ![Proof](docs/screenshots/proof.png) | ![Update](docs/screenshots/owned-update.png) |

The Home and Monthly update screenshots show an illustrative position (a made-up wallet holding November's picks) so that the "update ready" state is visible. All prices, picks and backtest numbers are real.

## The baskets

| Basket | Metric |
|---|---|
| Money Makers | Revenue from the last 30 days, scaled to a year, divided by market cap |
| Rising Fast | Revenue in the last 90 days vs the 90 days before (needs $250k earlier) |
| Most Used | Growth in holder count over 90 days |

Shared rules: top 6 tokens, weighted by score, max 25% each, a liquidity floor ($1M average daily volume over 30 days), monthly rebalance on the 1st.

Backtest results (data snapshot 2026-12-08, after a 0.44% cost on every swapped dollar):

| Basket | Since | Basket | SOL | All app tokens | Beat random baskets |
|---|---|---|---|---|---|
| Money Makers | May 2024 | −5% | −54% | −84% | 100% of 500 |
| Rising Fast | Dec 2024 | −78% | −75% | −91% | 95% of 500 |
| Most Used | Feb 2025 | −94% | −75% | −88% | 5% of 500 |

The proof page in the app shows the current numbers. The method is in [docs/data-checks.md](docs/data-checks.md) and on the proof page.

**Cut after data checks:** Shrinkers (one-day CoinGecko supply recounts, not burns, drove 61% of its picks) and Crowd Favorites (sentiment votes have no history to test). Money Makers divides by market cap, not fully diluted value, because FDV can only be rebuilt for past dates for 45% of tokens. Evidence: [docs/data-checks.md](docs/data-checks.md).

## Run it

Requires Node 22.18 or later.

```bash
git clone <this repo> && cd Receipts
npm install
cp .env.example .env.local   # fill in COINGECKO_API_KEY and SOLANA_RPC_URL
npm run dev                  # http://localhost:3000
```

The app ships with the committed data in `data/`, so it runs without rebuilding anything. To rebuild the data from scratch (about 220 CoinGecko calls, about 45 MB of raw responses cached in `data/cache/`, which is gitignored):

```bash
npm run data        # fetch → checks → backtest → freeze this month's picks
```

| Step | Script | Output |
|---|---|---|
| Fetch | `scripts/fetch.ts` | `data/cache/<date>/` raw snapshot + hash manifest |
| Data checks | `scripts/checks.ts` | `docs/data-checks.md` |
| Backtest | `scripts/build.ts` | `data/baskets.json` |
| Freeze | `scripts/freeze.ts` | appends this month's picks to `data/live.json` (never rewritten) |

A GitHub Action (`.github/workflows/monthly.yml`) runs `npm run data` on the 1st of each month and commits the new picks. It needs the repo secrets `COINGECKO_API_KEY` and `SOLANA_RPC_URL`.

Deploy: import the repo into Vercel and set the same environment variables. No other services are needed.

## How CoinGecko API is used

CoinGecko is the source of every price, market cap, volume and holder count. The key stays on the server.

| Endpoint | Used for |
|---|---|
| `/coins/list?include_platform=true` (active and `status=inactive`) | Mapping apps to Solana mints, including tokens that were later delisted, so the backtest has no survivorship bias |
| `/coins/{id}/market_chart?days=max&interval=daily` | Price history (returns), market cap history (Money Makers' denominator) and volume (the liquidity floor) |
| `/onchain/networks/solana/tokens/{mint}/holders_chart?days=max` | Holder counts for Most Used |
| `/coins/{id}` | Name, decimals, total and max supply (the FDV data check) |
| `/coins/{id}/market_chart?days=N` (live) | The live record and the basket chart since launch, cached 15 minutes |
| `/simple/price` (live) | Valuing a user's holdings, cached 60 seconds |

The data checks also tested `circulating_supply_chart` and `total_supply_chart` (Enterprise-only on this key), and rebuilt circulating supply as market cap ÷ price. That check is why Shrinkers did not ship.

## How Solana is used

- **Wallet connect and signing:** Solana Wallet Standard via `@solana/wallet-adapter-react` (Phantom, Solflare, Backpack and others). The wallet connects on the first Buy.
- **Swaps:** Jupiter Ultra. A basket buy is one swap per token; all of them are signed together in a single wallet popup (`signAllTransactions`), then each lands on its own, so one failed swap shows a Retry on its row instead of failing the whole buy. Each finished row links to Solscan.
- **Non-custodial:** tokens go straight to the user's wallet. There is no vault program and no basket token. Monthly updates are swaps the user approves (one popup), routed token to token.
- **Reads:** wallet balances through a server-side Solana RPC (`getBalance`, `getTokenAccountsByOwner` for Token and Token-2022). The data checks compare CoinGecko's circulating supply with onchain mint supply (`getTokenSupply`).

## Layout

```
src/engine/     the public formula: metrics (baskets.ts), shared rules, weights, backtest
scripts/        data pipeline (fetch, checks, build, freeze)
data/           committed outputs: baskets.json, live.json, manifest.json
src/server/     CoinGecko client and the live record (server only)
src/app/        screens: home, basket (/b/[id]), proof; API routes for prices, balances and Jupiter
docs/           data checks, original handoff and mockups
```

Adding a basket means adding one entry to `src/engine/baskets.ts`; the backtest, screens and proof page pick it up.

## Known limits

- DefiLlama backfills revenue when it adds an app, so the backtest sees some revenue before anyone could have seen it.
- CoinGecko volume includes centralised exchanges; it stands in for onchain depth.
- Holder counts include dust and airdrop wallets.
- What each basket holds is remembered per wallet in the browser; the tokens themselves are always in the wallet.

Data: [CoinGecko](https://www.coingecko.com), [DefiLlama](https://defillama.com).
