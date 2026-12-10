# Data checks

Snapshot 2026-12-10. Universe: 77 Solana app tokens: tokens whose apps earn at least half their all-time revenue on Solana (DefiLlama) and that CoinGecko lists with a Solana mint (8 of them now delisted). 40 of them passed the liquidity floor (30-day average volume ≥ $1.0M) on at least one month start since Jan 2023; the Solana app checks below use those 40.

Plus 117 BackedFi xStocks (tokenized stocks and ETFs with a Solana mint, 11 of them now delisted). Folio runs protocol-only and equity-only baskets, never mixed; the tokenized stocks have their own section below.

Reproduce: `npm run data:fetch && npm run data:checks`.

## Holders — Most Used (holder growth, 90 days)

- `holders_chart?days=max` returned history for 40 of 40 liquid tokens. Missing: none.
- Earliest point across all tokens: 2024-10-07. History starts on or before 2024-11-01 for 19 tokens, before 2025-06-01 for 25.
- Points are weekly (median gap 7 days).
- So a 90-day holder-growth rank first exists in early 2025. The Most Used backtest is therefore short (starts 2025-02-01).
- Holder count counts every wallet with a balance, including dust and airdrop wallets; spam airdrops can inflate it. This is a known weakness of the metric, shown on the proof page.

**Verdict: PASS (short history).** History exists for most tokens, but only from late 2024.

## Supply — Shrinkers (circulating supply change, 90 days)

CoinGecko's `circulating_supply_chart` and `total_supply_chart` are Enterprise-only (error 10005 on this key), so circulating supply is rebuilt as market cap ÷ price from `/coins/{id}/market_chart`.

- Single-day supply moves of 10% or more: 158 across 28 of 40 tokens. 50 of them reverse within 30 days, which real burns or unlocks do not do: they are CoinGecko recounts or glitches. 61 are drops.
- Of 33 monthly Shrinkers picks (top 6 shrinking by at least 2%, liquid tokens, Apr 2023 onward), 20 (61%) got more than half of their 90-day drop from one single day. Examples: BONK on 2023-11-01 (-2% over 90 days); MPLX on 2024-12-01 (-23% over 90 days); MPLX on 2025-01-01 (-24% over 90 days); SAROS on 2025-01-01 (-4% over 90 days); MNDE on 2025-06-01 (-5% over 90 days); MNDE on 2025-07-01 (-4% over 90 days).
- Onchain cross-check today (`getTokenSupply` on each mint): 37 tokens checked; CoinGecko circulating supply is above the whole onchain mint supply for 3 of them: RENDER (CoinGecko 557M vs mint 487M), SBR (CoinGecko 2658M vs mint 2214M), SEND (CoinGecko 1000M vs mint 750M). Mint supply has no history on public RPC, so past values cannot be checked onchain.

**Verdict: FAIL.** Too much of the Shrinkers ranking is driven by one-day supply recounts rather than real burns or buybacks. The basket moves to the later list.

## Revenue — Money Makers and Rising Fast

- DefiLlama's Solana revenue breakdown starts 2022-02-14. Each token's revenue is the sum of every Solana app DefiLlama maps to it (for example JUP: Ape Jupiter, JupUSD, Jupiter Aggregator, Jupiter DCA, Jupiter Developer Platform, Jupiter Lend, Jupiter Lend DEX, Jupiter Limit, Jupiter Native Staking, Jupiter Offerbook, Jupiter Perpetual Exchange, Jupiter Rent Reclaim, Jupiter Staked SOL, Jupiter VRFD, Jupiter Vaults, Jupiter YOLO, Jupiterz).
- Revenue history covers 2023-01-01 for 4 of 40 liquid tokens, 2024-01-01 for 8, 2025-01-01 for 14. Tokens launched later simply enter the ranking later.
- Tokens with more than 20% missing days in the last year: none.
- Caveat: DefiLlama backfills revenue when it adds an app, so the backtest sees some revenue earlier than anyone could have seen it then. This is a known look-ahead the method states openly.

**Verdict: PASS.** Revenue history is long enough for a backtest from 2023.

## Fully diluted value — Money Makers denominator

FDV history has to be rebuilt as historical price × today's total supply. That is exact only if total supply never changed.

- Max supply equals total supply today (fixed supply) for 21 of 40 tokens.
- Past circulating supply was above today's total supply (so supply was burned and old FDV would be understated) for 8: AOL, BELIEVE, CARDS, META, ORCA, READY, SEND, SLX.
- No total supply on CoinGecko: FRAG.
- Rebuilt FDV is provably exact for 18 of 40 tokens (45%).

**Verdict: FAIL as a backtest input.** Rebuilt FDV is wrong for inflating and burning tokens, which would bias the backtest. Money Makers uses **market cap** instead (from `market_chart`, recorded daily, so it is what was known on each date): "earns $X a year per $100 of token value in circulation".

## Liquidity floor

- Liquid tokens per month start (30-day average volume ≥ $1.0M): 3 in 2023-01, 23 in 2026-12, minimum 3 in 2023-01.
- CoinGecko volume includes centralised exchanges, so it is a proxy for onchain depth. The live app also checks a Jupiter quote for every token before Buy.

## Tokenized stocks on Solana — SEC EDGAR & BackedFi xStocks

Folio's equity baskets (Stock Money Makers, Stock Earnings, Stock Growth) rank liquid BackedFi xStocks only, never alongside Solana app tokens: every basket and custom strategy is either protocol-only or equity-only. Fundamentals come from SEC EDGAR XBRL filings, each used only from its `filed` date; price and volume come from CoinGecko. Checks 1–5 ask whether the Solana price history is deep, liquid and faithful enough; check 6 asks the same of the fundamentals.

### 1. Coverage and issuer

- BackedFi xStocks: CoinGecko's `xstocks-ecosystem` category lists 106 active coins with a Solana mint (the `wrapped-*-xstock` copies have none and drop out), plus 11 delisted xStocks from the inactive coin list, kept so the backtest does not only see survivors.
- Ondo Global Markets (cut): 50 coins in `ondo-tokenized-assets` (top 50 by market cap fetched). Of the top 30 with a Solana mint, 14 have $0 DEX pool reserve on Solana and 8 more report no pool at all (GeckoTerminal), so CoinGecko's price for them is not set by Solana trading. NVDAon's CoinGecko price starts 2025-09-02 but its Solana `holders_chart` starts 2026-02-02: the early price history predates the Solana token.
- Backpack Securities (cut): 50 coins in `backpack-securities-ecosystem`; 24 of them duplicate a ticker xStocks already covers. NVIDIA (Backpack Securities) has 79 days of price history, under the 90-day minimum.
- CoinGecko has no field for the underlying NYSE/NASDAQ reference price, so tracking error against the listed share cannot be measured from this source.

### 2. History depth

- Earliest xStock price on CoinGecko: 2025-06-27. Earliest Solana `holders_chart` point: 2025-06-23.
- First month start with a tokenized stock that has 90 days of history and ≥ $1.0M 30-day average volume: 2025-10-01 (9 xStocks). The equity baskets' backtests start no earlier.
- Eligible xStocks per month start: 2025-10 9, 2025-11 11, 2025-12 13, 2026-01 13, 2026-02 13, 2026-03 13, 2026-04 12, 2026-05 12, 2026-06 13, 2026-07 13, 2026-08 13, 2026-09 14, 2026-10 17, 2026-11 16, 2026-12 16.
- **The backtest window is short (~14 months, one market regime). Do not extrapolate it.**

### 3. Liquidity and Jupiter routing

- Jupiter Ultra round trip at $1,000 (USDC → token → USDC) for the 16 xStocks eligible on 2026-12-01: 16 routed both ways.
- One-way cost: median 0.13%, p75 0.15%, max 0.19%.
- The $1.0M 30-day average volume floor stays unchanged. CoinGecko volume for xStocks includes centralised exchanges, so as for app tokens it is a proxy for onchain depth; the live app quotes Jupiter before every Buy.

### 4. Price-only distortions

- Dividends and splits: 8 of 16 eligible xStocks carry a Token-2022 `ScaledUiAmountConfig` multiplier above 1.0 (1.0028–1.0261). Dividends are paid by raising the multiplier, not the raw balance. CoinGecko's DEX-weighted price and Jupiter's `outAmount` are both per raw token, so the series is total return with dividends reinvested; centralised venues that quote the scaled share can print a different price for the same token.
- Cross-issuer and weekend divergence, NVDAx vs NVDAon on 465 overlapping days: weekday median spread 0.09% (max 0.68%), weekend median 0.14% (max 8.35%). NVDAx weekend volume averages 0.38× weekday volume: the underlying market is closed, so weekend prices drift on thin trading.
- Launch-week spikes (thin first pools) are dropped by the one-day despike filter, and the 90-day history gate keeps the first three months of each token out of the ranking.

### 5. Token-2022 controls and eligibility

- Of 16 eligible xStocks (mint state read by `getMultipleAccounts` today): 16 are Token-2022 mints, 16 have a freeze authority, 16 have a permanent delegate (the issuer can move or burn any balance), 16 are pausable.
- xStocks are offered under Regulation S to non-U.S. persons only. Folio does not work around that: whoever buys is responsible for being eligible, and the issuer's controls above can freeze or claw back tokens held in breach.

**Verdict: PASS (short history).** BackedFi xStocks have enough liquid Solana history to rank from 2025-10-01, with the caveats above.

### 6. Equity fundamentals — SEC EDGAR vs Yahoo Finance

- Source: `data.sec.gov/api/xbrl/companyfacts` (every non-dimensional XBRL fact a company filed, with period, form and `filed` date) and `www.sec.gov/files/company_tickers.json` for ticker → CIK. Only 10-K/10-Q facts for periods ending 2022 or later are kept (`trimCompanyFacts`), so the cached snapshot holds a few MB instead of the raw files.
- Coverage: 50 of 117 xStocks ever reached $100k 30-day average volume; 45 of those resolve to a common-stock CIK with XBRL facts on file; 41 report operating revenue and carry SEC series.
- On 2026-12-01, 12 of 16 eligible xStocks have a trailing-12-month revenue figure. Without one: GLDX (no operating revenue tagged), QQQX (no common-stock CIK: ETF, trust or foreign filer), SPYX (no operating revenue tagged), SPCXX (no full trailing 12 months filed yet). ETFs and commodity trusts (SPYX, QQQX, GLDX) have no corporate revenue and drop out by construction; a recent IPO (SPCXX) enters once four quarters or a 10-K are filed.
- Preferred lines share the common's CIK: STRCX → excluded, STRKX → excluded, MSTRX → 0001050446. A symbol resolves only when it is the CIK's primary (first-listed) SEC ticker, and names containing `PP` or `Preferred` are rejected.
- Revenue tag priority: `Revenues` first, then `RevenueFromContractWithCustomer…`, `SalesRevenueNet`, `TotalRevenuesAndOtherIncome`. For the latest known period on 2026-12-01: 20 `Revenues`, 20 `RevenueFromContractWithCustomerExcludingAssessedTax`, 1 `RevenueFromContractWithCustomerIncludingAssessedTax`. `Revenues` keeps reserve interest for Circle (CRCLX) and joins Alphabet's mid-2025 tag switch on the same periods.
- Shares: diluted weighted-average first, then basic, `dei:EntityCommonStockSharesOutstanding`, `CommonStockSharesOutstanding`; facts under 1M shares are skipped (McDonald's files 38 diluted-share facts unscaled in millions). Diluted weighted shares already total every share class (GOOGL, META, COIN, HOOD).
- TTM: a 10-K annual period, else prior fiscal year + current year-to-date − prior year-to-date, else four discrete quarters. YoY compares it with the TTM ending a year earlier. Restatements apply only from their own `filed` date. Known limit: after a spin-off, restated year-to-date figures (continuing operations) can be combined with an unrestated annual, so TTM and YoY briefly mix bases (Honeywell, HONX).
- Yahoo Finance was cut: `quoteSummary` answers 401 without a session crumb (blocked for scripts), and `fundamentals-timeseries` gives values by period end with no `filed` date, so a backtest could not tell when a number became public.

**Verdict: PASS (short history).** SEC EDGAR covers 12 of 16 eligible xStocks point in time; everything else is ETFs, trusts or too-new listings.

## Summary

| Basket | Metric | Verdict |
|---|---|---|
| Money Makers | Revenue ÷ market cap (FDV failed) | Pass |
| Rising Fast | Revenue growth, 90 days | Pass |
| Most Used | Holder growth, 90 days | Pass, history from 2025 only |
| Shrinkers | Circulating supply change, 90 days | Fail → later list |
| BackedFi xStocks | Solana price, volume and liquidity for equity-only baskets | Pass, short history |
| Stock Money Makers | TTM revenue ÷ corporate market cap (SEC EDGAR) | Pass, short history |
| Stock Earnings | TTM net income ÷ corporate market cap (SEC EDGAR) | Pass, short history |
| Stock Growth | TTM revenue growth, year over year (SEC EDGAR) | Pass, short history |
| Yahoo Finance | Equity fundamentals | Cut: 401 crumb block on `quoteSummary`, no `filed` dates |
| Ondo Global Markets | Tokenized stocks on Solana | Cut: no Solana DEX liquidity for most, price history predates the Solana token |
| Backpack Securities | Tokenized stocks on Solana | Cut: under 90 days of history, duplicates xStocks tickers |
