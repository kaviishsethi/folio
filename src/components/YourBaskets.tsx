"use client";
import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import { useEffect, useState } from "react";
import type { TokenMeta } from "@/data/schema";
import { useLastWallet, usePositions } from "@/lib/positions";
import { pct, usd } from "@/lib/format";
import { SOL_MINT } from "@/lib/swaps";

/** Home: the baskets this wallet holds, above the list. */
export function YourBaskets({ baskets, meta }: { baskets: { id: string; name: string; month: string }[]; meta: Record<string, TokenMeta> }) {
  const { publicKey } = useWallet();
  const stored = useLastWallet();
  const { book } = usePositions(publicKey?.toBase58() ?? stored);
  const [prices, setPrices] = useState<Record<string, number>>({});
  const byMint = Object.fromEntries(Object.entries(meta).map(([id, t]) => [t.mint, { ...t, id }]));
  const ids = [...new Set(Object.values(book).flatMap((p) => Object.keys(p.amounts).map((m) => (m === SOL_MINT ? "solana" : byMint[m]?.id)).filter(Boolean)))];
  const key = ids.sort().join(",");
  useEffect(() => {
    if (key) fetch(`/api/prices?ids=${key}`).then((r) => r.json()).then(setPrices).catch(() => {});
  }, [key]);

  const mine = baskets.filter((b) => book[b.id]);
  if (mine.length === 0) return null;
  return (
    <>
      {mine.map((b) => {
        const p = book[b.id];
        const value = Object.entries(p.amounts).reduce((a, [mint, raw]) => {
          const t = mint === SOL_MINT ? { id: "solana", decimals: 9 } : byMint[mint];
          return t ? a + (Number(raw) / 10 ** (t.decimals ?? 6)) * (prices[t.id] ?? 0) : a;
        }, 0);
        const ready = p.month < b.month;
        return (
          <Link key={b.id} href={`/b/${b.id}`} className="own">
            <div>
              <div className="own-name">
                {b.name}
                {ready && <span className="dot" aria-label="update ready" />}
              </div>
              <div className="mono small own-sub">yours{ready ? " · update ready" : ""}</div>
            </div>
            <div className="r">
              {Object.keys(prices).length ? usd(value) : "…"}
              {p.invested > 0 && value > 0 && <small className={value >= p.invested ? "" : "neg"}>{pct(value / p.invested - 1)}</small>}
            </div>
          </Link>
        );
      })}
    </>
  );
}
