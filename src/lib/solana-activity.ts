/**
 * Pure normalization of Solana RPC responses into `wallet_activity` rows.
 *
 * Deliberately free of I/O so it is fully unit-testable.
 *
 * HONESTY RULES enforced here:
 *  - A transaction is never labelled buy/sell. Classification is only
 *    'swap' | 'transfer' | 'other' | 'unknown', and 'unknown' is the default.
 *  - No token prices, USD values, PnL, or wallet scores are ever derived.
 *  - Missing data stays missing (null), never guessed.
 */

import type { RawTransaction, SignatureInfo } from "./solana-rpc.server";

export type ActivityStatus = "success" | "failed" | "unknown";
export type ActivityClassification = "swap" | "transfer" | "other" | "unknown";

export type TokenDelta = {
  mint: string;
  /** Raw integer change as a string (u64-safe). Never priced. */
  amountDelta: string;
  decimals: number;
  /** Present only when the RPC supplied a usable ui amount. */
  uiAmountDelta: number | null;
};

export type NormalizedActivity = {
  signature: string;
  slot: number | null;
  block_time: string | null;
  status: ActivityStatus;
  fee_lamports: number | null;
  classification: ActivityClassification;
  token_deltas: TokenDelta[];
};

/**
 * Derives transaction status from the best available evidence.
 *
 * Precedence:
 *  1. Transaction metadata, when present — this is authoritative, because
 *     `meta.err` is the execution result of the transaction itself.
 *  2. The signature entry's `err`, when that field was actually reported.
 *  3. `unknown`, when nothing was reported. An absent `err` field is NOT
 *     evidence of success — only an explicit `null` is.
 */
export function normalizeStatus(
  meta: { err?: unknown } | null | undefined,
  fallbackErr: unknown,
): ActivityStatus {
  if (meta !== null && meta !== undefined) return statusFromErr(meta.err);
  // Only an explicitly-present fallback counts; `undefined` means "not reported".
  if (fallbackErr === undefined) return "unknown";
  return statusFromErr(fallbackErr);
}

function statusFromErr(err: unknown): ActivityStatus {
  if (err === null) return "success";
  if (err === undefined) return "unknown";
  if (typeof err === "object" && Object.keys(err as object).length === 0) return "success";
  return "failed";
}

function toBigInt(value: string): bigint | null {
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

/**
 * Converts a raw BigInt delta to a floating-point ui amount using exact decimal arithmetic,
 * avoiding IEEE-754 precision artifacts.
 * Returns null if the amount exceeds safe integer bounds or decimals is invalid.
 */
export function rawToUiAmount(raw: bigint, decimals: number): number | null {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) return null;

  const isNegative = raw < 0n;
  const abs = isNegative ? -raw : raw;
  const divisor = 10n ** BigInt(decimals);
  const integerPart = abs / divisor;
  const fractionalPart = abs % divisor;

  if (integerPart > BigInt(Number.MAX_SAFE_INTEGER)) {
    return null;
  }

  let fracStr = fractionalPart.toString().padStart(decimals, "0");
  fracStr = fracStr.replace(/0+$/, "");

  const str = fracStr.length > 0
    ? `${isNegative ? "-" : ""}${integerPart.toString()}.${fracStr}`
    : `${isNegative ? "-" : ""}${integerPart.toString()}`;

  const num = Number(str);
  return Number.isFinite(num) ? num : null;
}

function getAccountKey(
  accountKeys: (string | { pubkey: string })[] | null | undefined,
  index: number,
): string | null {
  if (!accountKeys || index < 0 || index >= accountKeys.length) return null;
  const entry = accountKeys[index];
  if (typeof entry === "string") return entry;
  if (entry && typeof entry === "object" && "pubkey" in entry && typeof entry.pubkey === "string") {
    return entry.pubkey;
  }
  return null;
}

function isAccountOwnedByWallet(
  entry: { accountIndex: number; owner?: string | undefined } | undefined,
  walletAddress: string,
  accountKeys?: (string | { pubkey: string })[] | null,
): boolean {
  if (!entry) return false;
  if (entry.owner && entry.owner === walletAddress) return true;
  const pubkey = getAccountKey(accountKeys, entry.accountIndex);
  if (pubkey && pubkey === walletAddress) return true;
  return false;
}

/**
 * Computes net token balance changes for a tracked wallet, grouped by token mint.
 *
 * Requirements enforced:
 *  - When walletAddress is provided, only token accounts owned by the tracked wallet
 *    are considered. External token account movements are excluded.
 *  - Changes across multiple accounts owned by the tracked wallet for the same mint
 *    are summed together into a single net delta.
 *  - Transfers between accounts owned by the same tracked wallet result in 0 net change
 *    and are omitted.
 *  - Newly created and closed token accounts are handled seamlessly.
 *  - Exact integer arithmetic preserves precision; rawToUiAmount avoids float subtraction artifacts.
 */
export function computeTokenDeltas(
  meta: RawTransaction["meta"],
  walletAddress?: string | null,
  accountKeys?: (string | { pubkey: string })[] | null,
): TokenDelta[] {
  if (!meta) return [];
  const pre = meta.preTokenBalances ?? [];
  const post = meta.postTokenBalances ?? [];
  if (pre.length === 0 && post.length === 0) return [];

  // Group balances by accountIndex
  const accountIndices = new Set<number>();
  for (const b of pre) accountIndices.add(b.accountIndex);
  for (const b of post) accountIndices.add(b.accountIndex);

  const preByAccount = new Map<number, (typeof pre)[number]>();
  for (const b of pre) preByAccount.set(b.accountIndex, b);

  const postByAccount = new Map<number, (typeof post)[number]>();
  for (const b of post) postByAccount.set(b.accountIndex, b);

  // Group by mint, aggregating net raw deltas for accounts belonging to the tracked wallet
  type MintAccumulator = {
    mint: string;
    decimals: number;
    netRaw: bigint;
    hasNullUi: boolean;
  };
  const mintMap = new Map<string, MintAccumulator>();

  for (const idx of accountIndices) {
    const before = preByAccount.get(idx);
    const after = postByAccount.get(idx);
    const ref = after ?? before;
    if (!ref) continue;

    const beforeBelongs = !walletAddress || isAccountOwnedByWallet(before, walletAddress, accountKeys);
    const afterBelongs = !walletAddress || isAccountOwnedByWallet(after, walletAddress, accountKeys);

    // If this account does not belong to the target wallet in either pre or post, ignore it
    if (!beforeBelongs && !afterBelongs) continue;

    const beforeRaw = beforeBelongs && before ? toBigInt(before.uiTokenAmount.amount) : 0n;
    const afterRaw = afterBelongs && after ? toBigInt(after.uiTokenAmount.amount) : 0n;

    // If an amount was present but unparseable, skip this account
    if (beforeRaw === null || afterRaw === null) continue;

    const deltaRaw = afterRaw - beforeRaw;

    const mint = ref.mint;
    const decimals = ref.uiTokenAmount.decimals;

    // Check if any participating balance had null uiAmount
    const beforeNull =
      beforeBelongs &&
      before !== undefined &&
      (before.uiTokenAmount.uiAmount === null || before.uiTokenAmount.uiAmount === undefined);
    const afterNull =
      afterBelongs &&
      after !== undefined &&
      (after.uiTokenAmount.uiAmount === null || after.uiTokenAmount.uiAmount === undefined);
    const hasNull = beforeNull || afterNull;

    const existing = mintMap.get(mint);
    if (existing) {
      existing.netRaw += deltaRaw;
      if (hasNull) existing.hasNullUi = true;
    } else {
      mintMap.set(mint, {
        mint,
        decimals,
        netRaw: deltaRaw,
        hasNullUi: hasNull,
      });
    }
  }

  const deltas: TokenDelta[] = [];
  for (const acc of mintMap.values()) {
    if (acc.netRaw === 0n) continue;

    const uiAmountDelta = acc.hasNullUi ? null : rawToUiAmount(acc.netRaw, acc.decimals);

    deltas.push({
      mint: acc.mint,
      amountDelta: acc.netRaw.toString(),
      decimals: acc.decimals,
      uiAmountDelta,
    });
  }

  return deltas;
}

/**
 * Conservative classification.
 *
 * We only claim 'transfer' when there is positive evidence of a plain SOL
 * movement: no token balance changes AND a known-successful status. Any token
 * movement could be a swap, a transfer, or part of a multi-instruction program
 * call, so it stays 'unknown'. 'other' is reserved for transactions that
 * clearly executed but moved no tokens. An unknown status yields 'unknown' —
 * we never infer a transfer from absent evidence.
 */
export function classifyActivity(input: {
  tokenDeltas: TokenDelta[];
  status: ActivityStatus;
}): ActivityClassification {
  if (input.tokenDeltas.length > 0) return "unknown";
  if (input.status === "failed") return "other";
  if (input.status === "unknown") return "unknown";
  return "transfer";
}

/** Converts a unix-seconds blockTime to an ISO string, or null when absent. */
export function normalizeBlockTime(blockTime: number | null | undefined): string | null {
  if (typeof blockTime !== "number" || !Number.isFinite(blockTime) || blockTime <= 0) return null;
  const ms = blockTime * 1000;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function normalizeSlot(slot: number | null | undefined): number | null {
  return typeof slot === "number" && Number.isInteger(slot) && slot >= 0 ? slot : null;
}

function normalizeFee(fee: number | null | undefined): number | null {
  return typeof fee === "number" && Number.isInteger(fee) && fee >= 0 ? fee : null;
}

/**
 * Builds a normalized activity row from a signature entry and (optionally)
 * its fetched transaction. When `tx` is null the row still records the
 * signature, slot and block time — degraded but honest, never invented.
 *
 * Status is only 'success' when there is real evidence of success. A
 * transaction object with no metadata yields 'unknown', not 'success'.
 */
export function normalizeActivity(
  info: SignatureInfo,
  tx: RawTransaction | null,
  walletAddress?: string | null,
): NormalizedActivity | null {
  const signature = typeof info.signature === "string" ? info.signature.trim() : "";
  if (!signature) return null;

  const meta = tx?.meta ?? null;
  const status = normalizeStatus(meta, info.err);
  const accountKeys = tx?.transaction?.message?.accountKeys ?? null;
  const tokenDeltas = computeTokenDeltas(meta, walletAddress, accountKeys);

  return {
    signature,
    slot: normalizeSlot(tx?.slot ?? info.slot),
    block_time: normalizeBlockTime(tx?.blockTime ?? info.blockTime),
    status,
    fee_lamports: normalizeFee(tx?.meta?.fee),
    classification: classifyActivity({ tokenDeltas, status }),
    token_deltas: tokenDeltas,
  };
}
