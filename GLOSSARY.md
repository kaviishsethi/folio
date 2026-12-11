# Folio

Folio compares rules for holding Solana assets and tracks purchases made with a wallet.

## Performance

**Backtest**

A simulation through a dated snapshot, using the rule and trading cost published with that snapshot.

**Forward record**

A simulation using only published picks and prices observed after those picks were frozen.

**Current mix**

A retrospective comparison using today's holdings throughout the window. It cannot establish what a strategy would have picked in the past.

## Ownership

**Position**

The part of a wallet attributed to a particular basket. Several positions can share a token.

**Leg**

One swap in a basket order. Each leg can settle independently.

**Fill**

A confirmed swap with a signature and actual input and output quantities. A quote is an estimate.
