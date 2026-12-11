"use client";
import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import { ArrowUpRight, Check, Copy, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { TokenMeta } from "@/data/schema";
import { Cover } from "./Cover";
import { Sparkline } from "./LineChart";
import { TokenAvatar } from "./TokenAvatar";
import { useFolioAuth } from "./Wallet";
import { AutoRebalanceOverview } from "./AutoRebalanceCard";
import { Sheet } from "./Sheet";
import { StandaloneTrade } from "./TradePanel";
import { allocateBook } from "@/lib/trade";
import { usePositions } from "@/lib/positions";
import {
  LAMPORTS,
  SOL_MINT,
  USDC_MINT,
  buildMintIndex,
  planRebalance,
  shortAddr,
  valueHoldings,
  type WalletBalances,
} from "@/lib/rebalance-plan";
import { balances, fetchPrices } from "@/lib/swaps";
import { STRATEGIES } from "@/engine/strategies";
import { pct, usd } from "@/lib/format";
import s from "./Portfolio.module.css";

export type PortfolioBasket = {
  id: string;
  name: string;
  subtitle: string;
  kind: "fundamental" | "strategy";
  month: string;
  sol: number;
  rows: { mint: string; weight: number }[];
  /** 1Y return for fundamentals, 30D for live strategies; null while history is shorter. */
  ret: number | null;
  spark: number[];
};

type Props = { baskets: PortfolioBasket[]; tokens: Record<string, TokenMeta> };

const signed = (x: number) => `${x >= 0 ? "+" : "−"}${usd(Math.abs(x))}`;
const nextMonthStart = (iso: string) => {
  const d = new Date(iso + "T00:00:00Z");
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
};

export function PortfolioClient({ baskets, tokens }: Props) {
  const { connecting } = useWallet();
  const { activeAddress, privyConfigured, login } = useFolioAuth();
  const wallet = activeAddress;
  const [selected, setSelected] = useState<{ owner: string; basket: PortfolioBasket } | null>(null);
  const selection = selected?.owner === wallet ? selected.basket : null;
  const autoRefs = useMemo(() => baskets.map((b) => ({ id: b.id, name: b.name, kind: b.kind })), [baskets]);
  const { book, corrupt } = usePositions(wallet);

  const byMint = useMemo(
    () => buildMintIndex({ saved: Object.values(book).flatMap((p) => (p.meta ? [p.meta] : [])), tokens }),
    [tokens, book],
  );

  // Balances and prices are keyed by owner so a wallet switch never shows the previous wallet's numbers.
  const [balState, setBalState] = useState<{ owner: string; data: WalletBalances } | null>(null);
  const [balErr, setBalErr] = useState<string | null>(null);
  const bal = balState && wallet && balState.owner === wallet ? balState.data : null;
  const balFailed = balErr != null && balErr === wallet;
  const [quote, setQuote] = useState<{ key: string; prices: Record<string, number> } | null>(null);
  const [tick, setTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<"baskets" | "tokens">("baskets");
  const [copied, setCopied] = useState(false);

  const priceIds = useMemo(() => {
    const ids = new Set(["solana"]);
    for (const p of Object.values(book)) for (const mint of Object.keys(p.amounts)) if (byMint[mint]) ids.add(byMint[mint].id);
    return [...ids].sort().join(",");
  }, [book, byMint]);

  const key = JSON.stringify([wallet, priceIds, tick]);
  const prices = quote?.key === key ? quote.prices : null;
  useEffect(() => {
    if (!wallet) return;
    const ac = new AbortController();
    Promise.allSettled([
      balances(wallet, ac.signal).then(
        (data) => {
          setBalState({ owner: wallet, data });
          setBalErr(null);
        },
        (e) => {
          if (!ac.signal.aborted) setBalErr(wallet);
          throw e;
        },
      ),
      fetchPrices(priceIds, ac.signal).then((prices) => {
        if (!ac.signal.aborted) setQuote({ key, prices });
      }),
    ]).finally(() => {
      if (!ac.signal.aborted) setLoading(false);
    });
    return () => ac.abort();
  }, [wallet, priceIds, key]);

  const refresh = () => {
    setLoading(true);
    setTick((t) => t + 1);
  };

  const copyAddr = async () => {
    if (!wallet) return;
    try {
      await navigator.clipboard.writeText(wallet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      toast.success("Address copied");
    } catch {
      toast.error("Couldn't copy address");
    }
  };

  // A saved position remains accessible if its strategy disappears from the live catalog.
  const allocated = allocateBook(book, bal);
  const held = Object.entries(allocated).flatMap(([id, pos]) => {
    const listed = baskets.find((b) => b.id === id);
    const b: PortfolioBasket = listed ?? {
      id,
      name: pos.customName ?? STRATEGIES.find((s) => s.id === id)?.name ?? "Saved position",
      kind: "strategy",
      month: pos.month,
      subtitle: "",
      rows: [],
      sol: 0,
      ret: null,
      spark: [],
    };
    const v = valueHoldings({ amounts: pos.amounts, byMint, prices, solPrice: 0, bal });
    if (!v.owned) return [];
    const complete = !!bal && v.lines.every((l) => !l.raw || v.priceOf(l.mint) > 0);
    const ready =
      !!listed &&
      complete &&
      planRebalance({
        kind: b.kind,
        basketMonth: b.month,
        positionMonth: pos.month,
        rows: b.rows,
        solWeight: b.sol,
        lines: v.lines,
        value: v.value,
        byMint,
        priceOf: v.priceOf,
        decimalsOf: v.decimalsOf,
        gateFundamentalMonth: true,
      }).legs.length > 0;
    return [{ b, pos, lines: v.lines, value: v.value, ready, complete, listed: !!listed }];
  });

  const effectiveSolPrice = prices?.solana ?? 0;
  const heldSolLamports = held.reduce(
    (a, h) => a + h.lines.filter((l) => l.mint === SOL_MINT).reduce((sum, l) => sum + l.raw, 0n),
    0n,
  );
  const heldUsdcRaw = held.reduce(
    (a, h) => a + h.lines.filter((l) => l.mint === USDC_MINT).reduce((sum, l) => sum + l.raw, 0n),
    0n,
  );
  const solAmt = bal ? bal.sol / LAMPORTS : 0;
  const usdcToken = bal?.tokens[USDC_MINT];
  const usdcAmt = usdcToken ? Number(usdcToken.amount) / 10 ** usdcToken.decimals : 0;
  const freeSolAmt = bal ? Math.max(0, Number(BigInt(bal.sol) - heldSolLamports)) / LAMPORTS : 0;
  const freeUsdcAmt = bal
    ? Math.max(0, Number(BigInt(usdcToken?.amount ?? "0") - heldUsdcRaw)) / 10 ** (usdcToken?.decimals ?? 6)
    : 0;
  const cashUsd = bal ? freeSolAmt * effectiveSolPrice + freeUsdcAmt : 0;

  const priced = !!bal && !balFailed && held.every((h) => h.complete) && (!freeSolAmt || effectiveSolPrice > 0);
  const basketTotal = held.reduce((a, h) => a + h.value, 0);
  const netWorth = basketTotal + cashUsd;
  const basisKnown = held.every((h) => h.pos.invested > 0);
  const invested = held.reduce((a, h) => a + h.pos.invested, 0);
  const pnl = basketTotal - invested;

  const byToken = new Map<string, number>();
  for (const h of held) for (const l of h.lines) if (l.value > 0) byToken.set(l.mint, (byToken.get(l.mint) ?? 0) + l.value);
  const exposure = [...byToken.entries()]
    .map(([mint, value]) => ({ mint, value, meta: byMint[mint] }))
    .sort((a, b) => b.value - a.value);

  const suggestions = useMemo(
    () =>
      baskets
        .filter((b) => b.kind === "fundamental" && b.ret != null)
        .sort((a, b) => (b.ret ?? 0) - (a.ret ?? 0))
        .slice(0, 3),
    [baskets],
  );

  if (!wallet) {
    return (
      <div className={`wrap ${s.page}`}>
        <section className={s.top}>
          <div>
            <span className="lbl">Portfolio</span>
            <h1 className={s.signedOutTitle}>Your baskets, cash and auto-rebalance in one place.</h1>
            <p className={s.signedOutLead}>
              Sign in to see what you hold. Tokens stay in your own wallet; folio never holds your money.
            </p>
            <div className={s.ctas}>
              <button type="button" className="btn ink" onClick={login} disabled={connecting}>
                {connecting ? "Connecting…" : privyConfigured ? "Sign in" : "Connect wallet"}
              </button>
              <Link href="/explore" className="btn">
                Explore baskets
              </Link>
            </div>
          </div>
        </section>
        <Suggestions baskets={suggestions} title="Baskets to start with" />
      </div>
    );
  }

  const balancesReady = bal != null && !balFailed;
  const figure = balancesReady && priced ? usd(netWorth) : "—";

  return (
    <div className={`wrap ${s.page}`}>
      {corrupt && (
        <div role="alert" className="alert">
          Some saved positions could not be read. Check your wallet for all holdings.
        </div>
      )}
      <section className={s.top}>
        <div className={s.lead}>
          <div className={s.labelRow}>
            <span className="lbl">
              Tracked on this device ·{" "}
              {held.length === 0 ? "no baskets yet" : `${held.length} basket${held.length === 1 ? "" : "s"}`}
            </span>
            <button
              type="button"
              className="icon-btn"
              onClick={refresh}
              aria-label="Refresh balances and prices"
              disabled={loading}
            >
              <RefreshCw size={15} strokeWidth={2} aria-hidden className={loading ? s.spin : undefined} />
            </button>
          </div>
          <div className={s.figVal} aria-live="polite">
            {figure}
          </div>
          <p className={s.figSub}>
            {balFailed ? (
              "Couldn't load your wallet balances."
            ) : !balancesReady ? (
              "Loading balances…"
            ) : !basisKnown ? (
              "Purchase cost unavailable for some holdings."
            ) : invested > 0 && priced ? (
              <>
                <b>
                  {signed(pnl)} ({pct(basketTotal / invested - 1)})
                </b>{" "}
                <span className="dim">on {usd(invested)} put in, after swap costs</span>
              </>
            ) : !priced ? (
              <span className="dim">Live prices unavailable. Refresh to try again.</span>
            ) : (
              <span className="dim">Nothing invested yet.</span>
            )}
          </p>
          {balFailed && (
            <div className={`alert ${s.err}`} role="alert">
              Solana RPC didn&apos;t answer. Your funds are unaffected.{" "}
              <button type="button" className={s.textBtn} onClick={refresh}>
                Try again
              </button>
            </div>
          )}
          <dl className={s.split}>
            <div>
              <dt className="lbl">In baskets</dt>
              <dd className={s.splitFig}>{held.length === 0 ? usd(0) : priced ? usd(basketTotal) : "—"}</dd>
            </div>
            <div>
              <dt className="lbl">Not invested</dt>
              <dd className={s.splitFig}>{balancesReady && (!freeSolAmt || effectiveSolPrice > 0) ? usd(cashUsd) : "—"}</dd>
            </div>
            <div>
              <dt className="lbl">Put in</dt>
              <dd className={s.splitFig}>{basisKnown ? usd(invested) : "—"}</dd>
            </div>
          </dl>
        </div>

        <aside className={s.aside} aria-label="Cash and automation">
          <section className={`card ${s.add}`} aria-labelledby="pf-add-h">
            <h2 id="pf-add-h" className={s.cardTitle}>
              Add money
            </h2>
            <p className="lbl">Send USDC or SOL on Solana to your connected address.</p>
            <div className={s.addr}>
              <span className="num" title={wallet}>
                {shortAddr(wallet)}
              </span>
              <button type="button" className="btn sm" onClick={copyAddr}>
                {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <dl className={s.cash}>
              <div className="trade-row">
                <dt>SOL</dt>
                <dd>
                  {bal
                    ? `${solAmt.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 4 })}${effectiveSolPrice ? ` · ${usd(solAmt * effectiveSolPrice)}` : ""}`
                    : "—"}
                </dd>
              </div>
              <div className="trade-row">
                <dt>USDC</dt>
                <dd>{bal ? usd(usdcAmt) : "—"}</dd>
              </div>
            </dl>
            <a href={`https://solscan.io/account/${wallet}`} target="_blank" rel="noreferrer" className={s.link}>
              View on Solscan <ArrowUpRight size={14} aria-hidden />
            </a>
          </section>
          {privyConfigured && <AutoRebalanceOverview baskets={autoRefs} />}
        </aside>
      </section>

      {selection && (
        <Sheet
          open
          title={selection.name}
          onClose={() => {
            setSelected(null);
            refresh();
          }}
        >
          <StandaloneTrade
            cost={0}
            view={{ ...selection, rows: [], out: [], custom: !!book[selection.id]?.customName, sellOnly: true }}
          />
        </Sheet>
      )}
      {held.length > 0 ? (
        <section className={s.section} aria-labelledby="pf-pos-h">
          <div className={s.bar}>
            <div className={s.barLeft}>
              <h2 id="pf-pos-h">Your baskets</h2>
              <div className="seg" role="tablist" aria-label="Group by">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "baskets"}
                  className={tab === "baskets" ? "on" : ""}
                  onClick={() => setTab("baskets")}
                >
                  Baskets
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "tokens"}
                  className={tab === "tokens" ? "on" : ""}
                  onClick={() => setTab("tokens")}
                >
                  Tokens
                </button>
              </div>
            </div>
            <div className={`lbl ${s.cols}`}>
              <span>{tab === "baskets" ? "Basket · reference history" : "Share of baskets"}</span>
              <span>{tab === "baskets" ? "Your value · gain" : "Your value"}</span>
            </div>
          </div>

          {tab === "baskets" ? (
            <ul className={s.rows}>
              {held.map(({ b, pos, value, ready, complete, listed, lines }, i) => {
                const gain = pos.invested > 0 && complete ? value - pos.invested : null;
                const share = netWorth > 0 && priced ? Math.round((value / netWorth) * 100) : null;
                const when = !listed
                  ? "View holdings or sell"
                  : b.kind === "fundamental"
                    ? `next rebalance ${nextMonthStart(b.month)}`
                    : "re-picked every 15 minutes";
                const content = (
                  <>
                    {pos.customName ? <span className={s.custom}>Custom</span> : <Cover id={b.id} kind={b.kind} eager={i < 3} />}
                    <span className={s.text}>
                      <span className={s.name}>{b.name}</span>
                      <span className={s.sub}>
                        {share != null && `${share}% of your account · `}
                        {ready ? "rebalance ready" : when}
                      </span>
                    </span>
                    {listed ? (
                      <Sparkline points={b.spark} className={s.spark} />
                    ) : (
                      <span className={s.spark}>
                        {lines
                          .filter((l) => l.raw)
                          .map((l) => l.symbol)
                          .join(" · ")}
                      </span>
                    )}
                    <span className={s.ret}>
                      <span className={s.rv}>{complete && !balFailed ? usd(value) : "—"}</span>
                      <span className={s.vs}>{gain == null ? "—" : `${signed(gain)} · ${pct(value / pos.invested - 1)}`}</span>
                    </span>
                  </>
                );
                return (
                  <li key={b.id}>
                    {listed ? (
                      <Link href={`/b/${b.id}`} className={s.row}>
                        {content}
                      </Link>
                    ) : (
                      <button type="button" className={s.row} onClick={() => setSelected({ owner: wallet, basket: b })}>
                        {content}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : !priced ? (
            <p className="lbl" style={{ padding: "20px 0" }}>
              Complete prices are needed to calculate token exposure.
            </p>
          ) : (
            <ul className={s.rows}>
              {exposure.map((e) => (
                <li key={e.mint} className={s.tokRow}>
                  <TokenAvatar src={e.meta?.image ?? null} symbol={e.meta?.symbol ?? "?"} name={e.meta?.name} size={36} />
                  <span className={s.text}>
                    <span className={s.name}>{e.meta?.name ?? shortAddr(e.mint)}</span>
                    <span className={s.sub}>{e.meta?.symbol ?? "Solana token"}</span>
                  </span>
                  <span className={s.tokShare}>{basketTotal > 0 ? `${((e.value / basketTotal) * 100).toFixed(1)}%` : "—"}</span>
                  <span className={s.rv}>{usd(e.value)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        balancesReady && <Suggestions baskets={suggestions} title="Pick your first basket" />
      )}
    </div>
  );
}

function Suggestions({ baskets, title }: { baskets: PortfolioBasket[]; title: string }) {
  if (baskets.length === 0) return null;
  return (
    <section className={s.section} aria-labelledby="pf-sug-h">
      <div className={s.bar}>
        <h2 id="pf-sug-h">{title}</h2>
        <div className={`lbl ${s.cols}`}>
          <span>Last 12 months</span>
          <span>1Y return</span>
        </div>
      </div>
      <ul className={s.rows}>
        {baskets.map((b, i) => (
          <li key={b.id}>
            <Link href={`/b/${b.id}`} className={s.row}>
              <Cover id={b.id} kind={b.kind} eager={i < 3} />
              <span className={s.text}>
                <span className={s.name}>{b.name}</span>
                <span className={s.sub}>{b.subtitle}</span>
              </span>
              <Sparkline points={b.spark} className={s.spark} />
              <span className={s.ret}>
                <span className={s.rv}>{b.ret == null ? "New" : pct(b.ret)}</span>
                <span className={`${s.vs} ${s.opt}`}>Backtest after swap costs</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
