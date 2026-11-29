/**
 * Server-side Solana Payment Verifier.
 *
 * Verifies on-chain native SOL payments against CADELYT subscription invoices.
 *
 * Rules:
 * 1. Network: the transaction must be read through the configured, trusted
 *    Mainnet-beta JSON-RPC endpoint (`SOLANA_RPC_URL`, see solana-rpc.server.ts).
 * 2. Recipient: must be the CADELYT treasury/billing address held in
 *    server-side invoice data. Client-supplied invoice fields are re-validated.
 * 3. Amount: the transfer must be an *actual* native-SOL transfer instruction
 *    (system program `transfer`) whose destination is the expected recipient and
 *    whose lamport amount is an exact integer >= invoice.amountLamports.
 * 4. Status: transaction succeeded (err === null) and the requested commitment
 *    (`confirmed`) was honoured by the node.
 * 5. Replay Protection: the caller's `isSignatureReused` guard is only an early
 *    exit; the authoritative guard is the database uniqueness constraint on
 *    `invoices.payment_signature` (see drizzle/migrations/0006 + 0007).
 * 6. Expiration: transaction blockTime must be <= invoice.expires_at + grace.
 *
 * HARDENING ("Attribution"): a positive net balance delta on the recipient is
 * NOT proof of payment. Rent refunds, unrelated deposits, multiple partial
 * transfers, lookup-table loaded accounts and fee effects all move balances
 * without a qualifying transfer. The verifier therefore parses the actual
 * `system::transfer` instruction and cross-checks it with the balance data;
 * when the evidence is insufficient it fails closed.
 *
 * SECURITY: server-only. Never import from a route file or a component.
 */

import {
  assertMainnetRpc,
  getTransaction,
  type JsonParsedInstruction,
  type RawTransaction,
  type RpcConfig,
} from "./solana-rpc.server";
import { CADELYT_BILLING_ADDRESS } from "./billing-config";
import { USDC_DECIMALS, USDC_MINT } from "./plans";

export { CADELYT_BILLING_ADDRESS } from "./billing-config";

/** The only network this verifier will ever accept. */
export const SUPPORTED_NETWORK = "mainnet-beta" as const;

/** Commitment the RPC call must use, and that we document as accepted. */
export const REQUIRED_COMMITMENT = "finalized" as const;

/** Clock-skew / propagation grace applied to `invoice.expiresAt`. */
export const EXPIRY_GRACE_MS = 5 * 60 * 1000;

export type PaymentVerificationStatus =
  | "verified"
  | "invalid_signature"
  | "not_found"
  | "failed_on_chain"
  | "wrong_recipient"
  | "wrong_asset"
  | "insufficient_amount"
  | "expired"
  | "already_used"
  | "invoice_expired"
  | "invoice_not_payable"
  | "invoice_mismatch"
  | "unsupported_network"
  | "unsupported_transaction"
  | "malformed_transaction"
  | "ambiguous_transfer"
  | "inconclusive"
  | "sanctioned_payer";

/**
 * Statuses where re-running verification later may legitimately produce a
 * different answer (propagation, retryable RPC trouble). Everything else is a
 * terminal decision. Callers must never grant entitlement for a non-`verified`
 * status, and must never mark an invoice `paid` for these.
 */
export const RETRYABLE_PAYMENT_STATUSES: readonly PaymentVerificationStatus[] = [
  "not_found",
  "inconclusive",
] as const;

export function isRetryablePaymentStatus(status: PaymentVerificationStatus): boolean {
  return RETRYABLE_PAYMENT_STATUSES.includes(status);
}

export interface InvoiceDetails {
  id: string;
  userId: string;
  planId: string;
  amountLamports: bigint;
  recipientAddress: string;
  expiresAt: Date;
  /** Network the invoice was issued for. Defaults to mainnet-beta when absent. */
  network?: string | undefined;
  /**
   * Settlement asset. `"sol"` (default) expects a native system transfer;
   * `"usdc"` expects an SPL `transferChecked` of USDC to the treasury token
   * account stored in `recipientAddress`. No other asset is accepted.
   */
  asset?: "sol" | "usdc" | undefined;
  /**
   * Treasury wallet that must own the USDC token account in `recipientAddress`.
   * Required to prove the destination really belongs to CADELYT.
   */
  treasuryAddress?: string | null | undefined;
  /**
   * Invoice lifecycle state. Only `pending` is payable. When absent the caller
   * is responsible for enforcing the state transition; passing it is preferred.
   */
  status?: "pending" | "paid" | "expired" | "failed" | undefined;
  /**
   * The signature already allocated to this invoice, as stored in the database.
   * Settlement uses this to recognise an idempotent retry: a `paid` invoice
   * resubmitted with its own signature must resolve to `already_settled`
   * rather than being reported as an error. Never trusted as proof of payment
   * by itself; the settlement ledger remains authoritative.
   */
  paymentSignature?: string | null | undefined;
  /** Database settlement marker; `applied` means entitlement was granted. */
  settlementStatus?: "not_applicable" | "applied" | "needs_attention" | null | undefined;
  /**
   * `invoices.created_at`. When present, the on-chain transfer must also have
   * happened after the invoice was issued, so an older matching transfer cannot
   * be claimed against a newer invoice.
   */
  createdAt?: Date | undefined;
}

export interface VerificationResult {
  status: PaymentVerificationStatus;
  signature: string;
  /** True only for the retryable statuses above; drives UI/retry behaviour. */
  retryable: boolean;
  /** Asset the verified payment settled in. */
  asset?: "sol" | "usdc" | undefined;
  /** Base units of the invoice asset (lamports or micro-USDC). */
  amountPaidLamports?: bigint | undefined;
  senderAddress?: string | undefined;
  feePayerAddress?: string | undefined;
  involvedAddresses?: string[] | undefined;
  recipientAddress?: string | undefined;
  slot?: number | undefined;
  blockTime?: number | undefined;
  message?: string | undefined;
}

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]+$/;

/**
 * Validates a base58 Solana transaction signature string format.
 *
 * A signature is 64 bytes, which encodes to 64–88 base58 characters. Offline we
 * can only check length + alphabet; the authoritative check is that the trusted
 * RPC returns the transaction for this exact signature.
 */
export function isValidSolanaSignature(signature: string): boolean {
  if (typeof signature !== "string") return false;
  const trimmed = signature.trim();
  if (trimmed.length < 64 || trimmed.length > 88) return false;
  return BASE58_RE.test(trimmed);
}

/** Validates a base58 Solana *account* address (32 bytes -> 32–44 chars). */
export function isValidSolanaAddress(address: string): boolean {
  if (typeof address !== "string") return false;
  const trimmed = address.trim();
  if (trimmed.length < 32 || trimmed.length > 44) return false;
  return BASE58_RE.test(trimmed);
}

/**
 * Converts a lamport value that may arrive as a JSON number or numeric string
 * into an exact bigint. Returns null for anything that is not a non-negative
 * safe integer, so no value is ever silently rounded.
 */
function toExactLamports(value: unknown): bigint | null {
  if (typeof value === "bigint") return value >= 0n ? value : null;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return BigInt(value);
  }
  if (typeof value === "string") {
    if (!/^\d+$/.test(value)) return null;
    return BigInt(value);
  }
  return null;
}

/** Distinguishes "absent/missing" metadata from "present but empty". */
function isUsableBalanceArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((n) => typeof n === "number" && Number.isFinite(n));
}

export type NativeSolTransferFinding =
  | {
      kind: "ok";
      instructionIndex: number;
      source: string;
      destination: string;
      amountLamports: bigint;
    }
  | { kind: "none" }
  | { kind: "malformed"; reason: string }
  | { kind: "ambiguous"; reason: string }
  | { kind: "not_applicable"; reason: string };

function isSystemProgramTransfer(instruction: JsonParsedInstruction): boolean {
  return (
    instruction.program === "system" &&
    instruction.parsed?.type === "transfer" &&
    instruction.parsed?.info !== undefined
  );
}

/**
 * Parses the transaction's instructions and returns the native-SOL system
 * transfer(s) that actually credit `expectedRecipient`.
 *
 * Fails closed on anything it cannot attribute with certainty:
 * - unsupported / legacy transaction versions,
 * - lookup-table loaded accounts (index mapping is not provable from keys alone),
 * - missing or non-JSONParsed instructions,
 * - multiple distinct transfers to the recipient (combined amounts are NOT a
 *   qualifying payment for a single invoice),
 * - malformed amounts.
 */
export function findNativeSolTransferTo(
  tx: RawTransaction,
  expectedRecipient: string,
): NativeSolTransferFinding {
  const txObj = tx.transaction;
  if (!txObj || !txObj.message) {
    return { kind: "malformed", reason: "Transaction message is missing." };
  }

  // Supported versions are exactly `"legacy"` and `0`. Anything else (1+, or an
  // unrecognised string) means the message layout may differ from what this
  // parser understands, so refuse rather than guess.
  if (typeof tx.version === "number" && tx.version !== 0) {
    return { kind: "not_applicable", reason: `Unsupported transaction version ${tx.version}.` };
  }
  if (typeof tx.version === "string" && tx.version !== "legacy") {
    return { kind: "not_applicable", reason: `Unsupported transaction version "${tx.version}".` };
  }

  const message = txObj.message;

  // Lookup-table loaded accounts cannot be attributed from accountKeys alone:
  // the pubkeys do not appear in the message, and pre-normalisation the
  // `source` marker that would reveal them is easy to lose. Fail closed.
  const loaded = (message as { loadedAddresses?: unknown }).loadedAddresses;
  if (loaded && typeof loaded === "object") {
    const { writable, readonly } = loaded as { writable?: unknown; readonly?: unknown };
    if (
      (Array.isArray(writable) && writable.length > 0) ||
      (Array.isArray(readonly) && readonly.length > 0)
    ) {
      return {
        kind: "not_applicable",
        reason:
          "Transaction loads accounts from a lookup table; native transfer attribution is not provable.",
      };
    }
  }

  const instructions = message.instructions;
  if (!Array.isArray(instructions) || instructions.length === 0) {
    return { kind: "none" };
  }

  const matches: {
    instructionIndex: number;
    source: string;
    destination: string;
    amountLamports: bigint;
  }[] = [];

  for (let i = 0; i < instructions.length; i++) {
    const raw = instructions[i];
    if (!raw || typeof raw !== "object") {
      return { kind: "malformed", reason: `Instruction ${i} is not a parsed instruction object.` };
    }
    const instruction = raw as JsonParsedInstruction;

    // Compiled/non-parsed instructions cannot be interpreted safely.
    if (typeof instruction.program !== "string") {
      return {
        kind: "malformed",
        reason: `Instruction ${i} is not JSON-parsed; native transfer cannot be verified.`,
      };
    }

    // A null account slot means a lookup-table account we cannot resolve.
    if (Array.isArray(instruction.accounts) && instruction.accounts.some((k) => k === null)) {
      return { kind: "malformed", reason: `Instruction ${i} references an unresolvable account.` };
    }

    if (!isSystemProgramTransfer(instruction)) continue;

    const info = instruction.parsed?.info as Record<string, unknown> | undefined;
    const destination = info?.["destination"];
    if (typeof destination !== "string" || !isValidSolanaAddress(destination)) {
      return {
        kind: "malformed",
        reason: `Transfer instruction ${i} has a malformed destination.`,
      };
    }
    if (destination !== expectedRecipient) continue;

    const source = info?.["source"];
    if (typeof source !== "string" || !isValidSolanaAddress(source)) {
      return { kind: "malformed", reason: `Transfer instruction ${i} has a malformed source.` };
    }

    const amount = toExactLamports(info?.["lamports"]);
    if (amount === null || amount === 0n) {
      return { kind: "malformed", reason: `Transfer instruction ${i} has a malformed amount.` };
    }

    matches.push({ instructionIndex: i, source, destination, amountLamports: amount });
  }

  if (matches.length === 0) return { kind: "none" };
  if (matches.length > 1) {
    return {
      kind: "ambiguous",
      reason: `${matches.length} native-SOL transfers to the invoice recipient; combined deltas are not a qualifying payment.`,
    };
  }
  const only = matches[0] as (typeof matches)[number];
  return { kind: "ok", ...only };
}

export type SplUsdcTransferFinding =
  | {
      kind: "ok";
      instructionIndex: number;
      source: string;
      destination: string;
      amountBaseUnits: bigint;
      authority?: string | undefined;
    }
  | { kind: "none" }
  | { kind: "malformed"; reason: string }
  | { kind: "ambiguous"; reason: string }
  | { kind: "wrong_asset"; reason: string }
  | { kind: "not_applicable"; reason: string };

/**
 * Parses `spl-token::transferChecked` instructions that credit the expected
 * USDC token account with the exact USDC mint.
 *
 * Only `transferChecked` is accepted: it carries the mint and decimals, so the
 * verifier never has to trust a plain `transfer` whose mint is only implied by
 * the destination account. Lookup-table accounts, compiled instructions and
 * multiple matching transfers all fail closed.
 */
export function findUsdcTransferCheckedTo(
  tx: RawTransaction,
  expectedDestination: string,
): SplUsdcTransferFinding {
  const txObj = tx.transaction;
  if (!txObj || !txObj.message) {
    return { kind: "malformed", reason: "Transaction message is missing." };
  }

  if (typeof tx.version === "number" && tx.version !== 0) {
    return { kind: "not_applicable", reason: `Unsupported transaction version ${tx.version}.` };
  }
  if (typeof tx.version === "string" && tx.version !== "legacy") {
    return { kind: "not_applicable", reason: `Unsupported transaction version "${tx.version}".` };
  }

  const message = txObj.message;
  const loaded = (message as { loadedAddresses?: unknown }).loadedAddresses;
  if (loaded && typeof loaded === "object") {
    const { writable, readonly } = loaded as { writable?: unknown; readonly?: unknown };
    if (
      (Array.isArray(writable) && writable.length > 0) ||
      (Array.isArray(readonly) && readonly.length > 0)
    ) {
      return {
        kind: "not_applicable",
        reason:
          "Transaction loads accounts from a lookup table; USDC transfer attribution is not provable.",
      };
    }
  }

  const instructions = message.instructions;
  if (!Array.isArray(instructions) || instructions.length === 0) {
    return { kind: "none" };
  }

  const matches: {
    instructionIndex: number;
    source: string;
    destination: string;
    amountBaseUnits: bigint;
    authority?: string | undefined;
  }[] = [];

  for (let i = 0; i < instructions.length; i++) {
    const raw = instructions[i];
    if (!raw || typeof raw !== "object") {
      return { kind: "malformed", reason: `Instruction ${i} is not a parsed instruction object.` };
    }
    const instruction = raw as JsonParsedInstruction;

    if (typeof instruction.program !== "string") {
      return {
        kind: "malformed",
        reason: `Instruction ${i} is not JSON-parsed; USDC transfer cannot be verified.`,
      };
    }
    if (Array.isArray(instruction.accounts) && instruction.accounts.some((k) => k === null)) {
      return { kind: "malformed", reason: `Instruction ${i} references an unresolvable account.` };
    }
    if (instruction.program !== "spl-token") continue;
    if (instruction.parsed?.type !== "transferChecked") continue;

    const info = instruction.parsed?.info as Record<string, unknown> | undefined;
    const destination = info?.["destination"];
    if (typeof destination !== "string" || !isValidSolanaAddress(destination)) {
      return {
        kind: "malformed",
        reason: `Token transfer instruction ${i} has a malformed destination.`,
      };
    }
    if (destination !== expectedDestination) continue;

    const mint = info?.["mint"];
    if (typeof mint !== "string" || !isValidSolanaAddress(mint)) {
      return {
        kind: "malformed",
        reason: `Token transfer instruction ${i} has a malformed mint.`,
      };
    }
    if (mint !== USDC_MINT) {
      return {
        kind: "wrong_asset",
        reason: "Transfer to the invoice recipient is not USDC.",
      };
    }

    const tokenAmount = info?.["tokenAmount"] as Record<string, unknown> | undefined;
    const amount = toExactLamports(tokenAmount?.["amount"] ?? info?.["amount"]);
    if (amount === null || amount === 0n) {
      return {
        kind: "malformed",
        reason: `Token transfer instruction ${i} has a malformed amount.`,
      };
    }
    const rawDecimals = tokenAmount?.["decimals"] ?? info?.["decimals"];
    if (rawDecimals !== USDC_DECIMALS) {
      return {
        kind: "malformed",
        reason: `Token transfer instruction ${i} has non-USDC decimals.`,
      };
    }

    const source = info?.["source"];
    if (typeof source !== "string" || !isValidSolanaAddress(source)) {
      return {
        kind: "malformed",
        reason: `Token transfer instruction ${i} has a malformed source.`,
      };
    }
    const authority = info?.["authority"];
    matches.push({
      instructionIndex: i,
      source,
      destination,
      amountBaseUnits: amount,
      ...(typeof authority === "string" && isValidSolanaAddress(authority) ? { authority } : {}),
    });
  }

  if (matches.length === 0) return { kind: "none" };
  if (matches.length > 1) {
    return {
      kind: "ambiguous",
      reason: `${matches.length} USDC transfers to the invoice recipient; combined deltas are not a qualifying payment.`,
    };
  }
  const only = matches[0] as (typeof matches)[number];
  return { kind: "ok", ...only };
}

/**
 * USDC half of the settlement verifier. Called only after invoice integrity,
 * mainnet authenticity, replay and timing checks have passed.
 */
function verifyUsdcTransfer(
  tx: RawTransaction,
  invoice: InvoiceDetails,
  signature: string,
  base: { slot?: number | undefined; blockTime?: number | undefined },
): VerificationResult {
  const transfer = findUsdcTransferCheckedTo(tx, invoice.recipientAddress);
  switch (transfer.kind) {
    case "not_applicable":
      return result("unsupported_transaction", signature, { ...base, message: transfer.reason });
    case "malformed":
      return result("malformed_transaction", signature, { ...base, message: transfer.reason });
    case "ambiguous":
      return result("ambiguous_transfer", signature, { ...base, message: transfer.reason });
    case "wrong_asset":
      return result("wrong_asset", signature, { ...base, message: transfer.reason });
    case "none":
      return result("wrong_recipient", signature, {
        ...base,
        message: `No USDC transferChecked instruction to invoice recipient ${invoice.recipientAddress} found.`,
      });
    case "ok":
      break;
  }

  const meta = tx.meta;
  if (!meta) {
    return result("inconclusive", signature, {
      ...base,
      message: "Transaction metadata is missing; success cannot be proven. Retry later.",
    });
  }

  const accountKeys = tx.transaction?.message?.accountKeys.map((k) =>
    typeof k === "string" ? k : k.pubkey,
  );
  const destinationIndex = accountKeys?.indexOf(invoice.recipientAddress) ?? -1;
  if (destinationIndex === -1) {
    return result("malformed_transaction", signature, {
      ...base,
      message: "Invoice recipient is not an indexed account in the transaction.",
    });
  }

  const postTokenBalances = meta.postTokenBalances;
  if (!Array.isArray(postTokenBalances)) {
    return result("malformed_transaction", signature, {
      ...base,
      message: "Token balance metadata is missing; USDC settlement is not proven.",
    });
  }

  const postEntry = postTokenBalances.find(
    (entry) => entry.accountIndex === destinationIndex && entry.mint === USDC_MINT,
  );
  if (!postEntry) {
    return result("inconclusive", signature, {
      ...base,
      message: "Recipient token balance is not reported yet; retry later.",
    });
  }
  if (postEntry.owner !== invoice.treasuryAddress) {
    return result("wrong_recipient", signature, {
      ...base,
      message: "USDC recipient token account is not owned by the CADELYT treasury.",
    });
  }

  const postAmount = toExactLamports(postEntry.uiTokenAmount.amount);
  if (postAmount === null) {
    return result("malformed_transaction", signature, {
      ...base,
      message: "Recipient token balance is malformed.",
    });
  }
  const preEntries = Array.isArray(meta.preTokenBalances) ? meta.preTokenBalances : [];
  const preEntry = preEntries.find(
    (entry) => entry.accountIndex === destinationIndex && entry.mint === USDC_MINT,
  );
  const preAmount = preEntry ? toExactLamports(preEntry.uiTokenAmount.amount) : 0n;
  if (preAmount === null) {
    return result("malformed_transaction", signature, {
      ...base,
      message: "Pre-transfer token balance is malformed.",
    });
  }
  const delta = postAmount > preAmount ? postAmount - preAmount : 0n;
  if (delta < transfer.amountBaseUnits) {
    return result("inconclusive", signature, {
      ...base,
      message: "Recipient token balance change does not support the parsed transfer; retry later.",
    });
  }

  const paid = transfer.amountBaseUnits;
  if (paid < invoice.amountLamports) {
    return result("insufficient_amount", signature, {
      ...base,
      amountPaidLamports: paid,
      message: `Amount paid (${paid} micro-USDC) is less than required (${invoice.amountLamports} micro-USDC).`,
    });
  }

  const rawAccountKeys = tx.transaction?.message?.accountKeys ?? [];
  const feePayerAddress = accountKeys?.[0];
  const involvedSet = new Set<string>();
  const wellKnown = new Set([
    "11111111111111111111111111111111",
    "ComputeBudget111111111111111111111111111111",
    "SysvarRent111111111111111111111111111111111",
    "SysvarC1ock11111111111111111111111111111111",
    "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
    USDC_MINT,
    invoice.recipientAddress,
    ...(invoice.treasuryAddress ? [invoice.treasuryAddress] : []),
  ]);
  for (const k of rawAccountKeys) {
    const pubkey = typeof k === "string" ? k : k?.pubkey;
    if (pubkey && !wellKnown.has(pubkey) && isValidSolanaAddress(pubkey)) {
      involvedSet.add(pubkey);
      if (involvedSet.size >= 32) break;
    }
  }

  return result("verified", signature, {
    ...base,
    asset: "usdc",
    amountPaidLamports: paid,
    ...(transfer.authority ? { senderAddress: transfer.authority } : {}),
    ...(feePayerAddress ? { feePayerAddress } : {}),
    involvedAddresses: Array.from(involvedSet),
    recipientAddress: invoice.recipientAddress,
  });
}

/**
 * Reports the recipient's *net* balance change.
 *
 * This is NOT proof of payment — it is used only as a secondary cross-check on
 * a transfer already proven by instruction parsing.
 */
export function extractNativeSolTransfer(
  tx: RawTransaction,
  expectedRecipient: string,
): { amountLamports: bigint; sender?: string | undefined } {
  const transaction = tx.transaction;
  if (!transaction || !transaction.message) {
    return { amountLamports: 0n };
  }

  const accountKeys = transaction.message.accountKeys.map((k) =>
    typeof k === "string" ? k : k.pubkey,
  );

  const recipientIndex = accountKeys.findIndex((k) => k === expectedRecipient);
  if (recipientIndex === -1) {
    return { amountLamports: 0n };
  }

  const preBalances = tx.meta?.preBalances;
  const postBalances = tx.meta?.postBalances;

  if (
    !preBalances ||
    !postBalances ||
    recipientIndex >= preBalances.length ||
    recipientIndex >= postBalances.length
  ) {
    return { amountLamports: 0n };
  }

  const preNum = preBalances[recipientIndex];
  const postNum = postBalances[recipientIndex];
  if (preNum === undefined || postNum === undefined) {
    return { amountLamports: 0n };
  }

  const pre = BigInt(preNum);
  const post = BigInt(postNum);
  const netIncrease = post > pre ? post - pre : 0n;

  // The fee payer is typically accountKeys[0]
  const sender = accountKeys.length > 0 ? accountKeys[0] : undefined;

  return {
    amountLamports: netIncrease,
    sender,
  };
}

function result(
  status: PaymentVerificationStatus,
  signature: string,
  extra: Partial<Omit<VerificationResult, "status" | "signature" | "retryable">> = {},
): VerificationResult {
  return {
    status,
    signature,
    retryable: isRetryablePaymentStatus(status),
    ...extra,
  };
}

/** True when the RPC failure is transient and a later retry is reasonable. */
export function isRetryableRpcError(error: unknown): boolean {
  const kind = (error as { kind?: unknown } | null)?.kind;
  return (
    kind === "timeout" || kind === "network" || kind === "rate_limited" || kind === "rpc_error"
  );
}

/**
 * Server-side payment verification pipeline.
 *
 * Order of checks (each fails closed):
 *   0. invoice integrity — usable identifiers, network, state, expiry
 *   1. signature format
 *   2. replay pre-check (non-authoritative; DB uniqueness is authoritative)
 *   3. trusted-RPC fetch
 *   4. success (`err === null`), no partial meta
 *   5. blockTime present and within [createdAt, expiresAt + grace]
 *   6. parsed native-SOL transfer to the exact recipient, unambiguous
 *   7. balance metadata consistent with that transfer
 *   8. amount >= invoice amount
 */
export async function verifySolanaPayment(
  config: RpcConfig,
  invoice: InvoiceDetails,
  signature: string,
  fetchImpl: typeof fetch = fetch,
  isSignatureReused: (sig: string) => Promise<boolean> = async () => false,
): Promise<VerificationResult> {
  const cleanSig = typeof signature === "string" ? signature.trim() : "";

  // --- 0. Invoice integrity -------------------------------------------------
  // These fields must come from trusted server-side data. If any of them is
  // implausible we refuse before touching the network: a forged invoice row
  // must never be "paid".
  if (!invoice || !invoice.id || !invoice.userId || !invoice.planId) {
    return result("invoice_mismatch", cleanSig, { message: "Invoice identifiers are incomplete." });
  }
  if (!isValidSolanaAddress(invoice.recipientAddress)) {
    return result("invoice_mismatch", cleanSig, {
      message: "Invoice recipient address is malformed.",
    });
  }
  if (!(invoice.amountLamports > 0n)) {
    return result("invoice_mismatch", cleanSig, {
      message: "Invoice amount must be a positive integer.",
    });
  }
  const invoiceNetwork = invoice.network ?? SUPPORTED_NETWORK;
  if (invoiceNetwork !== SUPPORTED_NETWORK) {
    return result("unsupported_network", cleanSig, {
      message: `Invoice network "${invoiceNetwork}" is not supported.`,
    });
  }
  // Only native SOL and SPL USDC are accepted. Anything else is refused before
  // the network call so an unsupported invoice can never be "paid".
  const invoiceAsset = invoice.asset ?? "sol";
  if (invoiceAsset !== "sol" && invoiceAsset !== "usdc") {
    return result("invoice_mismatch", cleanSig, {
      message: "Invoice asset is not supported. Pay with SOL or USDC.",
    });
  }
  if (invoiceAsset === "usdc") {
    if (
      !invoice.treasuryAddress ||
      !isValidSolanaAddress(invoice.treasuryAddress) ||
      invoice.recipientAddress === invoice.treasuryAddress
    ) {
      return result("invoice_mismatch", cleanSig, {
        message: "USDC invoice treasury ownership is not provable.",
      });
    }
  }
  if (!(invoice.expiresAt instanceof Date) || Number.isNaN(invoice.expiresAt.getTime())) {
    return result("invoice_mismatch", cleanSig, { message: "Invoice expiry is invalid." });
  }
  if (invoice.status !== undefined && invoice.status !== "pending") {
    return result("invoice_not_payable", cleanSig, {
      message: `Invoice is "${invoice.status}" and cannot be paid.`,
    });
  }
  if (
    invoice.createdAt !== undefined &&
    (!(invoice.createdAt instanceof Date) || Number.isNaN(invoice.createdAt.getTime()))
  ) {
    return result("invoice_mismatch", cleanSig, { message: "Invoice creation time is invalid." });
  }

  // --- 1. Signature format --------------------------------------------------
  if (!isValidSolanaSignature(cleanSig)) {
    return result("invalid_signature", cleanSig, {
      message: "Invalid transaction signature format.",
    });
  }

  // --- 1b. Cluster authenticity of the ENDPOINT ----------------------------
  // The invoice's `network` column is server-written and therefore never an
  // independent check: it only proves what we INTENDED to bill on. The payment
  // evidence, however, is whatever `config.url` returns. A devnet or testnet
  // SOLANA_RPC_URL would happily serve a transaction that transfers the right
  // lamports to the same treasury address, and every other check below would
  // pass. We therefore pin the endpoint to Solana mainnet-beta by genesis hash
  // before trusting a single byte of its response.
  const cluster = await assertMainnetRpc(config, fetchImpl);
  if (!cluster.ok) {
    // `result()` derives `retryable` from the status (and `unsupported_network`
    // is non-retryable), so the transient "cannot prove the cluster yet" case is
    // returned as `inconclusive`, which IS retryable.
    return cluster.retryable
      ? result("inconclusive", cleanSig, { message: cluster.message })
      : result("unsupported_network", cleanSig, { message: cluster.message });
  }

  // --- 2. Replay pre-check (defence in depth, not authoritative) -------------
  // The database PK on `billing_payment_signatures.signature` remains the
  // authoritative guard. This lookup only short-circuits an obvious replay, so
  // a failure to perform it must NOT be read as "unused": that would let an
  // unverifiable ledger state reach the settlement RPC. Fail closed.
  let alreadyUsed: boolean;
  try {
    alreadyUsed = await isSignatureReused(cleanSig);
  } catch {
    return result("inconclusive", cleanSig, {
      message: "Payment signature ledger is unavailable; verification is inconclusive.",
    });
  }
  if (alreadyUsed) {
    return result("already_used", cleanSig, {
      message: "This payment signature has already been applied to an invoice.",
    });
  }

  // --- 3. Trusted-RPC fetch -------------------------------------------------
  let tx: RawTransaction | null;
  try {
    tx = await getTransaction(config, cleanSig, fetchImpl, { commitment: REQUIRED_COMMITMENT });
  } catch (error) {
    // Never surface provider details; a transport problem is inconclusive, not a
    // rejection, and must not be recorded as proof of (non-)payment.
    const retryable = isRetryableRpcError(error);
    return result(retryable ? "inconclusive" : "malformed_transaction", cleanSig, {
      message: retryable
        ? "The trusted RPC could not be reached; verification is inconclusive. Retry later."
        : "The trusted RPC returned an unusable response; verification failed closed.",
    });
  }

  if (!tx) {
    return result("not_found", cleanSig, {
      message: "Transaction not found on-chain. It may still be confirming or was dropped.",
    });
  }

  const meta = tx.meta;
  const slot = tx.slot;
  const blockTime = tx.blockTime ?? undefined;
  const base = { slot, blockTime } as const;

  // --- 4. Execution status --------------------------------------------------
  // `err` must be *present and null*. A missing meta or a missing `err` field
  // means the node could not prove success (e.g. pre-execution info only), so
  // it is not evidence of payment.
  if (!meta) {
    return result("inconclusive", cleanSig, {
      ...base,
      message: "Transaction metadata is missing; success cannot be proven. Retry later.",
    });
  }
  if (!("err" in meta) || meta.err === undefined) {
    return result("inconclusive", cleanSig, {
      ...base,
      message: "Transaction error status is absent; success cannot be proven. Retry later.",
    });
  }
  if (meta.err !== null) {
    return result("failed_on_chain", cleanSig, {
      ...base,
      message: "Transaction failed during on-chain execution.",
    });
  }

  // --- 5. Timing ------------------------------------------------------------
  // blockTime is required: without it we cannot prove the payment happened
  // while the invoice was live (and the signature could be arbitrarily old).
  if (typeof tx.blockTime !== "number" || !Number.isFinite(tx.blockTime) || tx.blockTime <= 0) {
    return result("inconclusive", cleanSig, {
      ...base,
      message:
        "Transaction block time is unavailable; payment timing cannot be proven. Retry later.",
    });
  }
  const txTimeMs = tx.blockTime * 1000;
  const maxAllowedTime = invoice.expiresAt.getTime() + EXPIRY_GRACE_MS;
  if (txTimeMs > maxAllowedTime) {
    return result("expired", cleanSig, {
      ...base,
      message: "Transaction occurred after the invoice expiration time.",
    });
  }
  // An invoice that has already lapsed cannot be satisfied by a *new* payment
  // either; we only accept blockTimes at or after issuance below, so this is
  // enforced by invoice state (`status`) and the createdAt lower bound.
  if (invoice.createdAt !== undefined && txTimeMs < invoice.createdAt.getTime() - EXPIRY_GRACE_MS) {
    return result("invoice_mismatch", cleanSig, {
      ...base,
      message: "Transaction predates the invoice and cannot satisfy it.",
    });
  }

  if (invoiceAsset === "usdc") {
    return verifyUsdcTransfer(tx, invoice, cleanSig, base);
  }

  // --- 6. Attributed native-SOL transfer ------------------------------------
  const transfer = findNativeSolTransferTo(tx, invoice.recipientAddress);
  switch (transfer.kind) {
    case "not_applicable":
      return result("unsupported_transaction", cleanSig, { ...base, message: transfer.reason });
    case "malformed":
      return result("malformed_transaction", cleanSig, { ...base, message: transfer.reason });
    case "ambiguous":
      return result("ambiguous_transfer", cleanSig, { ...base, message: transfer.reason });
    case "none":
      return result("wrong_recipient", cleanSig, {
        ...base,
        message: `No native SOL transfer to invoice recipient ${invoice.recipientAddress} found.`,
      });
    case "ok":
      break;
  }

  // --- 7. Balance metadata cross-check --------------------------------------
  // The instruction proves intent; the balance delta proves settlement. Both
  // must be present and consistent. A recipient whose balance did not rise by
  // at least the transferred amount means the delta cannot be attributed to
  // this transfer (fee payer/reimbursement edge cases) -> do not accept.
  const preBalances = meta.preBalances;
  const postBalances = meta.postBalances;
  if (!isUsableBalanceArray(preBalances) || !isUsableBalanceArray(postBalances)) {
    return result("malformed_transaction", cleanSig, {
      ...base,
      message: "Balance metadata is missing or malformed; transfer settlement is not proven.",
    });
  }
  if (preBalances.length !== postBalances.length) {
    return result("malformed_transaction", cleanSig, {
      ...base,
      message: "Balance metadata arrays are inconsistent (pre/post length mismatch).",
    });
  }

  const accountKeys = tx.transaction?.message?.accountKeys.map((k) =>
    typeof k === "string" ? k : k.pubkey,
  );
  const recipientIndex = accountKeys?.indexOf(invoice.recipientAddress) ?? -1;
  if (recipientIndex === -1 || recipientIndex >= preBalances.length) {
    return result("malformed_transaction", cleanSig, {
      ...base,
      message: "Invoice recipient is not an indexed account in the transaction.",
    });
  }

  const pre = preBalances[recipientIndex] as number;
  const post = postBalances[recipientIndex] as number;
  const netDelta = BigInt(post) - BigInt(pre);
  if (netDelta < transfer.amountLamports) {
    // The transfer instruction claims more than the recipient's balance moved.
    // The delta cannot be reliably attributed to that transfer.
    return result("inconclusive", cleanSig, {
      ...base,
      message: "Recipient balance change does not support the parsed transfer; retry later.",
    });
  }

  // --- 8. Amount ------------------------------------------------------------
  const paid = transfer.amountLamports;
  if (paid < invoice.amountLamports) {
    return result("insufficient_amount", cleanSig, {
      ...base,
      amountPaidLamports: paid,
      message: `Amount paid (${paid} lamports) is less than required (${invoice.amountLamports} lamports).`,
    });
  }

  const rawAccountKeys = tx.transaction?.message?.accountKeys ?? [];
  const feePayerAddress = accountKeys?.[0];
  const involvedSet = new Set<string>();
  const WELL_KNOWN_SYSTEM_KEYS = new Set([
    "11111111111111111111111111111111",
    "ComputeBudget111111111111111111111111111111",
    "SysvarRent111111111111111111111111111111111",
    "SysvarC1ock11111111111111111111111111111111",
    "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
    invoice.recipientAddress,
  ]);
  for (const k of rawAccountKeys) {
    const pubkey = typeof k === "string" ? k : k?.pubkey;
    if (pubkey && !WELL_KNOWN_SYSTEM_KEYS.has(pubkey) && isValidSolanaAddress(pubkey)) {
      involvedSet.add(pubkey);
      if (involvedSet.size >= 32) break;
    }
  }

  return result("verified", cleanSig, {
    ...base,
    amountPaidLamports: paid,
    senderAddress: transfer.source,
    ...(feePayerAddress ? { feePayerAddress } : {}),
    involvedAddresses: Array.from(involvedSet),
    recipientAddress: invoice.recipientAddress,
  });
}
