# Folio architecture and product audit

Reviewed on December 11, 2026 against `d473287`. The publication under review is dated December 10, 2026.

A person comparing baskets needs to know when each pick became public, what a return measures, what they are approving and which tokens reached their wallet. Those questions determine the boundaries of the application.

## Findings and changes

| Priority | Observed behavior in the baseline | Decision implemented |
| --- | --- | --- |
| Critical | A successful execution response missing amounts could credit the quoted output. A network failure after submission offered another attempt without establishing what landed. | Only a matching input, reported output, signature and successful settlement create a fill. An uncertain outcome prompts wallet review. |
| Critical | Delegated work could outlive changes to an enrollment. The run persisted balances after the batch, so an interruption could leave already submitted work eligible to run again. | Recheck the enrollment before signing and before dispatch. Persist a pending request before sending, then commit each confirmed fill before continuing. Unresolved requests pause automation. |
| High | Each position independently claimed up to the entire wallet balance of a shared mint. Custom purchases had no reliable path back from Portfolio. | Allocate each mint across the active wallet’s claims once. Track a custom purchase by its normalized strategy specification. Keep a sell path even if its listing disappears. |
| High | The public chart joined historical simulations to a separately initialized series. The first freeze was in December, days after the nominal monthly rebalance. Missing histories could silently change the comparison portfolio. | Give the backtest, published picks and current holdings separate dates and calculation rules. Suppress incomplete comparisons. |
| High | Local cache discovery could choose a different builder dataset from the published charts. Monthly automation omitted the compressed dataset. | Read one published snapshot, verify its SHA-256 and date, and replay the daily curves before publishing. Inventory the raw inputs after sampling quotes. |
| High | Separate trade implementations could disagree about fees, retained SOL and order budgets. Three December targets summed to 100.01% after rounding. | One integer budget is divided in base units. The largest fractional remainders receive leftover units. Retained SOL counts toward the budget. Fees and rent require additional funds. |
| Medium | A changed builder rule could leave an old result actionable. Offline research depended on market services. | Bind results to the exact request, lock edits during trading and render published research independently of live credentials. |

## Architecture

Keep one local Next.js application and one publication pipeline. The correctness boundaries are narrow enough to test directly.

1. **Research.** The pipeline writes the dataset, manifest, backtests and frozen targets. The engine owns eligibility, capped allocation and simulation. A builder request reads the same dataset and runs the same engine. Individual strategies supply scoring and cadence.
2. **Evidence.** The backtest stops at the snapshot. The forward simulation starts at the first complete UTC price observation on or after each freeze and charges trades once. A current-mix comparison holds today's constituents over past prices. It says nothing about the picks at that time. The code requires dated daily observations and excludes trailing intraday ticks, consistent with [CoinGecko's market chart contract](https://docs.coingecko.com/reference/coins-id-market-chart).
3. **Execution.** A shared trade panel prepares a plan for one wallet. An incomplete manual batch stops before signing. The wallet approves the batch and each swap settles separately. The provider adapter uses [Jupiter Swap V2](https://developers.jup.ag/docs/swap/migration/ultra-to-order). The [order](https://developers.jup.ag/docs/api-reference/swap/order) is a proposal. The [execution result](https://developers.jup.ag/docs/api-reference/swap/execute) supplies actual amounts.
4. **Ownership.** Wallet balances bound what can be attributed. Local records explain which basket owns which units. A shortage is apportioned across claims because an outside transfer does not identify a basket. Unknown prices suppress aggregate value and gain. An unpriced partial exit leaves cost basis unknown.
5. **Automation.** Delegated execution requires an explicit enrollment, a signer and a policy. A serialized local store records progress. A pending request survives a restart. Removing an enrollment prevents future work but cannot recall a previously submitted transaction.

A service split would introduce coordination between the planner, signer and position book. For one local process, pure functions plus a serialized write boundary keep those invariants easier to verify. The existing simulator earned its place by reproducing every published daily observation for all ten baskets and both benchmarks at publication precision.

## Historical limits

The launch ledger has one timestamp for several groups of picks. The original three use that timestamp. The later protocol and equity entries use the first repository evidence in `f46156e` and `de4ccd1`. These are proxies for publication time. Future additions record their own freeze time. Existing published files were left intact.

Reproducing a snapshot establishes repeatability. It cannot prove the original provider values were available at each historical trading instant. Filing dates lack intraday precision, providers can revise past values, the token universe can be incomplete and the swap cost comes from sampled routes. Forward returns also depend on the available historical prices and current publication cost. The system does not archive an immutable daily record of tradable quotes.

## Remaining exposure

- **Delegated signing needs independent review before unattended use with real funds.** Pair and amount checks validate the quote. Transaction checks constrain the fee payer, allowed programs, account closure destination and native SOL wrapping. They do not prove every routed instruction, fee, minimum output or final balance change. The presence of a policy ID cannot establish the deployed policy's contents. Verify the actual policy and use transaction simulation and independent settlement reconciliation before relying on this boundary.
- **A basket is a group of independent transactions.** One leg can settle while another times out. Compare wallet history and transaction signatures before submitting another order. For a paused enrollment, reconcile holdings first, remove the paused enrollment and explicitly enroll again only when the tracked amounts agree. There is no automatic repair for an ambiguous fill.
- **The manual position book is device-local.** Clearing storage, switching devices, closing a tab mid-execution or concurrent manual and automated activity can leave incomplete attribution. Account totals cover tracked positions and free SOL and USDC. Other wallet assets are outside that total. An authenticated, durable receipt journal with idempotent reconciliation is the next investment if cross-device use is required.
- **One process owns the automation file.** A second writer requires transactional storage and per-wallet coordination. A file rename protects against partial files but cannot coordinate processes. Live strategy availability and wallet pricing still depend on provider latency, coverage and quota.

## Verification

Run `npm test`, `npm run typecheck`, `npm run lint` and `npm run build`. The tests use the bundled data and synthetic transactions. They cover missing history, exact allocation, partial settlement, shared balances, stale enrollments and interrupted writes. Browser checks used a local production build, a simulated Wallet Standard adapter and mocked responses for balances, prices, orders and settlement. No signing key or real trade was used.
