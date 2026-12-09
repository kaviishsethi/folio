"use client";
// Two ways to hold a basket, one signer interface:
//  - a Privy embedded Solana wallet (email/Google sign-in, non-custodial, can delegate a
//    revocable Jupiter-only session signer for auto-rebalance), when NEXT_PUBLIC_PRIVY_APP_ID is set;
//  - any installed Solana wallet (Phantom, Solflare, Backpack) through wallet-adapter, always.
// The wallet connects on the first Buy, not before.
import { PrivyProvider, useLogin, usePrivy, useSigners, type PrivyClientConfig, type WalletWithMetadata } from "@privy-io/react-auth";
import {
  toSolanaWalletConnectors,
  useCreateWallet,
  useExportWallet,
  useSignTransaction,
  useWallets as usePrivySolanaWallets,
} from "@privy-io/react-auth/solana";
import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import { WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import { VersionedTransaction } from "@solana/web3.js";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Sheet } from "./Sheet";
import { BRAND } from "@/lib/brand";
import { errText } from "@/lib/rebalance-plan";
import { notifyRebalanceChanged, unenrollAutoRebalance } from "@/lib/auto-rebalance-client";

const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? "";
const SIGNER_ID = process.env.NEXT_PUBLIC_PRIVY_SIGNER_ID ?? "";
const POLICY_ID = process.env.NEXT_PUBLIC_PRIVY_POLICY_ID ?? "";

export type Signer = { owner: string; signAll: (<T extends VersionedTransaction>(txs: T[]) => Promise<T[]>) | undefined };
type Ensure = () => Promise<Signer | null>;
const Ctx = createContext<Ensure>(async () => null);
export const useEnsureWallet = () => useContext(Ctx);

export type FolioAuth = {
  privyConfigured: boolean;
  signerConfigured: boolean;
  ready: boolean;
  authenticated: boolean;
  activeAddress: string | null;
  walletKind: "privy" | "external" | null;
  embeddedWallet: { address: string; delegated: boolean } | null;
  login: () => void;
  createEmbeddedWallet: () => Promise<void>;
  logout: () => Promise<void>;
  exportKey: () => Promise<void>;
  enableAutoSigner: () => Promise<boolean>;
  revokeAutoSigner: () => Promise<boolean>;
  getAccessToken: () => Promise<string | null>;
};
const noop = async () => {};
const AuthCtx = createContext<FolioAuth>({
  privyConfigured: false,
  signerConfigured: false,
  ready: false,
  authenticated: false,
  activeAddress: null,
  walletKind: null,
  embeddedWallet: null,
  login: () => {},
  createEmbeddedWallet: noop,
  logout: noop,
  exportKey: noop,
  enableAutoSigner: async () => false,
  revokeAutoSigner: async () => false,
  getAccessToken: async () => null,
});
export const useFolioAuth = () => useContext(AuthCtx);

export function Providers({ children }: { children: ReactNode }) {
  // Privy throws on an empty app id, so without one the app runs on wallet-adapter alone.
  if (!PRIVY_APP_ID) {
    return (
      <WalletProvider wallets={[]} autoConnect>
        <Gate privy={null}>{children}</Gate>
      </WalletProvider>
    );
  }
  return <PrivyRoot appId={PRIVY_APP_ID}>{children}</PrivyRoot>;
}

// ---------------------------------------------------------------- Privy bridge

type PrivyApi = {
  ready: boolean;
  authenticated: boolean;
  embedded: { address: string; delegated: boolean } | null;
  /** Wallet Privy can sign with: the embedded one, else an external wallet the user signed in with. */
  signerWallet: ReturnType<typeof usePrivySolanaWallets>["wallets"][number] | null;
  login: () => void;
  logout: () => Promise<void>;
  exportWallet: (address: string) => Promise<void>;
  createWallet: () => Promise<void>;
  addSigner: (address: string) => Promise<void>;
  removeSigners: (address: string) => Promise<void>;
  setDelegated: (address: string, on: boolean) => void;
  getAccessToken: () => Promise<string | null>;
  signTransaction: ReturnType<typeof useSignTransaction>["signTransaction"];
  /** Gate registers what to do when the Privy login modal closes without signing in. */
  setLoginExit: (fn: () => void) => void;
};

function PrivyRoot({ appId, children }: { appId: string; children: ReactNode }) {
  const config = useMemo<PrivyClientConfig>(
    () => ({
      appearance: { theme: "light", accentColor: "#2355FF", walletChainType: "solana-only" },
      loginMethods: ["email", "google", "wallet"],
      embeddedWallets: { solana: { createOnLogin: "users-without-wallets" } },
      externalWallets: { solana: { connectors: toSolanaWalletConnectors() } },
    }),
    [],
  );
  return (
    <PrivyProvider appId={appId} config={config}>
      <WalletProvider wallets={[]} autoConnect>
        <PrivyBridge>{children}</PrivyBridge>
      </WalletProvider>
    </PrivyProvider>
  );
}

const isEmbeddedSolana = (a: { type: string }): a is WalletWithMetadata =>
  a.type === "wallet" &&
  (a as WalletWithMetadata).chainType === "solana" &&
  ((a as WalletWithMetadata).walletClientType === "privy" || (a as WalletWithMetadata).walletClientType === "privy-v2");

function PrivyBridge({ children }: { children: ReactNode }) {
  const { ready, authenticated, user, logout, getAccessToken } = usePrivy();
  const onLoginExit = useRef<(() => void) | null>(null);
  const { login } = useLogin({ onError: () => onLoginExit.current?.() });
  const { wallets } = usePrivySolanaWallets();
  const { addSigners, removeSigners } = useSigners();
  const { exportWallet } = useExportWallet();
  const { createWallet } = useCreateWallet();
  const { signTransaction } = useSignTransaction();
  // addSigners/removeSigners refresh `user`, but keep the outcome locally so the UI never lags it.
  const [delegated, setDelegatedMap] = useState<Record<string, boolean>>({});

  const linked = authenticated ? user?.linkedAccounts.find(isEmbeddedSolana) : undefined;
  const embeddedAddress = linked?.address ?? null;
  const embeddedDelegated = linked ? (delegated[linked.address] ?? linked.delegated) : false;
  const embedded = useMemo(
    () => (embeddedAddress ? { address: embeddedAddress, delegated: embeddedDelegated } : null),
    [embeddedAddress, embeddedDelegated],
  );
  const signerWallet = authenticated ? (wallets.find((w) => w.address === embeddedAddress) ?? wallets[0] ?? null) : null;

  const api = useMemo<PrivyApi>(
    () => ({
      ready,
      authenticated,
      embedded,
      signerWallet,
      login: () => login(),
      logout,
      exportWallet: (address) => exportWallet({ address }),
      createWallet: async () => {
        await createWallet();
      },
      addSigner: async (address) => {
        await addSigners({ address, signers: [{ signerId: SIGNER_ID, ...(POLICY_ID ? { policyIds: [POLICY_ID] } : {}) }] });
      },
      removeSigners: async (address) => {
        await removeSigners({ address });
      },
      setDelegated: (address, on) => setDelegatedMap((m) => ({ ...m, [address]: on })),
      getAccessToken,
      signTransaction,
      setLoginExit: (fn) => {
        onLoginExit.current = fn;
      },
    }),
    [ready, authenticated, embedded, signerWallet, login, logout, exportWallet, createWallet, addSigners, removeSigners, getAccessToken, signTransaction],
  );
  return <Gate privy={api}>{children}</Gate>;
}

// ---------------------------------------------------------------- Gate: one signer, one auth surface

function Gate({ privy, children }: { privy: PrivyApi | null; children: ReactNode }) {
  const { wallets, select, publicKey, signAllTransactions, connecting, connected, disconnect } = useWallet();
  const [sheet, setSheet] = useState<"any" | "external" | null>(null);
  const waiters = useRef<((s: Signer | null) => void)[]>([]);
  const installed = wallets.filter((w) => w.readyState === WalletReadyState.Installed);
  const settle = useCallback((s: Signer | null) => waiters.current.splice(0).forEach((r) => r(s)), []);

  const signerWallet = privy?.signerWallet ?? null;
  const signTransaction = privy?.signTransaction;
  const privySigner = useMemo<Signer | null>(() => {
    if (!signerWallet || !signTransaction) return null;
    return {
      owner: signerWallet.address,
      signAll: async <T extends VersionedTransaction>(txs: T[]) => {
        if (txs.length === 0) return [];
        const out = await signTransaction(...txs.map((tx) => ({ transaction: tx.serialize(), wallet: signerWallet, chain: "solana:mainnet" as const })));
        return (Array.isArray(out) ? out : [out]).map((o) => VersionedTransaction.deserialize(o.signedTransaction) as T);
      },
    };
  }, [signerWallet, signTransaction]);
  const adapterOwner = publicKey?.toBase58() ?? null;
  const adapterSigner = useMemo<Signer | null>(
    () => (adapterOwner ? { owner: adapterOwner, signAll: signAllTransactions } : null),
    [adapterOwner, signAllTransactions],
  );
  // Embedded wallet first, then a connected wallet-adapter wallet, then an external wallet used to sign in to Privy.
  const embedded = privy?.embedded ?? null;
  const current = (embedded && privySigner?.owner === embedded.address ? privySigner : null) ?? adapterSigner ?? privySigner;
  const walletKind: FolioAuth["walletKind"] = !current ? null : embedded && current.owner === embedded.address ? "privy" : "external";

  // A wallet-adapter connect that ends without a key (rejected, closed) cancels the tap.
  const wasConnecting = useRef(false);
  useEffect(() => {
    if (wasConnecting.current && !connecting && !publicKey) settle(null);
    wasConnecting.current = connecting;
  }, [connecting, publicKey, settle]);

  // So does closing the Privy modal.
  useEffect(() => {
    if (!privy) return;
    privy.setLoginExit(() => settle(null));
  }, [privy, settle]);

  // Resolve pending Buy taps once any signer is ready.
  useEffect(() => {
    if (current) settle(current);
  }, [current, settle]);

  const openExternal = useCallback(() => {
    if (installed.length === 1) select(installed[0].adapter.name as WalletName);
    else setSheet("external");
  }, [installed, select]);

  const ensure: Ensure = useCallback(() => {
    if (current) return Promise.resolve(current);
    return new Promise((resolve) => {
      waiters.current.push(resolve);
      if (privy) setSheet("any");
      else openExternal();
    });
  }, [current, privy, openExternal]);

  const close = () => {
    setSheet(null);
    settle(null);
  };
  const pick = (name: WalletName) => {
    setSheet(null);
    select(name);
  };
  const viaPrivy = () => {
    setSheet(null);
    privy?.login();
  };
  const here = typeof window === "undefined" ? "" : window.location.href;

  const getAccessToken = useCallback(async () => (privy?.authenticated ? privy.getAccessToken() : null), [privy]);

  const auth = useMemo<FolioAuth>(() => {
    const embeddedAddr = embedded?.address ?? null;
    return {
      privyConfigured: Boolean(PRIVY_APP_ID),
      signerConfigured: Boolean(PRIVY_APP_ID && SIGNER_ID),
      ready: privy ? privy.ready : true,
      authenticated: Boolean(privy?.authenticated),
      activeAddress: current?.owner ?? null,
      walletKind,
      embeddedWallet: embedded,
      login: () => (privy ? privy.login() : void ensure()),
      createEmbeddedWallet: async () => {
        if (!privy) return;
        try {
          await privy.createWallet();
          toast.success("Wallet created");
        } catch (e) {
          toast.error("Couldn't create wallet", { description: errText(e) });
        }
      },
      logout: async () => {
        if (privy?.authenticated) await privy.logout();
        if (connected) await disconnect().catch(() => {});
      },
      exportKey: async () => {
        if (!privy || !embeddedAddr) return;
        try {
          await privy.exportWallet(embeddedAddr);
        } catch (e) {
          toast.error("Couldn't open key export", { description: errText(e) });
        }
      },
      enableAutoSigner: async () => {
        if (!privy || !embedded) {
          toast.error("Sign in first");
          return false;
        }
        if (embedded.delegated) return true;
        if (!SIGNER_ID) {
          toast.error("Signer not configured");
          return false;
        }
        try {
          await privy.addSigner(embedded.address);
        } catch (e) {
          if (!/already/i.test(errText(e))) {
            toast.error("Couldn't enable signer", { description: errText(e) });
            return false;
          }
        }
        privy.setDelegated(embedded.address, true);
        toast.success("Auto-rebalance enabled", { description: "Jupiter swaps only. Revoke anytime." });
        return true;
      },
      revokeAutoSigner: async () => {
        if (!privy || !embedded) return false;
        const token = await privy.getAccessToken();
        const [unenrolled, removed] = await Promise.allSettled([
          token ? unenrollAutoRebalance(token) : Promise.reject(new Error("Not signed in")),
          privy.removeSigners(embedded.address),
        ]);
        notifyRebalanceChanged();
        if (removed.status === "rejected") {
          toast.error("Couldn't revoke signer", { description: errText(removed.reason) });
          return false;
        }
        privy.setDelegated(embedded.address, false);
        toast.success("Signer revoked", {
          description: unenrolled.status === "fulfilled" ? "Auto-rebalance turned off." : "Signer removed.",
        });
        return true;
      },
      getAccessToken,
    };
  }, [privy, embedded, current, walletKind, ensure, connected, disconnect, getAccessToken]);

  return (
    <Ctx.Provider value={ensure}>
      <AuthCtx.Provider value={auth}>
        {children}
        <Sheet open={sheet != null && !current} onClose={close} title={sheet === "any" ? "Sign in" : "Connect wallet"}>
          <div className="stack">
            {sheet === "any" && (
              <>
                <button className="btn pri wide" onClick={viaPrivy}>
                  Email or Google
                </button>
                <p className="fine left">Non-custodial embedded wallet. Required for auto-rebalance.</p>
              </>
            )}
            {installed.length > 0 ? (
              installed.map((w) => (
                <button key={w.adapter.name} className="btn wide" onClick={() => pick(w.adapter.name as WalletName)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={w.adapter.icon} alt="" width={22} height={22} />
                  {w.adapter.name}
                </button>
              ))
            ) : (
              <>
                <p className="fine left">
                  {sheet === "any" ? "Or open in:" : `Open ${BRAND.name} in a Solana wallet:`}
                </p>
                <a className="btn wide" href={`https://phantom.app/ul/browse/${encodeURIComponent(here)}?ref=${encodeURIComponent(here)}`}>
                  Open in Phantom
                </a>
                <a className="btn wide" href={`https://solflare.com/ul/v1/browse/${encodeURIComponent(here)}?ref=${encodeURIComponent(here)}`}>
                  Open in Solflare
                </a>
              </>
            )}
          </div>
        </Sheet>
      </AuthCtx.Provider>
    </Ctx.Provider>
  );
}
