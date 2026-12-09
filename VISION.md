# folio — Product Vision, Thesis & Sector Overview

> **One-line thesis:** Fundamental crypto baskets on Solana, built on transparent onchain formulas and tested in public.

---

## 1. The Core Problem

Most retail and crypto-native investors face two bad choices when allocating beyond major Layer-1 assets like SOL:

1. **Discretionary stock-picking in a noisy market.** Tracking dozens of Solana applications, verifying which ones actually generate real fees versus wash volume, and manually rebalancing every month is a full-time job.
2. **Narrative-driven or opaque crypto baskets.** Existing themed baskets rely on human curation, subjective narratives, or equal-weighted lists with no public historical record. When a theme underperforms, it is quietly renamed or delisted.

At the same time, Solana now hosts a real application economy—DEXs, launchpads, perpetual venues, marketplaces, oracle networks, and DePIN protocols—that produces measurable daily protocol revenue and verifiable wallet adoption. Traditional equity markets solved this decades ago with systematic, rules-based factor investing (value, growth, quality) and direct indexing. Crypto largely has not.

**`folio` brings rules-based fundamental direct indexing to Solana.** Every basket is defined by a single verifiable metric explainable in one sentence. Every constituent shows the exact fundamental number that earned its place. Every strategy is backtested without survivorship bias and tracked live from launch day—keeping both winners and losers on the public record.

---

## 2. Sector & Competitive Landscape

`folio` operates at the intersection of **non-custodial crypto basket investing**, **onchain direct indexing**, and **systematic factor investing**.

### Key Sector Players & Comparables

| Company / Category | Model | Strengths | Where `folio` Differs |
|---|---|---|---|
| **Cesto** (`app.cesto.co`) | Curated Solana crypto baskets (e.g., *Solana Alt Szn*) | Consumer-accessible multi-token purchasing on Solana; already taps into Solana revenue narratives. | Cesto relies on a human curator, equal-weights constituents, and publishes hand-written rebalance notes. `folio` replaces discretion with a public deterministic formula, score-weighted allocations, and a full historical + live benchmark record. |
| **Glider** (`glider.fi`) | Automated non-custodial crypto portfolio & strategy platform (e.g., *Revenue Tokens*, *Solana App Economy*) | Strong non-custodial multi-asset strategy execution and automated rebalancing infrastructure. | Glider focuses broadly on strategy automation and thematic portfolios. `folio` focuses narrowly on single-factor fundamental rules with explicit empirical verification—showing exact constituent math, swap-adjusted backtests against SOL and random portfolios, and refusing to ship metrics that fail data-integrity checks. |
| **Onchain Index & Vault Protocols** *(Index Coop, Reserve / RTokens, TokenSets, SoSoValue Indexes)* | Wrapped ERC-20 / SPL index tokens backed by smart-contract vaults | Single-token composability across DeFi; passive rebalancing inside the vault contract. | Vault tokens introduce smart-contract risk, custody/issuer dependencies, secondary-market liquidity fragmentation, and ongoing management fees. `folio` is strictly non-custodial direct indexing: users hold the raw underlying SPL tokens in their own wallet with zero vault contract, zero lock-up, and instant native liquidity. |
| **Centralized Exchanges & Consumer Apps** *(Coinbase, Robinhood, Moonshot, Phantom Explore)* | Single-asset spot trading and trending token lists | Massive distribution and simple onboarding. | Optimized for trading volume and short-term attention (trending/memecoins) rather than disciplined, rebalanced fundamental exposure. |
| **Traditional Finance Analogs** *(Dimensional Fund Advisors, Vanguard Factor ETFs, Parametric / Wealthfront Direct Indexing)* | Rules-based factor investing & direct indexing in public equities | Proven, durable asset-management model built on transparent factors (earnings yield, revenue growth) and direct underlying ownership. | `folio` translates this institutional framework directly onto Solana's real-time, publicly auditable onchain economy—with zero minimum account sizes and settlement in seconds. |

### Sustainable Differentiation

1. **Formula over curation:** No committees, no paid listings, no discretionary overrides. Anyone can audit the exact ranking math in open source.
2. **Radical empirical honesty:** Strategies are benchmarked against holding SOL, holding an equal-weighted mix of all liquid Solana app tokens, and 500 random baskets. Losing strategies stay live on the record rather than being quietly hidden.
3. **Direct wallet ownership (Direct Indexing):** No pooled vault, no synthetic wrapper token, no protocol custody. Every underlying token sits in the user's own Solana wallet.
4. **Data-integrity gating:** Metrics that fail historical verification are cut before launch rather than shipped with broken or misleading numbers.

---

## 3. Target Users

1. **Solana-native allocators tired of narrative chasing** who want systematic exposure to Solana's real cashflow-generating applications without researching 70+ protocols or executing six separate swaps every month.
2. **Fundamentals-minded investors entering crypto** who understand concepts like revenue yield ("earns $47 a year per $100 of token") and revenue growth, and want an intuitive, non-custodial way to invest in the Solana app economy without trusting a black-box fund or custodian.

---

## 4. Product Architecture & Investment Methodology

### The Basket Standard
Every basket on `folio` adheres to the same institutional rule set:

- **One metric, one sentence:** Every basket represents a single fundamental factor with enough clean historical data to backtest honestly.
- **Universe:** Solana application tokens whose protocols earn at least 50% of their all-time revenue on Solana (via DefiLlama) and have a mapped Solana mint on CoinGecko—explicitly retaining delisted/dead tokens (73 tokens total in the Dec 2026 snapshot, including 7 delisted; 38 passed liquidity at least once since Jan 2023).
- **Eligibility filters:**
  - Minimum **90 days** of price history.
  - Liquidity floor of **$1,000,000** average daily trading volume over the trailing 30 days.
  - Active market price on the rebalance date.
- **Portfolio construction:**
  - **Top 6** qualifying tokens by factor score (score must be positive).
  - **Score-proportional weighting** using a water-fill algorithm with a **25% single-token cap** (if fewer than 4 tokens qualify, unallocated weight stays in SOL).
  - **Monthly rebalance** on the 1st of each month.
- **Constituent accountability ("the receipt"):** Every token in a basket carries a plain-language fundamental proof statement explaining exactly why it was selected and weighted.

### Launch Baskets (Dec 2026 Snapshot)

| Basket | Factor Definition | Latest Constituents (Dec 2026) | Backtest Window | Basket Return | SOL Benchmark | Equal-Weight App Mix | Beat Random (500 runs) |
|---|---|---|---|---|---|---|---|
| **Money Makers** | Trailing 30-day revenue annualized ÷ market cap (annual revenue earned per $100 of token) | ORE (25.0%), CARDS (24.9%), PUMP (23.1%), MET (13.0%), SANC (9.2%), ORCA (4.9%) | May 2024 – Dec 2026 | **−4.8%** | −53.5% | −84.1% | **100%** |
| **Rising Fast** | Trailing 90-day revenue vs. prior 90-day revenue (requires ≥ $250k prior 90d revenue to filter noise) | BONK (25.0%), RENDER (25.0%), PYTH (17.6%), RAY (13.2%), ORCA (12.9%), MET (6.3%) | Dec 2024 – Dec 2026 | **−77.9%** | −75.2% | −91.3% | **95%** |
| **Most Used** | 90-day growth in onchain wallets holding the token | PUMP (25.0%), CARDS (25.0%), 2Z (17.4%), ORE (14.2%), MET (11.8%), MPLX (6.5%) | Feb 2025 – Dec 2026 | **−94.2%** | −74.6% | −87.8% | **5%** |

*All backtest returns deduct a measured **0.44% one-way swap cost** (sampled on Jupiter) on every dollar traded during initial entry and monthly rebalances. Tokens with no price for 30 consecutive days are marked to zero.*

### Strategies Audited and Cut Before Launch

A core part of the `folio` philosophy is verifying raw data contracts before shipping a strategy:

- **Shrinkers (Cut):** Intended to track 90-day circulating supply contraction (burns/buybacks). Data checks showed CoinGecko's rebuilt supply (`market_cap ÷ price`) had 155 single-day moves ≥10% (50 reversing within 30 days), and **61% of monthly Shrinkers picks** were driven by single-day supply recounts rather than real burns. Moved off the launch lineup until reliable historical onchain supply data exists.
- **Crowd Favorites (Cut):** Intended to rank by CoinGecko community sentiment votes. Cut because sentiment votes are point-in-time snapshots with no historical time series to backtest.
- **FDV Denominator on Money Makers (Replaced with Market Cap):** Historical FDV (`historical_price × current_total_supply`) proved exact for only **45% of liquid tokens** (17 of 38) due to historical burns and inflation. Money Makers therefore uses daily historical **market cap**, which was genuinely observable on each historical rebalance date.

---

## 5. Public Proof & Forward-Testing Standard

Backtests alone are not enough to earn institutional trust. `folio` enforces a two-layer verification model:

1. **Survivorship-bias-free monthly backtest:** Built strictly from point-in-time eligible pools including dead/delisted Solana tokens, charged realistic swap execution costs, and compared against three baselines: buy-and-hold **SOL**, an **equal-weighted mix** of all eligible Solana app tokens, and **500 Monte Carlo random baskets** drawn under the exact same top-6/cap/liquidity rules.
2. **Immutable forward-test ledger (`data/live.json`):** Starting from launch, each month's picks on the 1st are frozen and appended permanently (never overwritten) via an automated monthly pipeline. Performance from launch day forward is measured live against live prices, giving users an unedited track record over time.

---

## 6. Non-Custodial Execution & Data Infrastructure

### Solana Execution Model
- **Wallet custody:** Users connect any Wallet Standard Solana wallet (Phantom, Solflare, Backpack, etc.). Tokens settle directly into the user's wallet.
- **Single-popup multi-leg execution:** Buying or selling a basket constructs one Jupiter Ultra swap per constituent token (funded from SOL or USDC, preserving a 0.02 SOL fee/rent buffer). All legs are signed together in a single wallet prompt (`signAllTransactions`) and executed concurrently onchain.
- **Graceful partial-failure handling:** Because legs settle independently, if one token route fails due to slippage or blockhash expiry, the other legs still succeed and the failed leg can be retried individually without rolling back the entire order. Every completed leg returns an auditable Solscan transaction signature.
- **Opt-in monthly rebalancing:** When a new month's weights publish, existing holders can review the exact diff (tokens exiting, entering, or changing weight) and approve a single batched token-to-token rebalance via Jupiter. Rebalances never happen without explicit user consent.

### Data Pipeline
- **CoinGecko API (Core Market & Onchain Source):** Active and inactive Solana token mint mappings, historical daily prices, market caps, trading volumes, live portfolio valuation, and weekly onchain holder histories (`holders_chart`).
- **DefiLlama:** Protocol-level daily Solana revenue history aggregated across each token's associated Solana applications.
- **Solana RPC:** Live native SOL and SPL / Token-2022 wallet balances and onchain supply cross-checks.
- **Automation & Extensibility:** A scheduled monthly pipeline fetches fresh snapshots, runs automated data-integrity checks, rebuilds backtests, and appends the new month's frozen picks. Adding a new basket to the entire platform requires implementing a single metric function in the engine.

---

## 7. Known Limitations (Stated Openly)

- **Revenue backfill look-ahead:** When DefiLlama adds a protocol, it sometimes backfills historical revenue retroactively, meaning historical backtests can observe revenue earlier than a live investor could have on that date.
- **Volume proxy:** CoinGecko's 30-day volume includes centralized exchange volume alongside DEX volume; live execution therefore verifies real Jupiter liquidity quotes prior to signing.
- **Holder count noise:** Onchain holder counts include dust balances and spam airdrops, which helps explain why *Most Used* has underperformed in practice.
- **Client-side position attribution:** Because tokens live directly in the user's wallet with no wrapper contract, which wallet balances belong to which basket is tracked locally per wallet in the browser (the underlying assets themselves always live onchain in the wallet).

---

## 8. Scope Guardrails & Future Direction

### Intentionally Excluded from Core Scope
To avoid bloat and keep the core product sharp, the following are explicitly out of scope for the initial release:
- Custom user-built baskets or discretionary creator funds
- AI chat assistants, news feeds, or alert bots
- Social feeds, leaderboards of users, or points/farming schemes
- Untestable narrative/sentiment baskets
- Native mobile app

### Potential Future Evolution (Post-Core Validation)
Once the core fundamental baskets and live track record prove real user demand and retention, natural extensions include:
- **Additional verifiable fundamental factors:** Real burn/buyback supply shrinkage (once clean historical onchain supply indexing is integrated), fee-to-holder accrual / buyback yield, or developer/protocol retention metrics—each gated by the same empirical data checks.
- **Cross-ecosystem expansion:** Applying the exact same rules-based fundamental direct-indexing engine beyond Solana (e.g., Ethereum, Base, Arbitrum app economies) while preserving non-custodial execution.
- **Distribution primitives:** Shareable Solana Blinks ("buy this basket" directly inside X/social feeds) and embeddable live proof widgets.
- **Optional delegated rebalancing:** Opt-in session keys or delegated smart-account automation so long-term users can auto-rebalance monthly without giving up self-custody.
- **Sustainable monetization:** Transparent, low basis-point execution/rebalance fee (e.g., 10–25 bps on Jupiter swap routing) or institutional API access to the verified fundamental index weights and point-in-time datasets—keeping custody 100% with the user and zero lock-up fees.
