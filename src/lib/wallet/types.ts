/**
 * CADELYT — Solana Wallet Standard and Authentication Types.
 *
 * Provides vendor-neutral types for Solana wallet interaction,
 * Sign In With Solana (SIWS) authentication, and SOL payment execution.
 */

export type SupportedWalletName = "phantom" | "solflare" | "wallet-standard" | "custom";

export interface WalletAccount {
  /** Base58-encoded 32-byte Solana public key */
  address: string;
  /** Raw 32-byte public key */
  publicKey: Uint8Array;
  /** Supported chains, e.g. ["solana:mainnet"] */
  chains?: string[];
}

export interface WalletProvider {
  /** Identifier name, e.g. "Phantom", "Solflare" */
  name: string;
  /** Provider icon URL or SVG data URI */
  icon?: string;
  /** Connect to the wallet, requesting account access */
  connect: () => Promise<WalletAccount>;
  /** Disconnect active session */
  disconnect: () => Promise<void>;
  /** Sign an arbitrary byte message using the active account's private key (Ed25519) */
  signMessage: (message: Uint8Array) => Promise<Uint8Array>;
  /** Sign and send a wire transaction to Solana */
  signAndSendTransaction?: (transaction: Uint8Array) => Promise<{ signature: string }>;
  /** Sign a wire transaction without submitting */
  signTransaction?: (transaction: Uint8Array) => Promise<Uint8Array>;
  /** Whether the wallet is currently connected */
  isConnected: () => boolean;
  /** Current active account or null */
  account: WalletAccount | null;
}

export interface AuthChallenge {
  /** Cryptographically random single-use nonce */
  nonce: string;
  /** Formatted SIWS plaintext message to be signed by the wallet */
  message: string;
  /** ISO timestamp of issuance */
  issuedAt: string;
  /** ISO timestamp of expiration (5-minute TTL) */
  expiresAt: string;
  /** FQDN domain bound to this challenge */
  domain: string;
  /** Base58 wallet address requested */
  address: string;
}

export interface VerifySignatureInput {
  address: string;
  signatureBase58: string;
  message: string;
  nonce: string;
}

export interface AuthSessionResponse {
  success: boolean;
  error?: string;
  session?: {
    accessToken: string;
    refreshToken: string;
    expiresAt?: number;
    user: {
      id: string;
      email?: string;
      walletAddress: string;
    };
  };
}

export type RenewalMode = "manual" | "auto_renew";

export interface RenewalPreference {
  mode: RenewalMode;
  disclaimerAccepted: boolean;
  note?: string;
}
