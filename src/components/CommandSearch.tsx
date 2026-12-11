"use client";
import { Command } from "cmdk";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, LayoutGrid, Search, SlidersHorizontal, Wallet } from "lucide-react";
import { TokenStack } from "./TokenAvatar";
import { pct } from "@/lib/format";

export type SearchBasket = {
  id: string;
  name: string;
  subtitle: string;
  kind: "fundamental" | "strategy";
  group?: "signal" | "sector";
  cadence: string;
  ret30: number | null;
  tokens: { symbol: string; name: string; image: string | null }[];
};

const GROUPS = [
  { heading: "Fundamentals", category: "fundamental", test: (b: SearchBasket) => b.kind === "fundamental" },
  { heading: "Live Signals", category: "signal live coingecko", test: (b: SearchBasket) => b.kind === "strategy" && b.group === "signal" },
  { heading: "Sectors", category: "sector", test: (b: SearchBasket) => b.kind === "strategy" && b.group === "sector" },
] as const;

const NAV = [
  { href: "/explore", label: "Explore baskets", icon: LayoutGrid, keywords: ["explore", "home", "baskets", "discover"] },
  { href: "/portfolio", label: "Portfolio", icon: Wallet, keywords: ["positions", "holdings", "wallet"] },
  { href: "/build", label: "Build strategy", icon: SlidersHorizontal, keywords: ["build", "custom", "fundamental", "backtest", "create"] },
] as const;

export function CommandSearch({ items }: { items: SearchBasket[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const returnFocus = useRef<HTMLElement | null>(null);

  const show = useCallback(() => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    setOpen(true);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    returnFocus.current?.focus?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        if (open) close();
        else show();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("folio:open-search", show);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("folio:open-search", show);
    };
  }, [open, show, close]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  const go = (href: string) => {
    setOpen(false);
    setQuery("");
    router.push(href);
  };

  if (!open) return null;

  return (
    <div className="cmdk-scrim" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="cmdk-panel" role="dialog" aria-modal="true" aria-label="Search baskets and tokens">
        <Command
          label="Search baskets and tokens"
          className="cmdk"
          loop
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              close();
            }
          }}
        >
          <div className="cmdk-input-row">
            <Search size={16} aria-hidden />
            <Command.Input autoFocus value={query} onValueChange={setQuery} placeholder="Search baskets or tokens…" className="cmdk-input" />
            <kbd className="kbd">Esc</kbd>
          </div>
          <Command.List className="cmdk-list">
            <Command.Empty className="cmdk-empty">No results for “{query}”</Command.Empty>
            {GROUPS.map((g) => {
              const rows = items.filter(g.test);
              if (!rows.length) return null;
              return (
                <Command.Group key={g.heading} heading={g.heading} className="cmdk-group">
                  {rows.map((b) => (
                    <Command.Item
                      key={b.id}
                      value={`basket:${b.id}`}
                      keywords={[b.name, b.subtitle, g.heading, g.category, b.cadence, ...b.tokens.flatMap((t) => [t.symbol, t.name])]}
                      onSelect={() => go(`/b/${b.id}`)}
                      className="cmdk-item"
                    >
                      <TokenStack tokens={b.tokens.map((t) => ({ id: t.symbol, ...t }))} max={3} size={22} />
                      <span className="cmdk-item-text">
                        <span className="cmdk-item-name">{b.name}</span>
                        <span className="cmdk-item-sub">{b.subtitle}</span>
                      </span>
                      <span className={`cmdk-item-ret num ${b.ret30 == null ? "dim" : ""}`}>
                        {b.ret30 == null ? b.cadence : pct(b.ret30)}
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>
              );
            })}
            <Command.Group heading="Navigation" className="cmdk-group">
              {NAV.map((n) => (
                <Command.Item key={n.href} value={`nav:${n.label}`} keywords={[n.label, ...n.keywords]} onSelect={() => go(n.href)} className="cmdk-item">
                  <span className="cmdk-item-icon" aria-hidden>
                    <n.icon size={15} />
                  </span>
                  <span className="cmdk-item-text">
                    <span className="cmdk-item-name">{n.label}</span>
                  </span>
                  <ArrowUpRight size={14} className="dim" aria-hidden />
                </Command.Item>
              ))}
            </Command.Group>
          </Command.List>
          <div className="cmdk-foot">
            <span>
              <kbd className="kbd">↑</kbd>
              <kbd className="kbd">↓</kbd> navigate
            </span>
            <span>
              <kbd className="kbd">↵</kbd> open
            </span>
            <span className="cmdk-foot-30d">30d</span>
          </div>
        </Command>
      </div>
    </div>
  );
}
