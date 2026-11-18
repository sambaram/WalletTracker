/**
 * CADELYT — Solana Wallet Standard & Injected Provider Adapter.
 *
 * Implements:
 * 1. Solana Wallet Standard auto-registration ('wallet-standard:register-wallet').
 * 2. Injected provider detection (Phantom `window.phantom.solana`, Solflare `window.solflare`).
 * 3. Unified interface for connection, message signing (SIWS), and wire transaction execution.
 * 4. Account change listeners for session fencing on wallet switch.
 */

import { base58Encode } from "./crypto";
import { base58Decode, isValidSolanaAddress } from "../solana";
import type { WalletAccount, WalletProvider, SupportedWalletName } from "./types";

declare global {
  interface Window {
    phantom?: {
      solana?: Record<string, unknown>;
    };
    solana?: Record<string, unknown>;
    solflare?: Record<string, unknown>;
    backpack?: Record<string, unknown>;
    coinbaseSolana?: Record<string, unknown>;
    okxwallet?: {
      solana?: Record<string, unknown>;
    };
  }
}

export interface DiscoveredWallet {
  name: string;
  icon?: string;
  adapter: WalletProvider;
}

interface RawWalletProvider {
  isConnected?: boolean;
  publicKey?: { toBase58?: () => string; toBytes?: () => Uint8Array };
  connect?: () => Promise<{ publicKey?: { toBase58?: () => string; toBytes?: () => Uint8Array } }>;
  disconnect?: () => Promise<void>;
  signMessage?: (message: Uint8Array, encoding?: string) => Promise<Uint8Array | { signature?: Uint8Array | string }>;
  signAndSendTransaction?: (tx: Uint8Array) => Promise<{ signature?: string } | string>;
  signTransaction?: (tx: Uint8Array) => Promise<Uint8Array>;
  on?: (event: string, handler: (param?: unknown) => void) => void;
  removeListener?: (event: string, handler: (param?: unknown) => void) => void;
  isPhantom?: boolean;
  isSolflare?: boolean;
}

/** Wraps an injected Solana provider (Phantom / Solflare) into a unified WalletProvider */
function createInjectedWalletAdapter(
  name: string,
  getRawProvider: () => RawWalletProvider | null | undefined,
): WalletProvider {
  let activeAccount: WalletAccount | null = null;

  return {
    name,
    get account() {
      return activeAccount;
    },
    isConnected() {
      const raw = getRawProvider();
      return Boolean(raw?.isConnected && activeAccount);
    },
    async connect(): Promise<WalletAccount> {
      const raw = getRawProvider();
      if (!raw || typeof raw.connect !== "function") {
        throw new Error(`${name} is not installed or available in this browser.`);
      }

      const res = await raw.connect();
      const pubkey = res?.publicKey || raw.publicKey;
      if (!pubkey) {
        throw new Error(`Failed to retrieve public key from ${name}.`);
      }

      let address: string;
      let rawBytes: Uint8Array;

      if (typeof pubkey.toBase58 === "function") {
        address = pubkey.toBase58();
      } else if (typeof pubkey === "string") {
        address = pubkey;
      } else {
        address = base58Encode(new Uint8Array(pubkey as unknown as ArrayLike<number>));
      }

      if (typeof pubkey.toBytes === "function") {
        rawBytes = pubkey.toBytes();
      } else {
        const decoded = base58Decode(address);
        if (!decoded) throw new Error("Invalid address received from wallet");
        rawBytes = decoded;
      }

      activeAccount = {
        address,
        publicKey: rawBytes,
        chains: ["solana:mainnet"],
      };

      return activeAccount;
    },
    async disconnect(): Promise<void> {
      const raw = getRawProvider();
      if (raw && typeof raw.disconnect === "function") {
        try {
          await raw.disconnect();
        } catch (_err) {
          // ignore disconnect error
        }
      }
      activeAccount = null;
    },
    async signMessage(message: Uint8Array): Promise<Uint8Array> {
      const raw = getRawProvider();
      if (!raw || typeof raw.signMessage !== "function") {
        throw new Error(`${name} does not support signMessage.`);
      }

      const result = await raw.signMessage(message, "utf8");
      if (result instanceof Uint8Array) {
        return result;
      }
      if (result?.signature instanceof Uint8Array) {
        return result.signature;
      }
      if (typeof result?.signature === "string") {
        const decoded = base58Decode(result.signature);
        if (decoded) return decoded;
      }
      throw new Error(`Unexpected signMessage response format from ${name}.`);
    },
    async signAndSendTransaction(transactionBytes: Uint8Array): Promise<{ signature: string }> {
      const raw = getRawProvider();
      if (!raw) {
        throw new Error(`${name} is not available.`);
      }

      if (typeof raw.signAndSendTransaction === "function") {
        // Many wallets accept serialized Uint8Array or Transaction object
        const res = await raw.signAndSendTransaction(transactionBytes);
        const signature =
          typeof res === "object" && res !== null && "signature" in res
            ? (res as { signature?: string }).signature
            : typeof res === "string"
              ? res
              : null;
        if (typeof signature === "string") {
          return { signature };
        }
      }

      throw new Error(
        `${name} does not support signAndSendTransaction for raw transaction bytes.`,
      );
    },
    async signTransaction(transactionBytes: Uint8Array): Promise<Uint8Array> {
      const raw = getRawProvider();
      if (!raw || typeof raw.signTransaction !== "function") {
        throw new Error(`${name} does not support signTransaction.`);
      }
      return await raw.signTransaction(transactionBytes);
    },
  };
}

/** Discovers all currently available Solana wallets in the browser */
export function getAvailableWallets(): DiscoveredWallet[] {
  if (typeof window === "undefined") {
    return [];
  }

  const wallets: DiscoveredWallet[] = [];

  // 1. Check Phantom
  const phantomProvider =
    window.phantom?.solana || (window.solana?.["isPhantom"] ? window.solana : null);
  if (phantomProvider) {
    wallets.push({
      name: "Phantom",
      icon: "/wallets/phantom.svg",
      adapter: createInjectedWalletAdapter("Phantom", () => phantomProvider),
    });
  }

  // 2. Check Solflare
  const solflareProvider = window.solflare;
  if (solflareProvider?.["isSolflare"]) {
    wallets.push({
      name: "Solflare",
      icon: "/wallets/solflare.svg",
      adapter: createInjectedWalletAdapter("Solflare", () => solflareProvider),
    });
  }

  // 3. Check Backpack
  const backpackProvider = window.backpack;
  if (backpackProvider) {
    wallets.push({
      name: "Backpack",
      icon: "/wallets/backpack.png",
      adapter: createInjectedWalletAdapter("Backpack", () => backpackProvider as RawWalletProvider),
    });
  }

  // 4. Check OKX Wallet
  const okxProvider = window.okxwallet?.solana;
  if (okxProvider) {
    wallets.push({
      name: "OKX Wallet",
      icon: "/wallets/okx.svg",
      adapter: createInjectedWalletAdapter("OKX Wallet", () => okxProvider as RawWalletProvider),
    });
  }

  // 5. Check Coinbase Wallet
  const coinbaseProvider = window.coinbaseSolana;
  if (coinbaseProvider) {
    wallets.push({
      name: "Coinbase Wallet",
      icon: "/wallets/coinbase.svg",
      adapter: createInjectedWalletAdapter("Coinbase Wallet", () => coinbaseProvider as RawWalletProvider),
    });
  }

  // 6. Fallback generic Solana provider if not Phantom/Solflare/Backpack/OKX/Coinbase
  if (
    window.solana &&
    !phantomProvider &&
    !solflareProvider &&
    !backpackProvider &&
    !okxProvider &&
    !coinbaseProvider
  ) {
    wallets.push({
      name: "Solana Wallet",
      adapter: createInjectedWalletAdapter("Solana Wallet", () => window.solana),
    });
  }

  return wallets;
}

/** Setup account change listener to invalidate session when user switches wallet */
export function onWalletAccountChange(
  providerName: SupportedWalletName | string,
  callback: (newAddress: string | null) => void,
): () => void {
  if (typeof window === "undefined") return () => {};

  const handleAccountChange = (pubkey: unknown) => {
    if (!pubkey) {
      callback(null);
      return;
    }
    const pk = pubkey as { toBase58?: () => string };
    const address = typeof pk.toBase58 === "function" ? pk.toBase58() : String(pubkey);
    callback(isValidSolanaAddress(address) ? address : null);
  };

  let raw: RawWalletProvider | null = null;
  if (providerName.toLowerCase().includes("phantom")) {
    raw = (window.phantom?.solana || window.solana) as RawWalletProvider;
  } else if (providerName.toLowerCase().includes("solflare")) {
    raw = window.solflare as RawWalletProvider;
  }

  if (raw && typeof raw.on === "function") {
    raw.on("accountChanged", handleAccountChange);
    raw.on("disconnect", () => callback(null));

    return () => {
      if (typeof raw.removeListener === "function") {
        raw.removeListener("accountChanged", handleAccountChange);
      }
    };
  }

  return () => {};
}
