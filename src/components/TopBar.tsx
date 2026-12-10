"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { Check, ChevronLeft, Copy, ExternalLink, KeyRound, LogOut, Search, Zap } from "lucide-react";
import { toast } from "sonner";
import { DotCanvas } from "./DotCanvas";
import { useFolioAuth, type FolioAuth } from "./Wallet";
import { BRAND } from "@/lib/brand";
import { ring } from "@/lib/dots";
import { usd } from "@/lib/format";
import { LAMPORTS, USDC_MINT, shortAddr, type WalletBalances } from "@/lib/rebalance-plan";
import { balances } from "@/lib/swaps";

const TABS = [
  { href: "/explore", label: "Explore", match: (p: string) => p.startsWith("/explore") || p.startsWith("/b/") },
  { href: "/build", label: "Build", match: (p: string) => p.startsWith("/build") },
  { href: "/portfolio", label: "Portfolio", match: (p: string) => p.startsWith("/portfolio") },
] as const;

export function TopBar() {
  // usePathname has no prerender value on dynamic routes; the fallback renders the bar with no tab selected.
  return (
    <Suspense fallback={<Bar pathname={null} />}>
      <ActiveBar />
    </Suspense>
  );
}

function ActiveBar() {
  return <Bar pathname={usePathname()} />;
}

function Bar({ pathname }: { pathname: string | null }) {
  const detail = pathname?.startsWith("/b/") ?? false;
  return (
    <header className="topbar" data-detail={detail ? "" : undefined}>
      <div className="topbar-in">
        <Link href="/explore" className="topbar-back icon-btn" aria-label="Back to Explore">
          <ChevronLeft size={20} strokeWidth={1.8} aria-hidden />
        </Link>
        <Link href="/" className="topbar-brand" aria-label={`${BRAND.name} home`}>
          <DotCanvas field={ring} className="dots topbar-mark" />
          <span className="topbar-wm">{BRAND.name}</span>
        </Link>
        <nav className="topbar-nav" aria-label="Primary">
          {TABS.map((t) => {
            const on = pathname != null && t.match(pathname);
            return (
              <Link key={t.href} href={t.href} className={on ? "nav-tab on" : "nav-tab"} aria-current={on ? "page" : undefined}>
                {t.label}
              </Link>
            );
          })}
        </nav>
        <div className="topbar-right">
          <button type="button" className="search-field" aria-label="Search baskets or tokens" onClick={() => window.dispatchEvent(new CustomEvent("folio:open-search"))}>
            <span>Search baskets or tokens</span>
            <kbd className="kbd">⌘K</kbd>
            <Search size={18} strokeWidth={1.8} aria-hidden />
          </button>
          <WalletButton />
        </div>
      </div>
    </header>
  );
}

function WalletButton() {
  const { connecting } = useWallet();
  const auth = useFolioAuth();
  if (!auth.activeAddress) {
    return (
      <button type="button" className="acct" onClick={auth.login} disabled={connecting || !auth.ready}>
        <span>{connecting ? "Connecting…" : auth.privyConfigured ? "Sign in" : "Connect wallet"}</span>
      </button>
    );
  }
  // Keyed by address so a sign-out or account switch resets the menu.
  return <ConnectedWallet key={auth.activeAddress} addr={auth.activeAddress} auth={auth} />;
}

function ConnectedWallet({ addr, auth }: { addr: string; auth: FolioAuth }) {
  const embedded = auth.walletKind === "privy";
  const auto = embedded && !!auth.embeddedWallet?.delegated;
  const label = auth.account?.label ?? (embedded ? "Account" : shortAddr(addr));
  const sub = auth.account?.sub ?? shortAddr(addr);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [bal, setBal] = useState<WalletBalances | null>(null);
  const [solUsd, setSolUsd] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const ac = new AbortController();
    balances(addr, ac.signal).then(setBal).catch(() => {});
    fetch("/api/prices?ids=solana", { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((p: Record<string, number>) => {
        if (typeof p.solana === "number") setSolUsd(p.solana);
      })
      .catch(() => {});
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      ac.abort();
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, addr]);

  const solAmt = bal ? bal.sol / LAMPORTS : null;
  const usdcRaw = bal?.tokens[USDC_MINT];
  const usdcAmt = bal ? (usdcRaw ? Number(usdcRaw.amount) / 10 ** usdcRaw.decimals : 0) : null;
  const totalUsd = solAmt != null && usdcAmt != null && solUsd != null ? solAmt * solUsd + usdcAmt : null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(addr);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
      toast.success("Address copied");
    } catch {
      toast.error("Couldn't copy");
    }
  };

  return (
    <div className="wallet" ref={root}>
      <button ref={trigger} type="button" className="acct" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span>{label}</span>
        {auto && (
          <span className="acct-auto" title="Auto-rebalance signer active">
            Auto
          </span>
        )}
      </button>
      {open && (
        <div className="popover wallet-menu" role="menu" aria-label="Account">
          <div className="wallet-menu-head">
            <span className="lbl">Signed in as</span>
            <span className="wallet-menu-addr">{sub}</span>
          </div>
          <div className="wallet-menu-box">
            <div className="wallet-menu-box-top">
              <span className="lbl">SOL and USDC in wallet</span>
              <span className="wallet-menu-usd">{totalUsd == null ? "…" : usd(totalUsd)}</span>
            </div>
            <button type="button" className="wallet-menu-copy" onClick={copy} title={addr}>
              <span className="num">{shortAddr(addr)}</span>
              <span className="wallet-menu-copy-ic">
                {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
                {copied ? "Copied" : "Copy"}
              </span>
            </button>
            <div className="wallet-menu-bals">
              <div>
                <span>SOL</span>
                <b>{solAmt == null ? "…" : solAmt.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 4 })}</b>
              </div>
              <div>
                <span>USDC</span>
                <b>{usdcAmt == null ? "…" : usd(usdcAmt)}</b>
              </div>
            </div>
          </div>
          <a role="menuitem" className="menu-item" href={`https://solscan.io/account/${addr}`} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}>
            <ExternalLink size={15} aria-hidden />
            View on Solscan
          </a>
          {embedded && (
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                setOpen(false);
                void auth.exportKey();
              }}
            >
              <KeyRound size={15} aria-hidden />
              Export key
            </button>
          )}
          {auth.privyConfigured && (
            <Link role="menuitem" className="menu-item" href="/portfolio" onClick={() => setOpen(false)}>
              <Zap size={15} aria-hidden />
              Auto-rebalance
            </Link>
          )}
          <div className="menu-sep" aria-hidden />
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => {
              setOpen(false);
              void auth.logout();
            }}
          >
            <LogOut size={15} aria-hidden />
            {auth.authenticated ? "Sign out" : "Disconnect"}
          </button>
        </div>
      )}
    </div>
  );
}
