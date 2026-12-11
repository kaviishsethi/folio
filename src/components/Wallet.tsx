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
import { WalletReadyState, type SignerWalletAdapter, type WalletName } from "@solana/wallet-adapter-base";
import { WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import { VersionedTransaction } from "@solana/web3.js";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Sheet } from "./Sheet";
import { BRAND } from "@/lib/brand";
import { prepareDepositTx, sendDepositTx } from "@/lib/deposit";
import { errText } from "@/lib/rebalance-plan";
import { notifyRebalanceChanged, unenrollAutoRebalance } from "@/lib/auto-rebalance-client";

const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? "";
const SIGNER_ID = process.env.NEXT_PUBLIC_PRIVY_SIGNER_ID ?? "";
const POLICY_ID = process.env.NEXT_PUBLIC_PRIVY_POLICY_ID ?? "";

export type Signer = {
  owner: string;
  isPrivy: boolean;
  signAll: (<T extends VersionedTransaction>(txs: T[]) => Promise<T[]>) | undefined;
};
type Ensure = () => Promise<Signer | null>;
const Ctx = createContext<Ensure>(async () => null);
export const useEnsureWallet = () => useContext(Ctx);

export type InstalledWallet = { name: string; icon: string };

export type AccountLabel = { label: string; sub?: string; mono?: boolean };

export type FolioAuth = {
  privyConfigured: boolean;
  signerConfigured: boolean;
  ready: boolean;
  authenticated: boolean;
  activeAddress: string | null;
  account: AccountLabel | null;
  walletKind: "privy" | "external" | null;
  embeddedWallet: { address: string; delegated: boolean } | null;
  installedWallets: InstalledWallet[];
  login: () => void;
  createEmbeddedWallet: () => Promise<void>;
  logout: () => Promise<void>;
  exportKey: () => Promise<void>;
  enableAutoSigner: () => Promise<boolean>;
  revokeAutoSigner: () => Promise<boolean>;
  depositFromWallet: (walletName: string, input: { solLamports?: bigint; usdcRaw?: bigint }) => Promise<{ signature: string }>;
  getAccessToken: () => Promise<string | null>;
};
const noop = async () => {};
const AuthCtx = createContext<FolioAuth>({
  privyConfigured: false,
  signerConfigured: false,
  ready: false,
  authenticated: false,
  activeAddress: null,
  account: null,
  walletKind: null,
  embeddedWallet: null,
  installedWallets: [],
  login: () => {},
  createEmbeddedWallet: noop,
  logout: noop,
  exportKey: noop,
  enableAutoSigner: async () => false,
  revokeAutoSigner: async () => false,
  depositFromWallet: async () => {
    throw new Error("Deposit unavailable");
  },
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
  account: AccountLabel | null;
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
      appearance: { theme: "light", accentColor: "#0a0a0a", walletChainType: "solana-only" },
      loginMethods: ["email", "google", "wallet"],
      embeddedWallets: { showWalletUIs: false, solana: { createOnLogin: "all-users" } },
      externalWallets: { solana: { connectors: toSolanaWalletConnectors({ shouldAutoConnect: false }) } },
    }),
    [],
  );
  return (
    <PrivyProvider appId={appId} config={config}>
      <WalletProvider wallets={[]} autoConnect={false}>
        <PrivyBridge>{children}</PrivyBridge>
      </WalletProvider>
    </PrivyProvider>
  );
}

const isEmbeddedSolana = (a: { type: string }): a is WalletWithMetadata =>
  a.type === "wallet" &&
  (a as WalletWithMetadata).chainType === "solana" &&
  ((a as WalletWithMetadata).walletClientType === "privy" || (a as WalletWithMetadata).walletClientType === "privy-v2");

const isExternalSolana = (a: { type: string }): a is WalletWithMetadata =>
  a.type === "wallet" &&
  (a as WalletWithMetadata).chainType === "solana" &&
  (a as WalletWithMetadata).walletClientType !== "privy" &&
  (a as WalletWithMetadata).walletClientType !== "privy-v2";

const shortWallet = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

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
  const externalLinked = authenticated ? user?.linkedAccounts.find(isExternalSolana) : undefined;
  const externalAddress = externalLinked?.address ?? null;
  const email = authenticated ? (user?.email?.address ?? user?.google?.email ?? null) : null;
  const account = useMemo<AccountLabel | null>(() => {
    if (!authenticated) return null;
    if (email) {
      const handle = email.split("@")[0] ?? email;
      return { label: handle.length > 16 ? `${handle.slice(0, 15)}…` : handle, sub: email, mono: false };
    }
    if (externalAddress) {
      return { label: shortWallet(externalAddress), sub: shortWallet(externalAddress), mono: true };
    }
    return { label: "Account", mono: false };
  }, [authenticated, email, externalAddress]);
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
      account,
      embedded,
      signerWallet,
      login: () => login(),
      logout,
      exportWallet: (address) => exportWallet({ address }),
      createWallet: async () => {
        await createWallet();
      },
      addSigner: async (address) => {
        await addSigners({ address, signers: [{ signerId: SIGNER_ID, policyIds: [POLICY_ID] }] });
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
    [ready, authenticated, account, embedded, signerWallet, login, logout, exportWallet, createWallet, addSigners, removeSigners, getAccessToken, signTransaction],
  );
  return <Gate privy={api}>{children}</Gate>;
}

// ---------------------------------------------------------------- Gate: one signer, one auth surface

function Gate({ privy, children }: { privy: PrivyApi | null; children: ReactNode }) {
  const { wallets, select, publicKey, signAllTransactions, connecting, connected, disconnect } = useWallet();
  const [sheet, setSheet] = useState(false);
  const waiters = useRef<((s: Signer | null) => void)[]>([]);
  const installed = useMemo(
    () => wallets.filter((w) => w.readyState === WalletReadyState.Installed && !/privy/i.test(w.adapter.name)),
    [wallets],
  );
  const installedWallets = useMemo<InstalledWallet[]>(
    () => installed.map((w) => ({ name: w.adapter.name, icon: w.adapter.icon })),
    [installed],
  );
  const settle = useCallback((s: Signer | null) => waiters.current.splice(0).forEach((r) => r(s)), []);

  const privyRef = useRef(privy);
  const embedded = privy?.embedded ?? null;
  const embeddedRef = useRef(embedded);
  useEffect(() => {
    privyRef.current = privy;
    embeddedRef.current = embedded;
  }, [privy, embedded]);
  const signerWallet = privy?.signerWallet ?? null;
  const signTransaction = privy?.signTransaction;
  const privySigner = useMemo<Signer | null>(() => {
    if (!signerWallet || !signTransaction) return null;
    return {
      owner: signerWallet.address,
      isPrivy: Boolean(embedded && signerWallet.address === embedded.address),
      signAll: async <T extends VersionedTransaction>(txs: T[]) => {
        if (txs.length === 0) return [];
        const out = await signTransaction(...txs.map((tx) => ({ transaction: tx.serialize(), wallet: signerWallet, chain: "solana:mainnet" as const })));
        return (Array.isArray(out) ? out : [out]).map((o) => VersionedTransaction.deserialize(o.signedTransaction) as T);
      },
    };
  }, [signerWallet, signTransaction, embedded]);
  const adapterOwner = publicKey?.toBase58() ?? null;
  const adapterSigner = useMemo<Signer | null>(
    () => (adapterOwner ? { owner: adapterOwner, isPrivy: false, signAll: signAllTransactions } : null),
    [adapterOwner, signAllTransactions],
  );
  // Account wallet first, then a connected wallet-adapter wallet, then an external wallet used to sign in to Privy.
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
    else setSheet(true);
  }, [installed, select]);

  const ensure: Ensure = useCallback(() => {
    if (current) return Promise.resolve(current);
    if (privy && !privy.ready) {
      toast.error("Sign-in is still loading. Try again in a moment.");
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      waiters.current.push(resolve);
      if (privy) {
        if (privy.authenticated && !privy.embedded) {
          void privy.createWallet().catch(() => settle(null));
        } else {
          privy.login();
        }
      } else {
        openExternal();
      }
    });
  }, [current, privy, openExternal, settle]);

  const close = () => {
    setSheet(false);
    settle(null);
  };
  const pick = (name: WalletName) => {
    setSheet(false);
    select(name);
  };
  const here = typeof window === "undefined" ? "" : window.location.href;

  const getAccessToken = useCallback(async () => {
    const p = privyRef.current;
    return p?.authenticated ? p.getAccessToken() : null;
  }, []);

  const depositFromWallet = useCallback(
    async (walletName: string, input: { solLamports?: bigint; usdcRaw?: bigint }) => {
      const token = await getAccessToken();
      if (!token) throw new Error("Sign in first");
      const target = installed.find((w) => w.adapter.name === walletName)?.adapter as SignerWalletAdapter | undefined;
      if (!target) throw new Error(`${walletName} is not available`);
      if (!target.connected || !target.publicKey) await target.connect();
      if (!target.publicKey) throw new Error(`Couldn't connect ${walletName}`);
      if (typeof target.signTransaction !== "function") throw new Error(`${walletName} doesn't support signing transactions`);
      const tx = await prepareDepositTx(token, { from: target.publicKey.toBase58(), ...input });
      const signed = await target.signTransaction(tx);
      const signature = await sendDepositTx(token, signed);
      return { signature };
    },
    [getAccessToken, installed],
  );

  const auth = useMemo<FolioAuth>(() => {
    const embeddedAddr = embedded?.address ?? null;
    return {
      privyConfigured: Boolean(PRIVY_APP_ID),
      signerConfigured: Boolean(PRIVY_APP_ID && SIGNER_ID && POLICY_ID),
      ready: privy ? privy.ready : true,
      authenticated: Boolean(privy?.authenticated),
      activeAddress: current?.owner ?? null,
      account: privy?.account ?? (adapterOwner ? { label: shortWallet(adapterOwner), sub: shortWallet(adapterOwner), mono: true } : null),
      walletKind,
      embeddedWallet: embedded,
      installedWallets,
      login: () => (privy ? privy.login() : void ensure()),
      createEmbeddedWallet: async () => {
        if (!privy) return;
        try {
          await privy.createWallet();
          toast.success("Account ready");
        } catch (e) {
          toast.error("Couldn't set up account", { description: errText(e) });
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
        const emb = embeddedRef.current;
        if (!privy || !emb) {
          toast.error("Sign in first");
          return false;
        }
        if (emb.delegated) return true;
        if (!SIGNER_ID || !POLICY_ID) {
          toast.error("Signer not configured");
          return false;
        }
        try {
          await privy.addSigner(emb.address);
        } catch (e) {
          if (!/already/i.test(errText(e))) {
            toast.error("Couldn't enable auto-rebalance", { description: errText(e) });
            return false;
          }
        }
        privy.setDelegated(emb.address, true);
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
        toast.success("Auto-rebalance disabled", {
          description: unenrolled.status === "fulfilled" ? "All baskets unenrolled." : "Signer removed.",
        });
        return true;
      },
      depositFromWallet,
      getAccessToken,
    };
  }, [privy, embedded, current, adapterOwner, walletKind, installedWallets, ensure, connected, disconnect, depositFromWallet, getAccessToken]);

  return (
    <Ctx.Provider value={ensure}>
      <AuthCtx.Provider value={auth}>
        {children}
        <Sheet open={sheet && !current} onClose={close} title="Connect wallet">
          <div className="stack">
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
                <p className="fine left">Open {BRAND.name} in a Solana wallet:</p>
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
