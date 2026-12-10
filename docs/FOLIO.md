# folio — initial handoff (formerly receipts.)

Crypto baskets built on fundamentals, and each one is tested in public.

Entry for **Long Tail: a CoinGecko API Hackathon on Solana** (Superteam Earn), [**Trading & Financial Markets** track](https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data) (moved from Consumer Apps). Build window ends **Dec 15, 2026**; winners Dec 22. Written Dec 8, 2026.

Mockups: [design/screens-a.html](design/screens-a.html), [design/screens-b.html](design/screens-b.html), [design/brand.html](design/brand.html). Every number in them is sample data.

---

## Next steps

1. **Data checks.** For each launch basket's metric (table below), pull real data for the Solana universe and record pass or fail with the evidence.
   - Holders: how far back `holders_chart?days=max` goes, per token.
   - Supply: does market cap ÷ price from `/coins/{id}/market_chart` have jumps caused by CoinGecko recounting supply? Compare against onchain mint supply.
   - Revenue: DefiLlama revenue history coverage for Solana app tokens.
   - Fully diluted value: history must be rebuilt as price × total supply, which is exact only for fixed-max-supply tokens.
   - Done when every metric is marked pass or fail with evidence. A failed metric moves to the later list.
2. **Backtest Money Makers.**
   - Monthly, using only data known on each date. Include tokens that later died. Charge real swap costs.
   - Compare against SOL and against an equal-weighted mix of all Solana app tokens.
   - Done when the chart and numbers exist and the method is written in one paragraph. The result decides the pitch wording: "has beaten SOL since 2023" or "here's the honest record."
3. **Engine plus Money Makers, end to end:** basket screen, buy, the proof page, the monthly update. This alone is a complete submission.
4. **The other three baskets,** each as one metric function plus its backtest.
5. **Polish and submit:** live link, public repo, demo video of 3 minutes or less, README (submission list below).

---

## Product decisions

- **What a basket is.** One metric, explained in one sentence, with history it can be backtested on. A metric without history does not ship.
- **Shared rules.** Every basket uses:
  - top 6 tokens
  - monthly rebalance
  - a 25% cap per token
  - a liquidity floor, so every token can be bought
- **Same three screens for every basket:**
  - basket (with buy)
  - proof
  - monthly update
- **Adding a basket** means writing one metric function: no new screens, no new features.
- **Custody.** Non-custodial. Tokens go straight to the user's own wallet through Jupiter swaps, with one wallet popup per action (all swaps signed together). No vault program, no basket token. Rebalances happen only when the user approves.
- **The proof page** is a live leaderboard of every basket against SOL and the equal-weighted mix, plus the live record from launch day. Losing baskets stay on it. That honesty is the pitch.
- **The receipt.** Each token row shows the number that earned its place, for example "earns $8 per $100 of token value."
- **Name:** receipts. (lowercase, cobalt full stop). Kept by the user's choice. Known collision: a Top 30 project called "Receipts" (a social-claims fact-checker) in CoinMarketCap's API hackathon round 1.

### Monthly baskets (shipped)

10 baskets: the first 7 rank Solana app tokens (`protocol`), the last 3 rank BackedFi xStocks (`equity`). No basket mixes the two.

| Basket | Metric | Data |
|---|---|---|
| Money Makers | Annualized 30-day revenue ÷ market cap | DefiLlama revenue + CoinGecko `market_chart` |
| Rising Fast | 90-day revenue growth vs. the prior 90 days ($250k minimum base) | DefiLlama revenue history |
| Most Used | 90-day holder growth | CoinGecko `holders_chart` |
| Fee Yield | Annualized 30-day protocol fees ÷ market cap | DefiLlama fees + CoinGecko `market_chart` |
| Holder Yield | Annualized 30-day holders revenue (buybacks, burns, fee-share) ÷ market cap | DefiLlama holders revenue + CoinGecko `market_chart` |
| Revenue Giants | 30-day protocol revenue | DefiLlama revenue |
| Fee Giants | 30-day user fees | DefiLlama fees |
| Stock Money Makers | Trailing 12-month GAAP revenue ÷ corporate market cap (xStock price × SEC common shares) | SEC EDGAR `companyfacts` + CoinGecko `market_chart` |
| Stock Earnings | Trailing 12-month GAAP net income ÷ corporate market cap | SEC EDGAR `companyfacts` + CoinGecko `market_chart` |
| Stock Growth | Year-over-year trailing 12-month GAAP revenue growth | SEC EDGAR `companyfacts` |

Shrinkers failed its data check (one-day supply recounts drive the ranking) and moved to the later list.

Crowd Favorites was cut: CoinGecko sentiment votes have no history, so it cannot be tested.

### Positioning

- **Cesto** (app.cesto.co): baskets picked by a curator.
  - Its "Solana Alt Szn" already picks by DefiLlama revenue.
  - It weights every token equally.
  - Its rebalance notes are written by hand.
- **Glider** (glider.fi): ships "Revenue Tokens" and "Solana App Economy" strategies.
- **receipts:** a public formula, a public test, and a reason behind every token.

---

## Tokenized stocks: design decision and contract audit (Dec 10, 2026)

Evidence for every number below: [data-checks.md § Tokenized stocks on Solana](data-checks.md#tokenized-stocks-on-solana--sec-edgar--backedfi-xstocks).

- **Decision: equity-only or protocol-only, never mixed.** Solana app baskets (`protocol`) and tokenized-stock baskets (`equity`) are separate, in the monthly baskets and in `/build`, whose universe switcher picks one and offers only that universe's factors. Mixing would:
  - force a price-only score, since app tokens and companies share no fundamental;
  - blend two custody and regulatory regimes (Token-2022 issuer controls and Regulation S non-U.S. offering for xStocks);
  - muddy the benchmark, since one equal-weight mix cannot stand for both.

  Kept apart, each universe ranks on its own fundamentals: DefiLlama for apps, SEC EDGAR for companies. The 7 app baskets keep their protocol math, their protocol equal-weight benchmark and their frozen picks.
- **Three equity baskets, all shipped, none cherry-picked.**
  - Stock Money Makers: TTM GAAP revenue ÷ corporate market cap.
  - Stock Earnings: TTM GAAP net income ÷ corporate market cap.
  - Stock Growth: year-over-year TTM GAAP revenue growth. It lost to the equal-weight mix (−40% vs −24%, beat random 3% of 500 runs) and stays on the board.
- **Equity fundamentals: SEC EDGAR XBRL (`companyfacts`).**
  - Point in time: each fact is used only from its `filed` date, so there is no look-ahead. Restatements apply only from their own `filed` date.
  - Corporate market cap = xStock price × SEC common shares.
  - Coverage: 50 xStocks ever reached $100k 30-day average volume; 41 report operating revenue with SEC series. On 2026-12-01, 12 of 16 eligible xStocks have a full TTM. ETFs and trusts (SPYX, QQQX, GLDX) have no corporate revenue and drop out; SPCXX (recent IPO) enters once four quarters or a 10-K are filed.
  - Preferred lines (STRCX, STRKX) are excluded; a symbol resolves only as its CIK's primary ticker.
  - Revenue tag priority: `Revenues` before the ASC 606 `RevenueFromContractWithCustomer…` tags, which keeps Circle's (CRCLX) reserve interest and joins Alphabet's (GOOGLX) mid-2025 tag switch.
  - Shares: diluted weighted-average first, which already sums every share class (GOOGLX, METAX, COINX, HOODX). Facts under 1M shares are skipped (McDonald's, MCDX, filed some unscaled in millions).
  - Known limit: after a spin-off, restated year-to-date figures can combine with an unrestated annual, so TTM and YoY briefly mix bases (Honeywell, HONX).
- **Cut: Yahoo Finance** for fundamentals. `quoteSummary` answers 401 without a session crumb; `fundamentals-timeseries` dates values by period end with no `filed` date. 10-Qs and 10-Ks are filed 40–90 days after period end, so a backtest on it would trade on numbers weeks before they were public.
- **Issuer: BackedFi xStocks.** 106 active + 11 delisted on Solana (delisted kept against survivorship bias). Earliest price 2025-06-27; earliest Solana `holders_chart` 2025-06-23. All 16 currently eligible xStocks route both ways on Jupiter Ultra at $1,000, one-way cost median 0.13%, max 0.19%.
- **Cut: Ondo Global Markets.** Of the top 30 Solana mints, 14 have $0 DEX pool reserve and 8 have no pool on GeckoTerminal, so CoinGecko's price is not set by Solana trading. NVDAon's price starts 2025-09-02, five months before its Solana holder history (2026-02-02).
- **Cut: Backpack Securities.** 24 of 50 duplicate xStocks tickers; NVIDIA has 79 days of history, under the 90-day minimum.
- **First live picks (Dec 2026, `data/live.json`).**
  - Stock Money Makers: AMZNX 25.0%, CRCLX 20.4%, COINX 17.8%, METAX 13.2%, MCDX 12.1%, GOOGLX 11.6%.
  - Stock Earnings: GOOGLX 22.1%, NVDAX 17.7%, AMZNX 16.1%, METAX 15.7%, MCDX 15.0%, MSFTX 13.4%.
  - Stock Growth: NVDAX 25.0%, METAX 18.1%, CRCLX 16.9%, GOOGLX 14.6%, HOODX 13.7%, MSFTX 11.8%.
- **Liquidity floor.** Folio's $1.0M 30-day average volume floor is unchanged.
- **Short history.** The equity backtests start 2025-10-01, the first month start with an eligible xStock: 15 rebalances, about 14 months, one market regime. It is not stretched and should not be extrapolated.
- **Price-only distortions.**
  - 8 of 16 liquid xStocks carry a Token-2022 `ScaledUiAmountConfig` multiplier above 1.0 (1.0028–1.0261). CoinGecko's price and Jupiter's `outAmount` are per raw token, so the series is total return with dividends reinvested; centralised venues quoting the scaled share can diverge.
  - NVDAx vs NVDAon: weekday median spread 0.09%, weekend median 0.14% (max 8.35%), with weekend volume at 0.38× weekday.
  - The CoinGecko API has no underlying NYSE/NASDAQ reference price, so tracking error cannot be measured.
- **Token-2022 controls and eligibility.** All 16 liquid xStocks are Token-2022 mints with a freeze authority, a permanent delegate and a pausable config. xStocks are offered under Regulation S to non-U.S. persons only. Folio states both plainly in the UI and does not work around them.

---

## UX and brand

- **Minimal text, minimal taps, minimal design.** Labels and numbers. Every element serves the pitch sentence.
- **Tap budget:**
  - Buy: 2 taps (open basket, then Buy; $50 is preselected).
  - Apply update: 2 taps (open your basket, then Apply).
  - Sell: 3 taps (open your basket, Sell, then Sell all).
  - Each is followed by one wallet confirmation. The wallet connects on the first Buy.
- **Screens** (v3 mockups):
  - **Home:** your basket at the top, then the basket list.
  - **One basket screen with three states:** to buy; buying (rows tick off, failed swaps retry inline); owned (value, update card, Add money or Sell).
  - **Sell sheet:** defaults to All, paid out in SOL.
- **Not yet mocked:**
  - The proof page.
  - The four new basket names and subtitles. The mockups still show the old set (Most Used / Rising Fast / Crowd Favorites with older subtitles).
  - Monthly timing. The update card still says "Monday update"; rebalancing is now monthly.
- **Chart ranges:** 7D, 30D, 90D, 1Y, All (full history).
- **Pay with:** SOL or USDC. Keep a small SOL reserve for fees.
- **Brand colours:**
  - paper `#F3EFE6`, ink `#17150F`, cobalt `#2D4BFF`
  - up `#0E6F3C`, down `#B52D1B`
  - basket tints `#FF6A3D`, `#B8E62E`, `#FF9BD2`
- **Type:** Bricolage Grotesque (display), Geist (interface), Geist Mono (numbers). Fallback stacks are required.
- **Motif:** receipt cards with a torn bottom edge, and dotted lines between token and weight.
- **Accessibility:** touch targets of 44px or more, AA contrast.
- **Copy:** say "fees earned" or "earns", never bare "fees". Include one short risk line on the first buy.

---

## Hackathon rules that shape the build

- **Judging:** usefulness, CoinGecko data at work, execution (a judge runs it from the README), Solana integration, design and demo. The Trading & Financial Markets lens: are the numbers right, and is the risk handled? Showing profits is not required, so losing backtests stay on the proof page as they are.
- **CoinGecko must be core**, with the attribution "Data by CoinGecko API" linking to https://www.coingecko.com/en/api wherever its data shows. Solana must be used: wallet connect, signing, swaps.
- **Built from Dec 1.** One project per track (the user has a separate Analytics entry). Never commit API keys; leaked keys or invented results disqualify an entry.
- **Submission:**
  - live app link
  - public repo
  - demo video of 3 minutes or less
  - README with setup steps, `.env.example`, a "How Coingecko API is used" section, a "How Solana is used" section, and 2–4 screenshots or GIFs

## CoinGecko API facts (checked Dec 8, 2026)

- **Plan and auth:** Analyst key, 500k credits a month, 500 calls a minute. Header `x-cg-pro-api-key`, base `https://pro-api.coingecko.com/api/v3`. Keep the key server-side behind a proxy.
- **`/coins/{id}`:**
  - returns `sentiment_votes_up_percentage` and `watchlist_portfolio_users` (snapshots, no history)
  - stopped returning `community_data` and `developer_data` on Aug 28, 2026
  - TVL fields are often null
- **`/coins/{id}/market_chart`:** full history on Analyst. Daily granularity beyond 90 days; hourly for 2–90 days.
- **`/onchain/networks/solana/tokens/{addr}/holders_chart`:** Analyst+. `days` = 7, 30 (daily) or max (weekly). Holder count only.
- **Token info `/onchain/.../tokens/{addr}/info`:** a snapshot of:
  - holder count and distribution
  - `gt_score`, honeypot flag, mint and freeze authority
  - developer holdings
- **Pool data:**
  - transaction and volume counts are rolling windows only (5m to 24h), with no history
  - pool OHLCV goes back to Sep 2021 on Analyst, at most 6 months per call
- **News and insights:** `/news` and `/insights` are Analyst+.
- **Webhooks:** not included in the hackathon key.
- **Agent tools:**
  - MCP server
  - Agent SKILL (`npx skills add coingecko/skills`)
  - CLI
  - TypeScript and Python SDKs
  - x402 pay-per-call: $0.005 USDC per request, payable on Solana, on 5 endpoints only

## Lessons from past winners

- **CoinMarketCap API hackathon, round 1** (Sept 2026, Top 30): winners show evidence behind every number. Recurring themes:
  - real vs advertised
  - one-word verdicts
  - less-common data rather than plain prices
- **CoinGecko MCP hackathon 2025** (10 winners):
  - each was one instantly clear idea
  - each used a new place or way to reach the data
  - "most useful" went to the beginner-first entry
  - none used Solana or was a native mobile app

---

## Scope guardrail

The user's known failure mode is scope creep. Test every idea against the pitch sentence. If it does not make the sentence truer or clearer, it goes on the later list.

**Later list:**
- Crowd Favorites
- AI chat
- alerts
- sentiment and news
- mobile app
- points and social features
- a Blink "buy this basket" card for X. This one was recommended as a fit for the "new place to reach the data" pattern, but the user has not decided.

## Open decisions

- **Stack.** Proposed but not confirmed:
  - Next.js on Vercel
  - a CoinGecko proxy route
  - the Jupiter swap API with signing through Solana wallet adapter
  - a monthly scheduled job that recomputes weights
- **Blink:** core or later.
