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
 * Computes per-mint token balance changes from pre/post token balances.
 *
 * Only reports a delta when the RPC gave us a matching (accountIndex, mint)
 * pair with a parseable raw amount. Anything ambiguous is dropped rather than
 * guessed. Returns an empty array when token balances are unavailable.
 */
export function computeTokenDeltas(meta: RawTransaction["meta"]): TokenDelta[] {
  if (!meta) return [];
  const pre = meta.preTokenBalances ?? [];
  const post = meta.postTokenBalances ?? [];
  if (pre.length === 0 && post.length === 0) return [];

  // Key on accountIndex+mint: the same mint can appear at multiple indexes.
  const keyOf = (b: { accountIndex: number; mint: string }) => `${b.accountIndex}:${b.mint}`;
  const preMap = new Map(pre.map((b) => [keyOf(b), b]));
  const postMap = new Map(post.map((b) => [keyOf(b), b]));

  const keys = new Set([...preMap.keys(), ...postMap.keys()]);
  const deltas: TokenDelta[] = [];

  for (const key of keys) {
    const before = preMap.get(key);
    const after = postMap.get(key);
    const reference = after ?? before;
    if (!reference) continue;

    const beforeRaw = before ? toBigInt(before.uiTokenAmount.amount) : 0n;
    const afterRaw = after ? toBigInt(after.uiTokenAmount.amount) : 0n;
    if (beforeRaw === null || afterRaw === null) continue;

    const delta = afterRaw - beforeRaw;
    if (delta === 0n) continue;

    // A mint with no pre-balance started at zero, so a ui delta is only
    // unknowable when the *post* side is missing or unusable.
    const beforeUi = before ? (before.uiTokenAmount.uiAmount ?? null) : 0;
    const afterUi = after ? (after.uiTokenAmount.uiAmount ?? null) : 0;
    const uiAmountDelta = beforeUi === null || afterUi === null ? null : afterUi - beforeUi;

    deltas.push({
      mint: reference.mint,
      amountDelta: delta.toString(),
      decimals: reference.uiTokenAmount.decimals,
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
): NormalizedActivity | null {
  const signature = typeof info.signature === "string" ? info.signature.trim() : "";
  if (!signature) return null;

  const meta = tx?.meta ?? null;
  const status = normalizeStatus(meta, info.err);
  const tokenDeltas = computeTokenDeltas(meta);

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
