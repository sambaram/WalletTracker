/**
 * CADELYT — Token Radar: who actually holds a token?
 *
 * Given an SPL mint, resolves the largest on-chain token accounts and the WALLET
 * that owns each of them, so a trader can paste a contract address and see the
 * wallets behind it immediately.
 *
 * HONESTY / SCOPE (important):
 *  - Solana exposes only the top 20 token accounts via `getTokenLargestAccounts`.
 *    This is a leaderboard, never the full holder set.
 *  - A token account's owner may be a DEX pool authority (or another PDA), not a
 *    person. Known pool authorities are labelled `pool`; when the owner cannot be
 *    resolved the row is returned with `owner: null` and the snapshot is marked
 *    `partial` instead of inventing an address.
 *  - No prices, USD values or PnL are computed here. Only amounts and the share
 *    of the mint's own supply.
 *
 * Server-only: uses the Solana RPC read plane (one batched owner lookup).
 */

import { isValidSolanaAddress } from "./solana";
import { callRpc, readRpcConfig, type RpcConfig } from "./solana-rpc.server";
import { resolveSolanaEntity } from "./wallet-intelligence-algo";

export const MAX_TOKEN_HOLDERS = 20;
export const DEFAULT_HOLDER_LIMIT = 10;
export const TOKEN_HOLDERS_CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 200;

/** Quote assets are money, never the token being researched. */
const QUOTE_MINTS = new Set([
  "So11111111111111111111111111111111111111112", // WSOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
]);

/**
 * Well-known pool authorities seen as the largest "holder" of a mint. Extend as
 * new venues are verified; an unlisted authority simply renders as a wallet.
 */
const KNOWN_POOL_OWNERS = new Map<string, string>([
  ["5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1", "Raydium Authority V4"],
]);

export type TokenHolderKind = "pool" | "entity" | "wallet";

export type TokenHolder = {
  tokenAccount: string;
  /** Owner wallet/PDA; null when the batch owner lookup failed. */
  owner: string | null;
  amountRaw: string;
  uiAmount: number;
  /** Share of the mint's total supply, 0-100, or null when supply is unknown. */
  pctOfSupply: number | null;
  label: string | null;
  kind: TokenHolderKind;
};

export type TokenHoldersSnapshot = {
  mint: string;
  decimals: number | null;
  supplyUi: number | null;
  holders: TokenHolder[];
  /** At least one owner could not be resolved (data is incomplete). */
  partial: boolean;
  fetchedAt: string;
};

export type TokenHoldersErrorCode =
  "invalid_mint" | "quote_asset" | "rpc_unavailable" | "rpc_failed" | "no_holders";

export type TokenHoldersResult =
  | { ok: true; snapshot: TokenHoldersSnapshot }
  | { ok: false; error: TokenHoldersErrorCode; message: string };

type CacheEntry = { value: TokenHoldersResult; expiresAt: number };
const cache = new Map<string, CacheEntry>();

/** Test seam: clears the process-local holder cache. */
export function resetTokenHoldersCache(): void {
  cache.clear();
}

function readCached(mint: string, nowMs: number): TokenHoldersResult | null {
  const entry = cache.get(mint);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs) {
    cache.delete(mint);
    return null;
  }
  return entry.value;
}

function writeCached(mint: string, value: TokenHoldersResult, nowMs: number, ttlMs: number): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(mint, { value, expiresAt: nowMs + ttlMs });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function toUiAmount(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export type FetchTokenHoldersOptions = {
  /** How many holders to return (1-20). Defaults to 10. */
  limit?: number;
  cacheTtlMs?: number;
  nowMs?: number;
  skipCache?: boolean;
  rpcConfig?: RpcConfig | null;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
};

/**
 * Resolves the top holder wallets of one mint.
 *
 * Cost: three RPC reads (`getTokenSupply`, `getTokenLargestAccounts`, and ONE
 * batched `getMultipleAccounts` for the owners), cached for 60s per mint, so a
 * user who keeps typing does not multiply spend.
 */
export async function fetchTokenTopHolders(
  mint: string,
  options: FetchTokenHoldersOptions = {},
): Promise<TokenHoldersResult> {
  const clean = typeof mint === "string" ? mint.trim() : "";
  const nowMs = options.nowMs ?? Date.now();

  if (!isValidSolanaAddress(clean)) {
    return {
      ok: false,
      error: "invalid_mint",
      message: "Not a valid Solana token mint address.",
    };
  }
  if (QUOTE_MINTS.has(clean)) {
    return {
      ok: false,
      error: "quote_asset",
      message: "That is a quote asset (SOL / USDC / USDT), not a token mint.",
    };
  }

  if (!options.skipCache) {
    const cached = readCached(clean, nowMs);
    if (cached) return cached;
  }

  const env = options.env ?? (typeof process !== "undefined" ? process.env : {});
  const fetchImpl = options.fetchImpl ?? fetch;

  let config: RpcConfig | null = null;
  if (options.rpcConfig !== undefined) {
    config = options.rpcConfig;
  } else {
    try {
      config = readRpcConfig(env);
    } catch {
      config = null;
    }
  }

  if (!config) {
    const failure: TokenHoldersResult = {
      ok: false,
      error: "rpc_unavailable",
      message: "Solana RPC is not configured on the server.",
    };
    writeCached(clean, failure, nowMs, 15_000);
    return failure;
  }

  try {
    const [supplyRaw, largestRaw] = await Promise.all([
      callRpc(config, "getTokenSupply", [clean, { commitment: "confirmed" }], fetchImpl),
      callRpc(config, "getTokenLargestAccounts", [clean, { commitment: "confirmed" }], fetchImpl),
    ]);

    const supplyValue = asRecord(asRecord(supplyRaw)?.["value"]);
    const decimals =
      typeof supplyValue?.["decimals"] === "number" ? (supplyValue["decimals"] as number) : null;
    const supplyUi =
      toUiAmount(supplyValue?.["uiAmount"]) ?? toUiAmount(supplyValue?.["uiAmountString"]);

    const largestValue = asRecord(largestRaw)?.["value"];
    const largest = Array.isArray(largestValue) ? largestValue : [];

    const accounts = largest
      .map((entry) => {
        const row = asRecord(entry);
        const address = typeof row?.["address"] === "string" ? row["address"] : "";
        const uiAmount = toUiAmount(row?.["uiAmount"]);
        const rawAmount = row?.["amount"];
        const amountRaw =
          typeof rawAmount === "string"
            ? rawAmount
            : typeof rawAmount === "number"
              ? String(rawAmount)
              : "";
        if (!address || uiAmount === null || uiAmount <= 0) return null;
        return { address, uiAmount, amountRaw };
      })
      .filter(
        (row): row is { address: string; uiAmount: number; amountRaw: string } => row !== null,
      )
      .slice(0, MAX_TOKEN_HOLDERS);

    if (accounts.length === 0) {
      const failure: TokenHoldersResult = {
        ok: false,
        error: "no_holders",
        message: "This mint has no token account holding a balance yet.",
      };
      writeCached(clean, failure, nowMs, 15_000);
      return failure;
    }

    return await resolveHolderOwners(config, clean, accounts, supplyUi, decimals, {
      options,
      nowMs,
      fetchImpl,
    });
  } catch {
    const failure: TokenHoldersResult = {
      ok: false,
      error: "rpc_failed",
      message: "The Solana RPC could not resolve this token. Try again in a moment.",
    };
    writeCached(clean, failure, nowMs, 10_000);
    return failure;
  }
}

type HolderAccount = { address: string; uiAmount: number; amountRaw: string };

/**
 * Resolves owners for the largest token accounts in ONE batched call, then
 * classifies each owner (pool / known entity / wallet) and computes its share of
 * supply. Owner lookup failure degrades to `partial` instead of guessing.
 */
async function resolveHolderOwners(
  config: RpcConfig,
  mint: string,
  accounts: HolderAccount[],
  supplyUi: number | null,
  decimals: number | null,
  ctx: { options: FetchTokenHoldersOptions; nowMs: number; fetchImpl: typeof fetch },
): Promise<TokenHoldersResult> {
  const ownerByAccount = new Map<string, string>();
  let partial = false;

  try {
    const ownersRaw = await callRpc(
      config,
      "getMultipleAccounts",
      [accounts.map((row) => row.address), { encoding: "jsonParsed", commitment: "confirmed" }],
      ctx.fetchImpl,
    );
    const values = asRecord(ownersRaw)?.["value"];
    if (Array.isArray(values)) {
      values.forEach((entry, index) => {
        const account = accounts[index];
        if (!account) return;
        const info = asRecord(asRecord(asRecord(asRecord(entry)?.["data"])?.["parsed"])?.["info"]);
        const owner = typeof info?.["owner"] === "string" ? info["owner"] : "";
        if (owner) ownerByAccount.set(account.address, owner);
      });
    }
    if (ownerByAccount.size !== accounts.length) partial = true;
  } catch {
    partial = true;
  }

  const holders: TokenHolder[] = accounts.map((row) => {
    const owner = ownerByAccount.get(row.address) ?? null;
    const poolLabel = owner ? (KNOWN_POOL_OWNERS.get(owner) ?? null) : null;
    const entity = owner && !poolLabel ? resolveSolanaEntity(owner) : null;
    const kind: TokenHolderKind = poolLabel
      ? "pool"
      : entity && entity.category !== "wallet"
        ? "entity"
        : "wallet";

    return {
      tokenAccount: row.address,
      owner,
      amountRaw: row.amountRaw,
      uiAmount: row.uiAmount,
      pctOfSupply:
        supplyUi !== null && supplyUi > 0
          ? Number(((row.uiAmount / supplyUi) * 100).toFixed(2))
          : null,
      label: poolLabel ?? entity?.label ?? null,
      kind,
    };
  });

  const limit = Math.max(
    1,
    Math.min(MAX_TOKEN_HOLDERS, Math.floor(ctx.options.limit ?? DEFAULT_HOLDER_LIMIT)),
  );

  const result: TokenHoldersResult = {
    ok: true,
    snapshot: {
      mint,
      decimals,
      supplyUi,
      holders: holders.slice(0, limit),
      partial,
      fetchedAt: new Date(ctx.nowMs).toISOString(),
    },
  };
  writeCached(mint, result, ctx.nowMs, ctx.options.cacheTtlMs ?? TOKEN_HOLDERS_CACHE_TTL_MS);
  return result;
}
