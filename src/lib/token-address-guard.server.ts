/**
 * CADELYT — Wallet vs. token-mint address guard.
 *
 * SPL token mints and signing wallets share the same Base58 public-key format,
 * so the static `validateTrackableWallet` check cannot tell them apart. Without
 * an on-chain check a user can paste a token mint into "Track Wallet" (or send
 * it to the Telegram bot) and CADELYT will silently watch the mint as if it
 * were a trader — a permanent, inert entry that never signs a transaction.
 *
 * This server-only guard asks the RPC for the parsed account and rejects
 * SPL Token / Token-2022 mints before they reach the watchlist.
 *
 * FAIL-OPEN BY DESIGN: a missing RPC configuration, timeout, or provider error
 * returns `"unknown"` and lets tracking proceed. This guard prevents user
 * confusion; it is not a security boundary (a mint cannot sign transactions).
 */

import { callRpcWithRetry, readRpcConfig, type RpcConfig } from "./solana-rpc.server";

export const SPL_TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const SPL_TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

/** How long the add-wallet path will wait for the account lookup before allowing the add. */
const MINT_GUARD_TIMEOUT_MS = 3_000;

/** One attempt only: the guard fails open, so retrying just delays the add. */
const MINT_GUARD_MAX_ATTEMPTS = 0;

export type TrackableAddressKind = "wallet" | "token-mint" | "unknown";

export const TOKEN_MINT_TRACKING_ERROR =
  "This address is an SPL token mint, not a wallet. CADELYT tracks signing wallets — " +
  "audit the mint in the Token Auditor and track the wallets trading it instead.";

type RpcAccountValue = {
  owner?: unknown;
  executable?: unknown;
  data?: unknown;
};

type GetAccountInfoResult = { value?: RpcAccountValue | null } | null;

/** Returns the `parsed.type` discriminator when the RPC answered with jsonParsed data. */
function parsedAccountType(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const parsed = (data as { parsed?: unknown }).parsed;
  if (!parsed || typeof parsed !== "object") return null;
  const type = (parsed as { type?: unknown }).type;
  return typeof type === "string" ? type : null;
}

/**
 * Classifies an address for wallet tracking.
 *
 * - `"token-mint"`: the account is an SPL Token or Token-2022 mint.
 * - `"wallet"`: any other account, including never-funded addresses, system
 *   accounts, multisigs, and programs.
 * - `"unknown"`: the RPC could not be asked or did not answer (fail-open).
 */
export async function classifyTrackableAddress(
  rawAddress: string,
  options: {
    rpcConfig?: RpcConfig | null | undefined;
    fetchImpl?: typeof fetch | undefined;
    env?: Record<string, string | undefined> | undefined;
    timeoutMs?: number | undefined;
  } = {},
): Promise<TrackableAddressKind> {
  const address = rawAddress.trim();
  if (!address) return "unknown";

  let rpcConfig: RpcConfig | null;
  if (options.rpcConfig !== undefined) {
    rpcConfig = options.rpcConfig;
  } else {
    const env = options.env ?? (typeof process !== "undefined" ? process.env : {});
    // Unit tests must stay offline even if the shell exports RPC credentials.
    if (env["VITEST"]) return "unknown";
    try {
      rpcConfig = readRpcConfig(env);
    } catch {
      rpcConfig = null;
    }
  }
  if (!rpcConfig) return "unknown";

  const timeoutMs = options.timeoutMs ?? MINT_GUARD_TIMEOUT_MS;
  try {
    const result = (await callRpcWithRetry(
      rpcConfig,
      "getAccountInfo",
      [address, { encoding: "jsonParsed", commitment: "confirmed" }],
      options.fetchImpl ?? fetch,
      MINT_GUARD_MAX_ATTEMPTS,
      { signal: AbortSignal.timeout(timeoutMs) },
    )) as GetAccountInfoResult;

    const value = result?.value ?? null;
    // A never-funded address has no account yet; it cannot be a mint.
    if (!value) return "wallet";
    // Executable accounts are programs (the static validator covers the noisy ones).
    if (value.executable === true) return "wallet";

    const owner = typeof value.owner === "string" ? value.owner : "";
    if (owner !== SPL_TOKEN_PROGRAM_ID && owner !== SPL_TOKEN_2022_PROGRAM_ID) return "wallet";

    // jsonParsed distinguishes mints from token accounts and multisigs. If the
    // provider did not return parsed data we cannot prove it is a mint, so we
    // let the add through rather than block a legitimate wallet.
    return parsedAccountType(value.data) === "mint" ? "token-mint" : "wallet";
  } catch {
    return "unknown";
  }
}

/**
 * Guard used by every wallet-tracking entry point (dashboard form, quick track,
 * Telegram `/watch`). Only a provable mint is rejected.
 */
export async function assertTrackableWalletAddress(
  address: string,
  options: {
    rpcConfig?: RpcConfig | null | undefined;
    fetchImpl?: typeof fetch | undefined;
    env?: Record<string, string | undefined> | undefined;
    timeoutMs?: number | undefined;
  } = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  const kind = await classifyTrackableAddress(address, options);
  if (kind === "token-mint") {
    return { ok: false, error: TOKEN_MINT_TRACKING_ERROR };
  }
  return { ok: true };
}
