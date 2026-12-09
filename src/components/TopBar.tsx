"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { Check, Copy, ExternalLink, KeyRound, LogOut, Search, Zap } from "lucide-react";
import { toast } from "sonner";
import { FolioMark } from "./Logo";
import { useFolioAuth, type FolioAuth } from "./Wallet";
import { BRAND } from "@/lib/brand";
import { shortAddr } from "@/lib/rebalance-plan";
import autoCss from "./AutoRebalanceCard.module.css";

const TABS = [
  { href: "/", label: "Baskets", match: (p: string) => p === "/" || p.startsWith("/b/") },
  { href: "/portfolio", label: "Portfolio", match: (p: string) => p.startsWith("/portfolio") },
] as const;

export function TopBar() {
  return (
    <header className="topbar">
      <div className="topbar-in">
        <Link href="/" className="topbar-brand" aria-label={`${BRAND.name} home`}>
          <FolioMark size={26} />
          <span className="topbar-wm">{BRAND.name}</span>
        </Link>
        <span className="topbar-div" aria-hidden />
        {/* usePathname has no prerender value on dynamic routes; the fallback shows the tabs unselected. */}
        <Suspense fallback={<NavTabs pathname={null} />}>
          <ActiveNav />
        </Suspense>
        <div className="topbar-right">
          <SearchButton />
          <WalletButton />
        </div>
      </div>
    </header>
  );
}

function ActiveNav() {
  return <NavTabs pathname={usePathname()} />;
}

function NavTabs({ pathname }: { pathname: string | null }) {
  return (
    <nav className="topbar-nav" aria-label="Primary">
      {TABS.map((t) => {
        const on = pathname != null && t.match(pathname);
        return (
          <Link key={t.href} href={t.href} className={on ? "nav-tab on" : "nav-tab"} aria-current={on ? "page" : undefined}>
            {t.label}
            {on && <span className="nav-underline" aria-hidden />}
          </Link>
        );
      })}
    </nav>
  );
}

function SearchButton() {
  return (
    <button type="button" className="icon-btn search-btn" aria-label="Search baskets and tokens" onClick={() => window.dispatchEvent(new CustomEvent("folio:open-search"))}>
      <Search size={16} strokeWidth={2} aria-hidden />
      <kbd className="kbd">⌘K</kbd>
    </button>
  );
}

function WalletButton() {
  const { connecting } = useWallet();
  const auth = useFolioAuth();
  if (!auth.activeAddress) {
    return (
      <button type="button" className="btn-connect" onClick={auth.login} disabled={connecting || !auth.ready}>
        {connecting ? "Connecting…" : auth.privyConfigured ? "Sign in" : "Connect wallet"}
      </button>
    );
  }
  // Keyed by address so a sign-out or account switch resets the menu.
  return <ConnectedWallet key={auth.activeAddress} addr={auth.activeAddress} auth={auth} />;
}

function ConnectedWallet({ addr, auth }: { addr: string; auth: FolioAuth }) {
  const embedded = auth.walletKind === "privy";
  const auto = embedded && !!auth.embeddedWallet?.delegated;
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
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
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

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
      <button
        ref={trigger}
        type="button"
        className="wallet-pill"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="live-dot" aria-hidden />
        <span className="mono">{shortAddr(addr)}</span>
        {auto && (
          <span className={`badge cobalt ${autoCss.autoPill}`} title="Auto-rebalance signer active">
            Auto
          </span>
        )}
      </button>
      {open && (
        <div className="popover wallet-menu" role="menu" aria-label="Wallet">
          <div className="wallet-menu-head">
            <span className="lbl">{embedded ? "Embedded wallet" : "Wallet"}</span>
            <span className="mono wallet-menu-addr">{shortAddr(addr)}</span>
          </div>
          <button type="button" role="menuitem" className="menu-item" onClick={copy}>
            {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
            Copy address
          </button>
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
            className="menu-item danger"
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
