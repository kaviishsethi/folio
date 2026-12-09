# Data checks

Snapshot 2026-12-08. Universe: 73 Solana app tokens: tokens whose apps earn at least half their all-time revenue on Solana (DefiLlama) and that CoinGecko lists with a Solana mint (7 of them now delisted). 38 of them passed the liquidity floor (30-day average volume ≥ $1.0M) on at least one month start since Jan 2023; the checks below use those 38.

Reproduce: `npm run data:fetch && npm run data:checks`.

## Holders — Most Used (holder growth, 90 days)

- `holders_chart?days=max` returned history for 38 of 38 liquid tokens. Missing: none.
- Earliest point across all tokens: 2024-10-07. History starts on or before 2024-11-01 for 19 tokens, before 2025-06-01 for 24.
- Points are weekly (median gap 7 days).
- So a 90-day holder-growth rank first exists in early 2025. The Most Used backtest is therefore short (starts 2025-02-01).
- Holder count counts every wallet with a balance, including dust and airdrop wallets; spam airdrops can inflate it. This is a known weakness of the metric, shown on the proof page.

**Verdict: PASS (short history).** History exists for most tokens, but only from late 2024.

## Supply — Shrinkers (circulating supply change, 90 days)

CoinGecko's `circulating_supply_chart` and `total_supply_chart` are Enterprise-only (error 10005 on this key), so circulating supply is rebuilt as market cap ÷ price from `/coins/{id}/market_chart`.

- Single-day supply moves of 10% or more: 155 across 27 of 38 tokens. 50 of them reverse within 30 days, which real burns or unlocks do not do: they are CoinGecko recounts or glitches. 59 are drops.
- Of 33 monthly Shrinkers picks (top 6 shrinking by at least 2%, liquid tokens, Apr 2023 onward), 20 (61%) got more than half of their 90-day drop from one single day. Examples: BONK on 2023-11-01 (-2% over 90 days); MPLX on 2024-12-01 (-23% over 90 days); MPLX on 2025-01-01 (-24% over 90 days); SAROS on 2025-01-01 (-4% over 90 days); MNDE on 2025-06-01 (-5% over 90 days); MNDE on 2025-07-01 (-4% over 90 days).
- Onchain cross-check today (`getTokenSupply` on each mint): 35 tokens checked; CoinGecko circulating supply is above the whole onchain mint supply for 3 of them: RENDER (CoinGecko 557M vs mint 487M), SBR (CoinGecko 2658M vs mint 2214M), SEND (CoinGecko 1000M vs mint 750M). Mint supply has no history on public RPC, so past values cannot be checked onchain.

**Verdict: FAIL.** Too much of the Shrinkers ranking is driven by one-day supply recounts rather than real burns or buybacks. The basket moves to the later list.

## Revenue — Money Makers and Rising Fast

- DefiLlama's Solana revenue breakdown starts 2022-02-14. Each token's revenue is the sum of every Solana app DefiLlama maps to it (for example JUP: Ape Jupiter, JupUSD, Jupiter Aggregator, Jupiter DCA, Jupiter Developer Platform, Jupiter Lend, Jupiter Lend DEX, Jupiter Limit, Jupiter Native Staking, Jupiter Offerbook, Jupiter Perpetual Exchange, Jupiter Rent Reclaim, Jupiter Staked SOL, Jupiter VRFD, Jupiter YOLO, Jupiterz).
- Revenue history covers 2023-01-01 for 4 of 38 liquid tokens, 2024-01-01 for 8, 2025-01-01 for 14. Tokens launched later simply enter the ranking later.
- Tokens with more than 20% missing days in the last year: none.
- Caveat: DefiLlama backfills revenue when it adds an app, so the backtest sees some revenue earlier than anyone could have seen it then. This is a known look-ahead the method states openly.

**Verdict: PASS.** Revenue history is long enough for a backtest from 2023.

## Fully diluted value — Money Makers denominator

FDV history has to be rebuilt as historical price × today's total supply. That is exact only if total supply never changed.

- Max supply equals total supply today (fixed supply) for 19 of 38 tokens.
- Past circulating supply was above today's total supply (so supply was burned and old FDV would be understated) for 7: AOL, BELIEVE, CARDS, META, ORCA, READY, SEND.
- No total supply on CoinGecko: FRAG.
- Rebuilt FDV is provably exact for 17 of 38 tokens (45%).

**Verdict: FAIL as a backtest input.** Rebuilt FDV is wrong for inflating and burning tokens, which would bias the backtest. Money Makers uses **market cap** instead (from `market_chart`, recorded daily, so it is what was known on each date): "earns $X a year per $100 of token value in circulation".

## Liquidity floor

- Liquid tokens per month start (30-day average volume ≥ $1.0M): 3 in 2023-01, 21 in 2026-12, minimum 3 in 2023-01.
- CoinGecko volume includes centralised exchanges, so it is a proxy for onchain depth. The live app also checks a Jupiter quote for every token before Buy.

## Summary

| Basket | Metric | Verdict |
|---|---|---|
| Money Makers | Revenue ÷ market cap (FDV failed) | Pass |
| Rising Fast | Revenue growth, 90 days | Pass |
| Most Used | Holder growth, 90 days | Pass, history from 2025 only |
| Shrinkers | Circulating supply change, 90 days | Fail → later list |
