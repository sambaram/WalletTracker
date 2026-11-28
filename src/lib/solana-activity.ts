/**
 * Pure normalization of Solana RPC responses into `wallet_activity` rows
 * with comprehensive activity intelligence.
 *
 * Deliberately free of I/O so it is fully unit-testable.
 *
 * HONESTY RULES enforced here:
 *  - Classification strictly adheres to 'swap' | 'transfer' | 'other' | 'unknown'.
 *  - A successful transaction is never labelled buy/sell; token movements stay 'unknown'.
 *  - Failed DEX/AMM calls classify as 'swap'; failed transfers classify as 'transfer'.
 *  - No token prices, USD values, PnL, or wallet scores are ever derived.
 *  - Missing data stays missing (null), never guessed.
 *  - MEV tips on failed transactions report ATTEMPTED_REVERTED, never COMMITTED.
 *  - Unmapped program errors format as raw custom errors without inventing mappings.
 */

import type { RawTransaction, SignatureInfo } from "./solana-rpc.server";
import {
  formatSignedLamportsToSol,
  formatTokenRawDelta,
  parseIntegerBigInt,
  rawBigIntToSafeNumber,
} from "./solana-format";
import { assessTransactionAmlRisk, type AmlTransactionRisk } from "./aml-sanctions";
import {
  extractOutboundSolTransfer,
  type BurnerTransferHint,
  type TransferScanTransaction,
} from "./burner-wallet";

export { formatSignedLamportsToSol, formatTokenRawDelta };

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

export type WalletInvolvementType =
  | "OBSERVED_ONLY"
  | "SIGNER_FEE_PAYER"
  | "SIGNER_NON_PAYER"
  | "WRITABLE_TARGET"
  | "THIRD_PARTY"
  /** Role could not be established because transaction metadata is unavailable. */
  | "UNKNOWN";

/**
 * Availability of the token-balance snapshots used for a row.
 *  - complete:    both RPC snapshots were present and every wallet account was attributable.
 *  - partial:     both snapshots were present, but at least one wallet account could not
 *                 be valued (missing ownership, malformed amount, contradictory metadata).
 *  - unavailable: at least one snapshot was missing (null/undefined); no delta can be proven.
 */
export type TokenMetadataStatus = "complete" | "partial" | "unavailable";

export type WalletInvolvement = {
  is_signer: boolean;
  is_fee_payer: boolean;
  is_writable: boolean;
  /** Raw signed native SOL balance delta in lamports (as integer string, excludes network fee for fee payer). Null when balance metadata is unavailable. */
  sol_delta_lamports?: string | null;
  has_sol_balance_change: boolean;
  has_token_balance_change: boolean;
  /** Null when the wallet is the fee payer but the network fee is unavailable. */
  wallet_fee_lamports: number | null;
  transaction_fee_lamports: number | null;
  involvement: WalletInvolvementType;
};

export type MevProvider = "jito" | "helius";
export type MevTipStatus = "COMMITTED" | "ATTEMPTED_REVERTED";

export type MevTip = {
  provider: MevProvider;
  recipient: string;
  amount_lamports: number;
  status: MevTipStatus;
};

export type FailureIntelligence = {
  raw_error: any;
  instruction_index: number | null;
  program_id: string | null;
  error_code: number | string | null;
  error_name: string | null;
  message: string;
};

export type ActivityIntelligence = {
  is_signer: boolean;
  is_fee_payer: boolean;
  is_writable: boolean;
  sol_delta_lamports?: string | null;
  /**
   * Evidence that the tracked wallet moved SOL to a brand-new address. The
   * destination's freshness is probed at alert time; absence is silent.
   */
  burner_transfer?: BurnerTransferHint | null;
  has_sol_balance_change: boolean;
  has_token_balance_change: boolean;
  /** Null when the wallet is the fee payer but the network fee is unavailable. */
  wallet_fee_lamports: number | null;
  transaction_fee_lamports: number | null;
  involvement: WalletInvolvementType;
  /** Token-balance snapshot availability. Absent on historical rows written before this field existed. */
  token_metadata_status?: TokenMetadataStatus;
  wallet: WalletInvolvement;
  mev_tip: MevTip | null;
  failure: FailureIntelligence | null;
  aml?: AmlTransactionRisk | null;
};

export type NormalizedActivity = {
  signature: string;
  slot: number | null;
  block_time: string | null;
  status: ActivityStatus;
  fee_lamports: number | null;
  classification: ActivityClassification;
  token_deltas: TokenDelta[];
  token_metadata_status: TokenMetadataStatus;
  intelligence: ActivityIntelligence;
};

// ---------------------------------------------------------------------------
// Registries: MEV Tip Accounts & DEX Program IDs
// ---------------------------------------------------------------------------

export const JITO_TIP_ACCOUNTS: ReadonlySet<string> = new Set([
  "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5",
  "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe",
  "Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY",
  "ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49",
  "DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh",
  "ADuUkR4vqLUMWXxW9gh6D6L8pWHLnjvnxKLQm3AoZ27z",
  "DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL",
  "3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT",
]);

export const HELIUS_TIP_ACCOUNTS: ReadonlySet<string> = new Set([
  "3KCKozbAaF75qEU33jtzozcJ29yJuaLJTy2jFdzUY8bT",
  "4ACfpUFoaSD9bfPdeu6DBt89gB6ENTeHBXCAi87NhDEE",
  "D2L6yPZ2FmmmTKPgzaMKdhu6EWZcTpLy1Vhx8uvZe7NZ",
  "9bnz4RShgq1hAnLnZbP8kbgBg1kEmcJBYQq3gQbmnSta",
  "5VY91ws6B2hMmBFRsXkoAAdsPHBJwRfBht4DXox3xkwn",
  "2nyhqdwKcJZR2vcqCyrYsaPVdAnFoJjiksCXJ7hfEYgD",
  "2q5pghRs6arqVjRvT5gfgWfWcHWmw1ZuCzphgd5KfWGJ",
]);

export const DEX_PROGRAM_IDS: ReadonlySet<string> = new Set([
  // Pump.fun & Pump Routers
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
  "BSfD6SHZigAfDWSQu55ngqdaHg9bRe2DDec9g7Poh9dL",
  "6Vo3245eszAb5wuqEMw8mGdbfRUdKbHhDHP5LcaGuTAB", // Pump.fun / BloXroute bot router
  // Raydium
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", // AMM v4
  "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C", // CPMM
  "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaWDAeGnUi5Yn", // CLMM
  "5quBtoiQq8rwRtFsSyWvWPG2KgpT7HGLocR14ceRxPnM", // Route
  "routeUGWgMrbtMSNmqStKuAcR2T513RuthdKD29BXgnq", // Router
  "srmqPvymJeFKQ4zGQed1GFppgkRHL9kaELCbyksJtPX", // OpenBook / Serum
  // Jupiter
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", // v6
  "JUP4Fb2cqiRUcaTHdrPC8h2gNsA2ETXiPDD33WcGuJB", // v4
  "JUP2jxvXaqu7NQY1GmNF4m1vodw12LVXYxbFL2uEJUr", // v2
  "JUP3c2Uh3WA4Ng34tw6kPd2G4C5BB21Pd7uar2YNTij", // v3
  "Dooar9JkhdZ7J3LHN3A7YCuoGRUggXhQaG4kijfLGU2j", // StepN / Dooar
  // Orca / Whirlpool
  "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc", // Whirlpool
  "9W959DqEETiGZocYWCQPaJ6sBmUzgfxXfqGeTEdp3aQP", // Orca Swap v2
  "DjVE6JNiYqPL2QXyCUUh8rNjHrbz9hXHNYt99MQ59qw1", // Orca Swap v1
  // Meteora / Moonshot
  "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", // Meteora DLMM
  "Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB", // Meteora Dynamic Pools
  "MoonCVVNZFSYkqNXP6bxHLPL6QQJiMagNT3uznWduMm", // Moonshot
]);

// ---------------------------------------------------------------------------
// Verified Error Tables (No Hallucinated Mappings)
// ---------------------------------------------------------------------------

export const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const PUMPFUN_PROGRAM_ID = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";

export const SYSTEM_PROGRAM_ERRORS: Record<number, { name: string; message: string }> = {
  0: { name: "AccountAlreadyInUse", message: "Account already in use" },
  1: { name: "ResultWithNegativeLamports", message: "Resulting balance would be negative" },
  2: { name: "InvalidProgramId", message: "Invalid program ID" },
  3: { name: "InvalidAccountData", message: "Invalid account data for instruction" },
  4: { name: "InvalidAccountOwner", message: "Invalid account owner" },
  5: { name: "AccountNotFound", message: "Account not found" },
  6: { name: "AddressWithSeedMismatch", message: "Address with seed mismatch" },
  7: { name: "NonceUnexpectedBlockhash", message: "Nonce unexpected blockhash" },
  8: { name: "NonceBlockhashNotExpired", message: "Nonce blockhash not expired" },
  9: { name: "NonceBadLamportBalance", message: "Nonce bad lamport balance" },
  10: { name: "NonceNotAdvanced", message: "Nonce not advanced" },
};

export const SPL_TOKEN_ERRORS: Record<number, { name: string; message: string }> = {
  0: { name: "NotRentExempt", message: "Lamport balance below rent-exempt threshold" },
  1: { name: "InsufficientFunds", message: "Insufficient funds" },
  2: { name: "InvalidMint", message: "Invalid Mint" },
  3: { name: "MintMismatch", message: "Account not associated with this Mint" },
  4: { name: "OwnerMismatch", message: "Owner does not match" },
  5: { name: "FixedSupply", message: "Fixed supply" },
  6: { name: "AlreadyInUse", message: "Already in use" },
  7: { name: "InvalidNumberOfProvidedSigners", message: "Invalid number of provided signers" },
  8: { name: "InvalidNumberOfRequiredSigners", message: "Invalid number of required signers" },
  9: { name: "UninitializedState", message: "State is uninitialized" },
  10: { name: "NativeNotSupported", message: "Instruction does not support native tokens" },
  11: {
    name: "NonNativeHasBalance",
    message: "Non-native account can only be closed if its balance is zero",
  },
  12: { name: "InvalidInstruction", message: "Invalid instruction" },
  13: { name: "InvalidState", message: "State is invalid for requested operation" },
  14: { name: "Overflow", message: "Operation overflowed" },
  15: {
    name: "AuthorityTypeNotSupported",
    message: "Account does not support specified authority type",
  },
  16: { name: "MintCannotFreeze", message: "This token mint cannot freeze accounts" },
  17: { name: "AccountFrozen", message: "Account is frozen" },
  18: { name: "MintDecimalsMismatch", message: "Decimals different from the Mint" },
  19: { name: "NonNativeNotSupported", message: "Instruction does not support non-native tokens" },
};

export const PUMPFUN_ERRORS: Record<number, { name: string; message: string }> = {
  6000: { name: "SlippageExceeded", message: "Too much slippage / Slippage exceeded" },
  6001: { name: "InsufficientFunds", message: "Insufficient funds" },
  6002: { name: "TooMuchSolRequired", message: "Too much SOL required" },
  6003: { name: "TooLittleSolReceived", message: "Too little SOL received" },
  6004: { name: "MintDoesNotMatchBondingCurve", message: "Mint does not match bonding curve" },
  6005: { name: "BondingCurveComplete", message: "Bonding curve already completed" },
  6006: { name: "BondingCurveNotComplete", message: "Bonding curve not completed" },
  6007: { name: "NotInitialized", message: "Not initialized" },
  6008: { name: "AlreadyInitialized", message: "Already initialized" },
};

// ---------------------------------------------------------------------------
// Status Normalization
// ---------------------------------------------------------------------------

/**
 * Derives transaction status from the best available evidence.
 *
 * Precedence:
 *  1. Transaction metadata, when present — `meta.err` is the execution result
 *     of the transaction itself.
 *  2. The signature entry's `err`, but only when the transaction body is
 *     missing AND that field reported a well-formed error.
 *  3. `unknown`, otherwise. A missing transaction body is never evidence of
 *     success, and a malformed error representation is never evidence of
 *     failure.
 */
export function normalizeStatus(
  meta: { err?: unknown } | null | undefined,
  fallbackErr: unknown,
): ActivityStatus {
  // The fetched transaction body is authoritative when it exists.
  if (meta !== null && meta !== undefined) {
    if (meta.err === null) return "success";
    if (meta.err === undefined) return "unknown";
    return statusFromErr(meta.err);
  }

  // Missing body/metadata: never turn absent evidence into success. A null
  // fallback is not proof of success when we never saw the transaction itself.
  if (fallbackErr === undefined || fallbackErr === null) return "unknown";
  return statusFromErr(fallbackErr);
}

/**
 * A Solana TransactionError is a non-empty object keyed by the error variant,
 * e.g. `{ InstructionError: [...] }`, `{ AccountInUse: {} }`, or
 * `{ DuplicateInstruction: 0 }`. Arrays, scalars, and empty objects are not
 * valid error representations, so they stay `unknown` instead of guessing.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function statusFromErr(err: unknown): ActivityStatus {
  if (err === null) return "success";
  if (err === undefined) return "unknown";
  if (!isPlainObject(err)) return "unknown";
  if (Object.keys(err).length === 0) return "unknown";
  return "failed";
}

/**
 * Token account raw amounts are unsigned u64 integers. Malformed, negative, or
 * unsafe values are rejected instead of being folded into a balance delta.
 */
function toTokenRawAmount(value: string): bigint | null {
  const parsed = parseIntegerBigInt(value);
  if (parsed === null || parsed < 0n) return null;
  return parsed;
}

/**
 * Converts a raw BigInt delta to a floating-point ui amount using exact decimal arithmetic,
 * avoiding IEEE-754 precision artifacts.
 * Returns null if the quantity cannot be represented without floating-point precision loss or decimals are invalid.
 */
export function rawToUiAmount(raw: bigint, decimals: number): number | null {
  return rawBigIntToSafeNumber(raw, decimals);
}

export function getAccountKey(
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

type TokenBalanceEntry = NonNullable<
  NonNullable<RawTransaction["meta"]>["preTokenBalances"]
>[number];

type TokenOwnership = "owned" | "not_owned" | "unknown";

/**
 * Resolves whether a token-account snapshot entry belongs to the tracked wallet.
 *
 * Missing owner metadata is NOT proof of a zero balance: it yields "unknown"
 * unless the transaction account key itself resolves to the wallet (a positive
 * signal only — a token account's accountIndex normally points at the token
 * account, not its owner).
 */
function resolveTokenOwnership(
  entry: TokenBalanceEntry | undefined,
  walletAddress: string,
  accountKeys?: (string | { pubkey: string })[] | null,
): TokenOwnership {
  if (!entry) return "not_owned";
  if (typeof entry.owner === "string" && entry.owner.length > 0) {
    return entry.owner === walletAddress ? "owned" : "not_owned";
  }
  const pubkey = getAccountKey(accountKeys, entry.accountIndex);
  if (pubkey === walletAddress) return "owned";
  return "unknown";
}

function hasDuplicateAccountIndex(entries: readonly TokenBalanceEntry[]): boolean {
  const seen = new Set<number>();
  for (const entry of entries) {
    if (seen.has(entry.accountIndex)) return true;
    seen.add(entry.accountIndex);
  }
  return false;
}

/**
 * Computes net token balance changes AND reports snapshot availability.
 *
 * An entire snapshot that is null/undefined is UNAVAILABLE and is never
 * treated as an empty array. Only a present (possibly empty) pair of
 * snapshots permits the per-account "absent entry means zero" inference that
 * supports token-account creation and closure.
 */
export function computeTokenDeltasDetailed(
  meta: RawTransaction["meta"],
  walletAddress?: string | null,
  accountKeys?: (string | { pubkey: string })[] | null,
): { deltas: TokenDelta[]; status: TokenMetadataStatus } {
  if (!meta) return { deltas: [], status: "unavailable" };

  const preKnown = Array.isArray(meta.preTokenBalances);
  const postKnown = Array.isArray(meta.postTokenBalances);
  if (!preKnown || !postKnown) return { deltas: [], status: "unavailable" };

  const pre = (meta.preTokenBalances ?? []) as TokenBalanceEntry[];
  const post = (meta.postTokenBalances ?? []) as TokenBalanceEntry[];
  if (pre.length === 0 && post.length === 0) {
    return { deltas: [], status: "complete" };
  }

  let partial = hasDuplicateAccountIndex(pre) || hasDuplicateAccountIndex(post);

  // Group balances by accountIndex
  const accountIndices = new Set<number>();
  for (const b of pre) accountIndices.add(b.accountIndex);
  for (const b of post) accountIndices.add(b.accountIndex);

  const preByAccount = new Map<number, TokenBalanceEntry>();
  for (const b of pre) preByAccount.set(b.accountIndex, b);

  const postByAccount = new Map<number, TokenBalanceEntry>();
  for (const b of post) postByAccount.set(b.accountIndex, b);

  type MintAccumulator = {
    mint: string;
    decimals: number;
    netRaw: bigint;
  };
  const mintMap = new Map<string, MintAccumulator>();

  for (const idx of accountIndices) {
    const before = preByAccount.get(idx);
    const after = postByAccount.get(idx);
    const ref = after ?? before;
    if (!ref) continue;

    // No wallet filter: preserve the historical "whole transaction" mode.
    const beforeOwnership: TokenOwnership = walletAddress
      ? resolveTokenOwnership(before, walletAddress, accountKeys)
      : "owned";
    const afterOwnership: TokenOwnership = walletAddress
      ? resolveTokenOwnership(after, walletAddress, accountKeys)
      : "owned";

    if (beforeOwnership === "unknown" || afterOwnership === "unknown") {
      // An explicit different owner on the other side proves the account is not
      // the wallet's (ownership is immutable). Otherwise the account may belong
      // to the wallet and its value must stay unavailable.
      const otherExplicitlyNotOwned =
        (beforeOwnership === "unknown" && after !== undefined && afterOwnership === "not_owned") ||
        (afterOwnership === "unknown" && before !== undefined && beforeOwnership === "not_owned");
      if (!otherExplicitlyNotOwned) partial = true;
      continue;
    }

    const beforeBelongs = beforeOwnership === "owned";
    const afterBelongs = afterOwnership === "owned";

    if (!beforeBelongs && !afterBelongs) continue;

    // A token account's mint, decimals, and owner are immutable on-chain. If
    // the two snapshots disagree the response is internally inconsistent, so
    // subtracting them would attribute value across mints/owners. Refuse.
    if (before && after) {
      if (
        before.mint !== after.mint ||
        before.uiTokenAmount.decimals !== after.uiTokenAmount.decimals ||
        (before.owner !== undefined && after.owner !== undefined && before.owner !== after.owner)
      ) {
        partial = true;
        continue;
      }
    }

    const beforeRaw = beforeBelongs && before ? toTokenRawAmount(before.uiTokenAmount.amount) : 0n;
    const afterRaw = afterBelongs && after ? toTokenRawAmount(after.uiTokenAmount.amount) : 0n;

    if (beforeRaw === null || afterRaw === null) {
      partial = true;
      continue;
    }

    const deltaRaw = afterRaw - beforeRaw;
    const mint = ref.mint;
    const decimals = ref.uiTokenAmount.decimals;

    const existing = mintMap.get(mint);
    if (existing) {
      // A mint's decimals are immutable on-chain. If two token accounts report
      // contradictory decimals for the same mint, the response is internally
      // inconsistent; summing their raw units would mix scales, so refuse the
      // conflicting account and downgrade the snapshot to "partial".
      if (existing.decimals !== decimals) {
        partial = true;
        continue;
      }
      existing.netRaw += deltaRaw;
    } else {
      mintMap.set(mint, {
        mint,
        decimals,
        netRaw: deltaRaw,
      });
    }
  }

  const deltas: TokenDelta[] = [];
  for (const acc of mintMap.values()) {
    if (acc.netRaw === 0n) continue;

    // Never treat null RPC uiAmount as missing token data when raw amount and decimals exist.
    const uiAmountDelta = rawToUiAmount(acc.netRaw, acc.decimals);

    deltas.push({
      mint: acc.mint,
      amountDelta: acc.netRaw.toString(),
      decimals: acc.decimals,
      uiAmountDelta,
    });
  }

  return { deltas, status: partial ? "partial" : "complete" };
}

/**
 * Backwards-compatible wrapper returning deltas only. Callers that need the
 * availability distinction must use `computeTokenDeltasDetailed`.
 */
export function computeTokenDeltas(
  meta: RawTransaction["meta"],
  walletAddress?: string | null,
  accountKeys?: (string | { pubkey: string })[] | null,
): TokenDelta[] {
  return computeTokenDeltasDetailed(meta, walletAddress, accountKeys).deltas;
}

// ---------------------------------------------------------------------------
// Failure Intelligence & Error Decoding
// ---------------------------------------------------------------------------

function findInstructionProgramId(
  tx: RawTransaction | null,
  instructionIndex: number,
): string | null {
  if (!tx?.transaction?.message?.instructions) return null;
  const instructions = tx.transaction.message.instructions;
  if (instructionIndex < 0 || instructionIndex >= instructions.length) return null;

  const ix = instructions[instructionIndex];
  if (!ix || typeof ix !== "object") return null;

  // JSON-parsed instruction
  if ("programId" in ix && typeof (ix as { programId: unknown }).programId === "string") {
    return (ix as { programId: string }).programId;
  }
  if ("program" in ix && typeof (ix as { program: unknown }).program === "string") {
    const p = (ix as { program: string }).program;
    if (p === "system") return SYSTEM_PROGRAM_ID;
    if (p === "spl-token") return TOKEN_PROGRAM_ID;
    return p;
  }

  // Compiled instruction
  if (
    "programIdIndex" in ix &&
    typeof (ix as { programIdIndex: unknown }).programIdIndex === "number"
  ) {
    const idx = (ix as { programIdIndex: number }).programIdIndex;
    return getAccountKey(tx.transaction.message.accountKeys, idx);
  }

  return null;
}

/**
 * Parses and decodes execution errors from transaction metadata without inventing mappings.
 */
export function decodeFailureIntelligence(
  metaErr: unknown,
  tx: RawTransaction | null,
): FailureIntelligence | null {
  if (metaErr === null || metaErr === undefined) return null;
  if (typeof metaErr === "object" && Object.keys(metaErr as object).length === 0) return null;

  // Check for InstructionError: [index, detail]
  if (
    typeof metaErr === "object" &&
    metaErr !== null &&
    "InstructionError" in metaErr &&
    Array.isArray((metaErr as { InstructionError: unknown }).InstructionError)
  ) {
    const [rawIdx, detail] = (metaErr as { InstructionError: [unknown, unknown] }).InstructionError;
    const instructionIndex = typeof rawIdx === "number" && Number.isInteger(rawIdx) ? rawIdx : null;
    const programId =
      instructionIndex !== null ? findInstructionProgramId(tx, instructionIndex) : null;

    let errorCode: number | string | null = null;
    let customCode: number | null = null;
    let errorDetailString: string | null = null;

    if (typeof detail === "string") {
      errorCode = detail;
      errorDetailString = detail;
    } else if (typeof detail === "object" && detail !== null) {
      if ("Custom" in detail && typeof (detail as { Custom: unknown }).Custom === "number") {
        customCode = (detail as { Custom: number }).Custom;
        errorCode = customCode;
      } else {
        const keys = Object.keys(detail);
        errorCode = keys.length > 0 ? keys[0]! : JSON.stringify(detail);
      }
    }

    // Attempt verified error lookup
    if (customCode !== null) {
      const hex = customCode.toString(16);

      // Pump.fun
      const pumpEntry = PUMPFUN_ERRORS[customCode];
      if (programId === PUMPFUN_PROGRAM_ID && pumpEntry) {
        return {
          raw_error: metaErr,
          instruction_index: instructionIndex,
          program_id: programId,
          error_code: customCode,
          error_name: pumpEntry.name,
          message: `Instruction ${instructionIndex} failed in program ${programId}: ${pumpEntry.message} (0x${hex} / ${customCode})`,
        };
      }

      // SPL Token
      const splEntry = SPL_TOKEN_ERRORS[customCode];
      if ((programId === TOKEN_PROGRAM_ID || programId === TOKEN_2022_PROGRAM_ID) && splEntry) {
        return {
          raw_error: metaErr,
          instruction_index: instructionIndex,
          program_id: programId,
          error_code: customCode,
          error_name: splEntry.name,
          message: `Instruction ${instructionIndex} failed in program ${programId}: ${splEntry.message} (0x${hex} / ${customCode})`,
        };
      }

      // System Program
      const sysEntry = SYSTEM_PROGRAM_ERRORS[customCode];
      if (programId === SYSTEM_PROGRAM_ID && sysEntry) {
        return {
          raw_error: metaErr,
          instruction_index: instructionIndex,
          program_id: programId,
          error_code: customCode,
          error_name: sysEntry.name,
          message: `Instruction ${instructionIndex} failed in program ${programId}: ${sysEntry.message} (0x${hex} / ${customCode})`,
        };
      }

      // Fallback for unmapped programs/custom errors: honestly format without guessing
      return {
        raw_error: metaErr,
        instruction_index: instructionIndex,
        program_id: programId,
        error_code: customCode,
        error_name: null,
        message: `Instruction ${instructionIndex} failed in program ${programId ?? "unknown"}: Custom error 0x${hex} (${customCode})`,
      };
    }

    // String / non-custom error in instruction
    return {
      raw_error: metaErr,
      instruction_index: instructionIndex,
      program_id: programId,
      error_code: errorCode,
      error_name: errorDetailString,
      message: `Instruction ${instructionIndex} failed in program ${programId ?? "unknown"}: ${errorDetailString ?? JSON.stringify(detail)}`,
    };
  }

  // Non-instruction error (e.g. "BlockhashNotFound" or { InsufficientFundsForFee: {} })
  const topCode =
    typeof metaErr === "string"
      ? metaErr
      : (Object.keys(metaErr as object)[0] ?? JSON.stringify(metaErr));

  return {
    raw_error: metaErr,
    instruction_index: null,
    program_id: null,
    error_code: topCode,
    error_name: topCode,
    message:
      typeof metaErr === "string"
        ? `Transaction failed: ${metaErr}`
        : `Transaction failed: ${topCode}`,
  };
}

// ---------------------------------------------------------------------------
// MEV Tip Registry & Detection
// ---------------------------------------------------------------------------

export function detectMevTip(tx: RawTransaction | null, status: ActivityStatus): MevTip | null {
  if (!tx?.transaction?.message) return null;

  const accountKeys = tx.transaction.message.accountKeys;
  const tipStatus: MevTipStatus = status === "failed" ? "ATTEMPTED_REVERTED" : "COMMITTED";

  function checkInstruction(
    ix: unknown,
  ): { provider: MevProvider; recipient: string; amount: number } | null {
    if (!ix || typeof ix !== "object") return null;

    // Parsed instruction
    if ("parsed" in ix) {
      const parsedIx = ix as {
        program?: string;
        programId?: string;
        parsed?: { type?: string; info?: Record<string, unknown> };
      };
      const isSystem = parsedIx.program === "system" || parsedIx.programId === SYSTEM_PROGRAM_ID;
      if (
        isSystem &&
        (parsedIx.parsed?.type === "transfer" || parsedIx.parsed?.type === "transferWithSeed")
      ) {
        const dest = parsedIx.parsed.info?.["destination"] as string | undefined;
        const lamports = Number(parsedIx.parsed.info?.["lamports"]);
        if (dest && Number.isFinite(lamports) && lamports > 0) {
          if (JITO_TIP_ACCOUNTS.has(dest)) {
            return { provider: "jito", recipient: dest, amount: lamports };
          }
          if (HELIUS_TIP_ACCOUNTS.has(dest)) {
            return { provider: "helius", recipient: dest, amount: lamports };
          }
        }
      }
    }

    // Compiled instruction
    if ("programIdIndex" in ix && "accounts" in ix) {
      const compiled = ix as { programIdIndex: number; accounts: number[] };
      const prog = getAccountKey(accountKeys, compiled.programIdIndex);
      if (
        prog === SYSTEM_PROGRAM_ID &&
        Array.isArray(compiled.accounts) &&
        compiled.accounts.length >= 2
      ) {
        const destIdx = compiled.accounts[1]!;
        const dest = getAccountKey(accountKeys, destIdx);
        if (dest && (JITO_TIP_ACCOUNTS.has(dest) || HELIUS_TIP_ACCOUNTS.has(dest))) {
          const provider: MevProvider = JITO_TIP_ACCOUNTS.has(dest) ? "jito" : "helius";
          let amount = 0;
          if (tx?.meta?.preBalances && tx?.meta?.postBalances) {
            const diff = (tx.meta.postBalances[destIdx] ?? 0) - (tx.meta.preBalances[destIdx] ?? 0);
            if (diff > 0) amount = diff;
          }
          return { provider, recipient: dest, amount };
        }
      }
    }

    return null;
  }

  // Scan top-level instructions
  const instructions = tx.transaction.message.instructions;
  if (Array.isArray(instructions)) {
    for (const ix of instructions) {
      const found = checkInstruction(ix);
      if (found) {
        return {
          provider: found.provider,
          recipient: found.recipient,
          amount_lamports: found.amount,
          status: tipStatus,
        };
      }
    }
  }

  // Scan inner instructions
  const inner = tx.meta?.innerInstructions;
  if (Array.isArray(inner)) {
    for (const group of inner) {
      if (typeof group === "object" && group !== null && "instructions" in group) {
        const groupIxs = (group as { instructions?: unknown[] }).instructions;
        if (Array.isArray(groupIxs)) {
          for (const ix of groupIxs) {
            const found = checkInstruction(ix);
            if (found) {
              return {
                provider: found.provider,
                recipient: found.recipient,
                amount_lamports: found.amount,
                status: tipStatus,
              };
            }
          }
        }
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Wallet Involvement Detection
// ---------------------------------------------------------------------------

function findWalletIndex(
  accountKeys: (string | { pubkey: string })[] | null | undefined,
  walletAddress: string,
): number {
  if (!accountKeys) return -1;
  return accountKeys.findIndex((entry) => {
    if (typeof entry === "string") return entry === walletAddress;
    if (entry && typeof entry === "object" && "pubkey" in entry) {
      return entry.pubkey === walletAddress;
    }
    return false;
  });
}

export function deriveWalletInvolvement(params: {
  tx: RawTransaction | null;
  walletAddress?: string | null | undefined;
  tokenDeltas: TokenDelta[];
}): WalletInvolvement {
  const { tx, walletAddress, tokenDeltas } = params;
  const transactionFee = normalizeFee(tx?.meta?.fee);

  // Without a transaction message there is no evidence of participation or
  // balance impact. Never turn missing metadata into a confident signer or
  // OBSERVED_ONLY claim.
  if (!tx?.transaction?.message) {
    return {
      is_signer: false,
      is_fee_payer: false,
      is_writable: false,
      sol_delta_lamports: null,
      has_sol_balance_change: false,
      has_token_balance_change: tokenDeltas.length > 0,
      wallet_fee_lamports: null,
      transaction_fee_lamports: transactionFee,
      involvement: "UNKNOWN",
    };
  }

  if (!walletAddress) {
    return {
      is_signer: true,
      is_fee_payer: true,
      is_writable: true,
      sol_delta_lamports: null,
      has_sol_balance_change: false,
      has_token_balance_change: tokenDeltas.length > 0,
      wallet_fee_lamports: transactionFee,
      transaction_fee_lamports: transactionFee,
      involvement: "SIGNER_FEE_PAYER",
    };
  }

  const accountKeys = tx?.transaction?.message?.accountKeys ?? null;
  const walletIndex = findWalletIndex(accountKeys, walletAddress);

  // In Solana, the fee payer is always accountKeys[0]
  const is_fee_payer = walletIndex === 0;

  let is_signer = false;
  let is_writable = false;

  if (walletIndex === 0) {
    // Fee payer is always a writable signer
    is_signer = true;
    is_writable = true;
  } else if (walletIndex > 0 && accountKeys) {
    const entry = accountKeys[walletIndex];
    if (typeof entry === "object" && entry !== null && ("signer" in entry || "writable" in entry)) {
      const obj = entry as { signer?: boolean; writable?: boolean };
      is_signer = Boolean(obj.signer);
      is_writable = Boolean(obj.writable);
    } else {
      const header = (
        tx?.transaction?.message as
          | {
              header?: {
                numRequiredSignatures?: number;
                numReadonlySignedAccounts?: number;
                numReadonlyUnsignedAccounts?: number;
              };
            }
          | undefined
      )?.header;

      if (header && typeof header.numRequiredSignatures === "number") {
        const numReq = header.numRequiredSignatures;
        const roSigned = header.numReadonlySignedAccounts ?? 0;
        const roUnsigned = header.numReadonlyUnsignedAccounts ?? 0;
        const total = accountKeys.length;

        is_signer = walletIndex < numReq;
        if (is_signer) {
          is_writable = walletIndex < numReq - roSigned;
        } else {
          is_writable = walletIndex < total - roUnsigned;
        }
      }
    }
  }

  let balanceIndex = walletIndex;
  const metaLoaded = (tx?.meta as Record<string, unknown> | null | undefined)?.["loadedAddresses"];
  const loaded = (tx?.transaction?.message?.loadedAddresses ?? metaLoaded) as
    | {
        writable?: string[];
        readonly?: string[];
      }
    | undefined;

  if (walletIndex === -1 && loaded) {
    const loadedWritable = Array.isArray(loaded.writable) ? loaded.writable : [];
    const loadedReadonly = Array.isArray(loaded.readonly) ? loaded.readonly : [];
    const wIdx = loadedWritable.indexOf(walletAddress);
    const rIdx = loadedReadonly.indexOf(walletAddress);
    if (wIdx !== -1) {
      is_writable = true;
    }
    // Compiled-message account order is: static keys, then loaded writable,
    // then loaded readonly. Only trust that mapping when the balance arrays
    // contain EXACTLY one entry per account; a partial or ambiguous account
    // list must never cause another account's balance to be read.
    const staticCount = accountKeys?.length ?? 0;
    const totalExpected = staticCount + loadedWritable.length + loadedReadonly.length;
    const preLen = tx?.meta?.preBalances?.length ?? 0;
    const postLen = tx?.meta?.postBalances?.length ?? 0;
    if (staticCount > 0 && preLen === totalExpected && postLen === totalExpected) {
      if (wIdx !== -1) {
        balanceIndex = staticCount + wIdx;
      } else if (rIdx !== -1) {
        balanceIndex = staticCount + loadedWritable.length + rIdx;
      }
    }
  }

  // SOL balance change calculation using integer-safe BigInt arithmetic.
  // Semantics: for the fee payer, pure SOL wallet movement excludes the network fee
  // (pureMovement = (post - pre) + fee); network fee is kept separate.
  let has_sol_balance_change = false;
  let sol_delta_lamports: string | null = null;
  const meta = tx?.meta;
  if (
    balanceIndex !== -1 &&
    meta?.preBalances &&
    meta?.postBalances &&
    balanceIndex < meta.preBalances.length &&
    balanceIndex < meta.postBalances.length
  ) {
    const pre = parseIntegerBigInt(meta.preBalances[balanceIndex]);
    const post = parseIntegerBigInt(meta.postBalances[balanceIndex]);
    // Lamport balances are unsigned u64. Negative or unsafe values are
    // malformed metadata, not evidence of a balance movement.
    if (pre !== null && post !== null && pre >= 0n && post >= 0n) {
      const rawDelta = post - pre;
      if (is_fee_payer) {
        if (transactionFee !== null) {
          const movement = rawDelta + BigInt(transactionFee);
          sol_delta_lamports = movement.toString();
          has_sol_balance_change = movement !== 0n;
        } else {
          sol_delta_lamports = null;
          has_sol_balance_change = rawDelta !== 0n;
        }
      } else {
        sol_delta_lamports = rawDelta.toString();
        has_sol_balance_change = rawDelta !== 0n;
      }
    }
  }

  const has_token_balance_change = tokenDeltas.length > 0;
  // A fee payer with unknown fee metadata must not be shown as having paid 0.
  const wallet_fee_lamports = is_fee_payer ? transactionFee : 0;

  // Derive involvement category
  let involvement: WalletInvolvementType;
  if (is_fee_payer) {
    involvement = "SIGNER_FEE_PAYER";
  } else if (is_signer) {
    involvement = "SIGNER_NON_PAYER";
  } else if (
    !is_signer &&
    !is_fee_payer &&
    !is_writable &&
    !has_sol_balance_change &&
    !has_token_balance_change
  ) {
    involvement = "OBSERVED_ONLY";
  } else if (is_writable) {
    involvement = "WRITABLE_TARGET";
  } else {
    involvement = "THIRD_PARTY";
  }

  return {
    is_signer,
    is_fee_payer,
    is_writable,
    sol_delta_lamports,
    has_sol_balance_change,
    has_token_balance_change,
    wallet_fee_lamports,
    transaction_fee_lamports: transactionFee,
    involvement,
  };
}

// ---------------------------------------------------------------------------
// Activity Classification Intelligence
// ---------------------------------------------------------------------------

function hasDexInvocation(
  tx?: RawTransaction | null,
  failure?: FailureIntelligence | null,
): boolean {
  if (failure?.program_id && DEX_PROGRAM_IDS.has(failure.program_id)) {
    return true;
  }
  if (!tx?.transaction?.message) return false;

  const accountKeys = tx.transaction.message.accountKeys;
  const instructions = tx.transaction.message.instructions;

  if (Array.isArray(instructions)) {
    for (const ix of instructions) {
      if (!ix || typeof ix !== "object") continue;
      const progId = (ix as { programId?: string }).programId;
      if (progId && DEX_PROGRAM_IDS.has(progId)) return true;
      const progIdx = (ix as { programIdIndex?: number }).programIdIndex;
      if (typeof progIdx === "number") {
        const key = getAccountKey(accountKeys, progIdx);
        if (key && DEX_PROGRAM_IDS.has(key)) return true;
      }
    }
  }

  const inner = tx.meta?.innerInstructions;
  if (Array.isArray(inner)) {
    for (const group of inner) {
      if (typeof group === "object" && group !== null && "instructions" in group) {
        const groupIxs = (group as { instructions?: unknown[] }).instructions;
        if (Array.isArray(groupIxs)) {
          for (const ix of groupIxs) {
            if (!ix || typeof ix !== "object") continue;
            const progId = (ix as { programId?: string }).programId;
            if (progId && DEX_PROGRAM_IDS.has(progId)) return true;
            const progIdx = (ix as { programIdIndex?: number }).programIdIndex;
            if (typeof progIdx === "number") {
              const key = getAccountKey(accountKeys, progIdx);
              if (key && DEX_PROGRAM_IDS.has(key)) return true;
            }
          }
        }
      }
    }
  }

  return false;
}

function isMevTipTransferInstruction(ix: unknown): boolean {
  if (!ix || typeof ix !== "object") return false;
  const parsed = (ix as { parsed?: { type?: string; info?: Record<string, unknown> } }).parsed;
  if (
    parsed?.type !== "transfer" &&
    parsed?.type !== "transferChecked" &&
    parsed?.type !== "transferWithSeed"
  ) {
    return false;
  }
  const dest = parsed.info?.["destination"];
  return typeof dest === "string" && (JITO_TIP_ACCOUNTS.has(dest) || HELIUS_TIP_ACCOUNTS.has(dest));
}

function hasTransferInvocation(
  tx?: RawTransaction | null,
  failure?: FailureIntelligence | null,
): boolean {
  if (
    failure?.program_id === SYSTEM_PROGRAM_ID ||
    failure?.program_id === TOKEN_PROGRAM_ID ||
    failure?.program_id === TOKEN_2022_PROGRAM_ID
  ) {
    const failedIx =
      typeof failure.instruction_index === "number"
        ? tx?.transaction?.message?.instructions?.[failure.instruction_index]
        : undefined;
    if (!isMevTipTransferInstruction(failedIx)) {
      return true;
    }
  }
  if (!tx?.transaction?.message) return false;

  const instructions = tx.transaction.message.instructions;
  if (Array.isArray(instructions)) {
    for (const ix of instructions) {
      if (!ix || typeof ix !== "object") continue;
      if (isMevTipTransferInstruction(ix)) continue;
      const parsed = (ix as { parsed?: { type?: string } }).parsed;
      if (
        parsed?.type === "transfer" ||
        parsed?.type === "transferChecked" ||
        parsed?.type === "transferWithSeed"
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Robust classification adhering strictly to postgres constraint:
 *   check (classification in ('swap', 'transfer', 'other', 'unknown'))
 */
export function classifyActivity(input: {
  tokenDeltas: TokenDelta[];
  status: ActivityStatus;
  tx?: RawTransaction | null;
  failure?: FailureIntelligence | null;
}): ActivityClassification {
  if (input.status === "unknown") return "unknown";

  if (hasDexInvocation(input.tx, input.failure)) {
    return "swap";
  }

  if (input.status === "failed") {
    if (hasTransferInvocation(input.tx, input.failure)) {
      return "transfer";
    }
    return "other";
  }

  // Success
  if (input.tokenDeltas.length >= 2) {
    const hasPos = input.tokenDeltas.some((d) => {
      try {
        return BigInt(d.amountDelta || "0") > 0n;
      } catch {
        return (d.uiAmountDelta ?? 0) > 0;
      }
    });
    const hasNeg = input.tokenDeltas.some((d) => {
      try {
        return BigInt(d.amountDelta || "0") < 0n;
      } catch {
        return (d.uiAmountDelta ?? 0) < 0;
      }
    });
    if (hasPos && hasNeg) return "swap";
  }

  if (input.tokenDeltas.length > 0) return "unknown";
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
  // Safe-integer only: an unsafe number may already be a rounded u64 and must
  // never be converted to BigInt as if its precision were intact.
  return typeof fee === "number" && Number.isSafeInteger(fee) && fee >= 0 ? fee : null;
}

function collectTransactionProgramIds(tx: RawTransaction | null): string[] {
  if (!tx?.transaction?.message) return [];
  const accountKeys = tx.transaction.message.accountKeys;
  const programIds = new Set<string>();

  const scanList = (ixs: unknown) => {
    if (!Array.isArray(ixs)) return;
    for (const ix of ixs) {
      if (!ix || typeof ix !== "object") continue;
      const progId = (ix as { programId?: string }).programId;
      if (typeof progId === "string" && progId.trim()) {
        programIds.add(progId.trim());
      }
      const progIdx = (ix as { programIdIndex?: number }).programIdIndex;
      if (typeof progIdx === "number") {
        const key = getAccountKey(accountKeys, progIdx);
        if (key) programIds.add(key);
      }
    }
  };

  scanList(tx.transaction.message.instructions);
  const inner = tx.meta?.innerInstructions;
  if (Array.isArray(inner)) {
    for (const group of inner) {
      if (group && typeof group === "object" && "instructions" in group) {
        scanList((group as { instructions?: unknown[] }).instructions);
      }
    }
  }

  return Array.from(programIds);
}

/**
 * Fallback extractor for DEX swaps where the monitored wallet is referenced
 * in an aggregator/router/bot transaction (e.g. as an account in a bot bundle)
 * without a personal token account delta directly owned by walletAddress.
 */
export function extractTransactionSwapDeltas(meta: RawTransaction["meta"]): {
  deltas: TokenDelta[];
  solDeltaLamports: string | null;
} {
  if (!meta) return { deltas: [], solDeltaLamports: null };
  const pre = (meta.preTokenBalances ?? []) as TokenBalanceEntry[];
  const post = (meta.postTokenBalances ?? []) as TokenBalanceEntry[];
  if (pre.length === 0 && post.length === 0) {
    return { deltas: [], solDeltaLamports: null };
  }

  const preMap = new Map<number, TokenBalanceEntry>();
  pre.forEach((p) => preMap.set(p.accountIndex, p));
  const postMap = new Map<number, TokenBalanceEntry>();
  post.forEach((p) => postMap.set(p.accountIndex, p));

  const allIndices = new Set<number>([...preMap.keys(), ...postMap.keys()]);
  const tokenDeltas: TokenDelta[] = [];

  for (const idx of allIndices) {
    const before = preMap.get(idx);
    const after = postMap.get(idx);
    const ref = after ?? before;
    if (!ref) continue;
    const mint = ref.mint;
    const decimals = ref.uiTokenAmount?.decimals ?? 0;
    const beforeRaw = BigInt(before?.uiTokenAmount?.amount || "0");
    const afterRaw = BigInt(after?.uiTokenAmount?.amount || "0");
    const diff = afterRaw - beforeRaw;
    if (diff === 0n) continue;
    const uiDiff = (after?.uiTokenAmount?.uiAmount ?? 0) - (before?.uiTokenAmount?.uiAmount ?? 0);
    tokenDeltas.push({
      mint,
      decimals,
      amountDelta: diff.toString(),
      uiAmountDelta: uiDiff,
    });
  }

  const QUOTE_MINTS = new Set([
    "So11111111111111111111111111111111111111112",
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
  ]);

  const nonQuoteTokens = tokenDeltas.filter((td) => !QUOTE_MINTS.has(td.mint));
  const prioritized =
    nonQuoteTokens.find((td) => (td.uiAmountDelta ?? 0) > 0) ??
    nonQuoteTokens.find((td) => (td.uiAmountDelta ?? 0) < 0) ??
    tokenDeltas[0];

  let solDeltaLamports: string | null = null;
  if (meta.preBalances && meta.postBalances && meta.preBalances.length > 0) {
    const fee = BigInt(meta.fee ?? 0);
    const diffLamports = BigInt(meta.postBalances[0] ?? 0) - BigInt(meta.preBalances[0] ?? 0) + fee;
    if (diffLamports !== 0n) {
      solDeltaLamports = diffLamports.toString();
    }
  }

  return {
    deltas: prioritized ? [prioritized] : tokenDeltas,
    solDeltaLamports,
  };
}

/**
 * Builds a normalized activity row from a signature entry and (optionally)
 * its fetched transaction, attaching rich activity intelligence.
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
  const tokenComputation = computeTokenDeltasDetailed(meta, walletAddress, accountKeys);
  let tokenDeltas = tokenComputation.deltas;
  // A missing transaction or metadata response is not evidence of a transfer.
  const metadataUnavailable = tx === null || meta === null;

  const failure = status === "failed" ? decodeFailureIntelligence(meta?.err ?? info.err, tx) : null;
  const mev_tip = detectMevTip(tx, status);
  let involvement = deriveWalletInvolvement({
    tx,
    walletAddress,
    tokenDeltas,
  });

  const classification: ActivityClassification = metadataUnavailable
    ? "unknown"
    : classifyActivity({
        tokenDeltas,
        status,
        tx,
        failure,
      });

  if (
    !metadataUnavailable &&
    tokenDeltas.length === 0 &&
    (classification === "swap" || hasDexInvocation(tx, failure))
  ) {
    const fallbackSwap = extractTransactionSwapDeltas(meta);
    if (fallbackSwap.deltas.length > 0) {
      tokenDeltas = fallbackSwap.deltas;
    }
    if (
      (!involvement.sol_delta_lamports || involvement.sol_delta_lamports === "0") &&
      fallbackSwap.solDeltaLamports
    ) {
      involvement = {
        ...involvement,
        sol_delta_lamports: fallbackSwap.solDeltaLamports,
        has_sol_balance_change: true,
      };
    }
  }

  let fee_lamports: number | null;
  if (tx?.meta?.fee === undefined || tx?.meta?.fee === null) {
    fee_lamports = null;
  } else if (walletAddress) {
    fee_lamports = involvement.wallet_fee_lamports;
  } else {
    fee_lamports = normalizeFee(tx.meta.fee);
  }

  // Burner-rotation evidence: only a successful transfer that leaves the
  // signed-in tracked wallet with less SOL, moves no tokens, and contains a
  // native system transfer of at least BURNER_MIN_SOL. Freshness is probed
  // later at alert time, never inferred here.
  let walletLostSol = false;
  try {
    walletLostSol = BigInt(involvement.sol_delta_lamports ?? "0") < 0n;
  } catch {
    walletLostSol = false;
  }
  const burner_transfer: BurnerTransferHint | null =
    !metadataUnavailable &&
    status === "success" &&
    classification === "transfer" &&
    tokenDeltas.length === 0 &&
    Boolean(walletAddress) &&
    involvement.is_signer &&
    walletLostSol
      ? extractOutboundSolTransfer(
          tx as unknown as TransferScanTransaction,
          walletAddress as string,
        )
      : null;

  const intelligence: ActivityIntelligence = {
    ...involvement,
    wallet: involvement,
    token_metadata_status: tokenComputation.status,
    burner_transfer,
    mev_tip,
    failure,
    aml:
      tx === null
        ? null
        : assessTransactionAmlRisk({
            accountKeys,
            programIds: collectTransactionProgramIds(tx),
            solDeltaLamports: involvement.sol_delta_lamports ?? null,
            isSigner: involvement.is_signer,
          }),
  };

  return {
    signature,
    slot: normalizeSlot(tx?.slot ?? info.slot),
    block_time: normalizeBlockTime(tx?.blockTime ?? info.blockTime),
    status,
    fee_lamports,
    classification,
    token_deltas: tokenDeltas,
    token_metadata_status: tokenComputation.status,
    intelligence,
  };
}
