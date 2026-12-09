"use client";
// Wallet connects on the first Buy, not before. One installed wallet connects
// directly; several show a picker; none offers to open the page in a wallet app.
import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import { WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import type { VersionedTransaction } from "@solana/web3.js";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Sheet } from "./Sheet";

export type Signer = { owner: string; signAll: (<T extends VersionedTransaction>(txs: T[]) => Promise<T[]>) | undefined };
type Ensure = () => Promise<Signer | null>;
const Ctx = createContext<Ensure>(async () => null);
export const useEnsureWallet = () => useContext(Ctx);

export function Providers({ children }: { children: ReactNode }) {
  return (
    <WalletProvider wallets={[]} autoConnect>
      <Gate>{children}</Gate>
    </WalletProvider>
  );
}

function Gate({ children }: { children: ReactNode }) {
  const { wallets, select, publicKey, signAllTransactions, connecting } = useWallet();
  const [open, setOpen] = useState(false);
  const waiters = useRef<((s: Signer | null) => void)[]>([]);
  const installed = wallets.filter((w) => w.readyState === WalletReadyState.Installed);
  const settle = useCallback((s: Signer | null) => waiters.current.splice(0).forEach((r) => r(s)), []);

  // A connect attempt that ends without a key (rejected, closed) cancels the tap.
  const wasConnecting = useRef(false);
  useEffect(() => {
    if (wasConnecting.current && !connecting && !publicKey) settle(null);
    wasConnecting.current = connecting;
  }, [connecting, publicKey, settle]);

  // Resolve pending Buy taps once the wallet is connected.
  useEffect(() => {
    if (publicKey) settle({ owner: publicKey.toBase58(), signAll: signAllTransactions });
  }, [publicKey, signAllTransactions, settle]);

  const ensure: Ensure = useCallback(() => {
    if (publicKey) return Promise.resolve({ owner: publicKey.toBase58(), signAll: signAllTransactions });
    return new Promise((resolve) => {
      waiters.current.push(resolve);
      if (installed.length === 1) select(installed[0].adapter.name as WalletName);
      else setOpen(true);
    });
  }, [publicKey, signAllTransactions, installed, select]);

  const close = () => {
    setOpen(false);
    settle(null);
  };
  const pick = (name: WalletName) => {
    setOpen(false);
    select(name);
  };
  const here = typeof window === "undefined" ? "" : window.location.href;

  return (
    <Ctx.Provider value={ensure}>
      {children}
      <Sheet open={open && !publicKey} onClose={close} title="Connect a wallet">
        {installed.length > 0 ? (
          <div className="stack">
            {installed.map((w) => (
              <button key={w.adapter.name} className="btn wide" onClick={() => pick(w.adapter.name as WalletName)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={w.adapter.icon} alt="" width={22} height={22} />
                {w.adapter.name}
              </button>
            ))}
          </div>
        ) : (
          <div className="stack">
            <p className="fine left">No Solana wallet in this browser. Open receipts inside your wallet app:</p>
            <a className="btn wide" href={`https://phantom.app/ul/browse/${encodeURIComponent(here)}?ref=${encodeURIComponent(here)}`}>
              Open in Phantom
            </a>
            <a className="btn wide" href={`https://solflare.com/ul/v1/browse/${encodeURIComponent(here)}?ref=${encodeURIComponent(here)}`}>
              Open in Solflare
            </a>
          </div>
        )}
      </Sheet>
    </Ctx.Provider>
  );
}
