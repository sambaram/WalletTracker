/**
 * Server-side billing settlement.
 *
 * Turns a *verified* on-chain payment into a subscription entitlement.
 *
 * The point of this module is that the database, not application memory, owns
 * the security invariants:
 *
 *   - a signature can be allocated to at most one invoice
 *     (`billing_payment_signatures.signature` PRIMARY KEY);
 *   - "invoice paid" + "entitlement extended" happen in one transaction
 *     (`public.billing_apply_invoice_payment`, migration 0007);
 *   - the invoice row is locked while settling, so concurrent requests
 *     serialise and the loser observes `already_applied` or a replay error;
 *   - ownership, state, network, expiry and amount are re-checked inside the
 *     transaction, so a stale or forged row cannot be settled.
 *
 * SECURITY: server-only. The settlement RPC requires the service-role key; it is
 * never callable by `anon` or `authenticated` (see 0007 grants).
 *
 * NOT ENABLED: no server function wires this up, and real-money collection is
 * out of scope for this pass. This module is exercised only by unit tests with
 * an injected fake client and makes no network calls of its own.
 */

import {
  verifySolanaPayment,
  type InvoiceDetails,
  type VerificationResult,
} from "./solana-payment.server";
import type { RpcConfig } from "./solana-rpc.server";
import { screenPaymentTxMultiFactor } from "./aml-screening.server";

/** SQLSTATEs raised deliberately by `billing_apply_invoice_payment`. */
export const BILLING_SQLSTATE = {
  NOT_FOUND_OR_FOREIGN: "P0001",
  NOT_PAYABLE: "P0002",
  SIGNATURE_REUSED: "P0003",
  EXPIRED: "P0004",
} as const;

export type SettlementOutcome =
  | { status: "settled"; verification: VerificationResult }
  | { status: "already_settled"; verification: VerificationResult }
  | { status: "rejected"; verification: VerificationResult }
  | { status: "rejected_replay"; verification: VerificationResult }
  | { status: "inconclusive"; verification: VerificationResult; message: string };

/**
 * The minimal database surface settlement needs. The real implementation wraps
 * `supabase.rpc("billing_apply_invoice_payment", ...)` with the service-role
 * client; tests inject a fake.
 */
export interface SettlementClient {
  /**
   * Atomically allocate the signature, mark the invoice paid and extend the
   * subscription. Must be a single transaction (see 0007).
   */
  applyInvoicePayment: (params: {
    invoiceId: string;
    userId: string;
    signature: string;
    amountLamports: bigint;
    blockTime: Date | null;
    periodDays: number;
    payerAddress?: string | undefined;
  }) => Promise<{
    data: string | null;
    error: { code?: string | undefined; message?: string } | null;
  }>;
  /** Non-authoritative pre-check used to short-circuit obvious replays. */
  isSignatureReused: (signature: string) => Promise<boolean>;
  /**
   * True only when *this* invoice already owns *this* signature. Needed so a
   * retry can be reported as an idempotent success without ever claiming that a
   * signature owned by a different invoice belongs to this one.
   */
  invoiceAlreadySettled: (params: { invoiceId: string; signature: string }) => Promise<boolean>;
}

export type SettlePaymentParams = {
  config: RpcConfig;
  /** Invoice as read from the database — never from the client. */
  invoice: InvoiceDetails;
  /** Verified identity from the auth middleware. */
  userId: string;
  signature: string;
  periodDays?: number | undefined;
  fetchImpl?: typeof fetch | undefined;
  /** Optional injectable AML screener; defaults to 2-layer OFAC + Scorechain screening. */
  amlScreener?: ((address: string) => Promise<{ allowed: boolean; reason?: string | undefined }>) | undefined;
};

const DEFAULT_PERIOD_DAYS = 30;

export function mismatchResult(signature: string): VerificationResult {
  return {
    status: "invoice_mismatch",
    signature,
    retryable: false,
    message: "Invoice does not belong to the requesting user.",
  };
}

/**
 * Verifies and settles one payment.
 *
 * Nothing is written until the chain evidence is `verified`, and a non-`verified`
 * result never mutates the database.
 */
export async function settleVerifiedPayment(
  params: SettlePaymentParams,
  client: SettlementClient,
): Promise<SettlementOutcome> {
  const { config, invoice, userId, signature } = params;
  const periodDays = params.periodDays ?? DEFAULT_PERIOD_DAYS;

  // Authorization: the invoice must belong to the authenticated user. This is
  // re-checked inside the transaction; here it avoids any work (including RPC
  // calls) on a cross-user attempt.
  if (invoice.userId !== userId) {
    return { status: "rejected", verification: mismatchResult(signature) };
  }

  // Idempotent retry of an invoice that settlement already completed.
  //
  // The verifier refuses a `paid` invoice before it reaches the database RPC
  // (by design: a paid invoice must never be settled twice). Without this
  // branch, resubmitting the same signature after a lost response would be
  // reported as a failure even though the payment was accepted. Only the exact
  // signature recorded on THIS invoice is eligible, and the settlement ledger
  // is still consulted authoritatively. Any other signature falls through to
  // the verifier, which returns `invoice_not_payable`.
  const cleanSignature = typeof signature === "string" ? signature.trim() : "";
  if (
    invoice.status === "paid" &&
    typeof invoice.paymentSignature === "string" &&
    invoice.paymentSignature === cleanSignature
  ) {
    try {
      const settledAlready = await client.invoiceAlreadySettled({
        invoiceId: invoice.id,
        signature: cleanSignature,
      });
      if (settledAlready) {
        return {
          status: "already_settled",
          verification: {
            status: "already_used",
            signature: cleanSignature,
            retryable: false,
            message: "Payment was already settled for this invoice.",
          },
        };
      }
    } catch {
      return {
        status: "inconclusive",
        verification: {
          status: "already_used",
          signature: cleanSignature,
          retryable: false,
          message: "Settlement state could not be determined; retry later.",
        },
        message: "Settlement state could not be determined; retry later.",
      };
    }
  }

  const verification = await verifySolanaPayment(
    config,
    invoice,
    signature,
    params.fetchImpl ?? fetch,
    client.isSignatureReused,
  );

  // `already_used` means the signature is already in the ledger. Resolve whether
  // it belongs to THIS invoice before attempting settlement.
  //
  // WHY WE CANNOT DEFER TO THE SQL RPC: migration 0007 checks underpayment
  // (`_amount_lamports < invoice.amount_lamports`) BEFORE allocating the
  // signature. The verifier short-circuits a replay pre-check before fetching
  // the transaction, so `amountPaidLamports` is absent here. A cross-invoice
  // replay would therefore reach the RPC with 0 lamports and surface as P0002
  // ("underpaid") instead of P0003 ("signature already used"). Classifying it
  // here keeps replay detection authoritative and avoids a zero-amount write.
  if (verification.status === "already_used") {
    try {
      const ownInvoice = await client.invoiceAlreadySettled({
        invoiceId: invoice.id,
        signature: verification.signature,
      });
      return ownInvoice
        ? { status: "already_settled", verification }
        : { status: "rejected_replay", verification };
    } catch {
      // Ownership of the signature cannot be proven. Retry rather than
      // falsely accepting or falsely rejecting a legitimate retry.
      return {
        status: "inconclusive",
        verification,
        message: "Settlement state could not be determined; retry later.",
      };
    }
  }

  if (verification.status !== "verified") {
    return { status: "rejected", verification };
  }

  // Multi-factor AML screening: sender, fee payer, co-signers, + 1-hop upstream SOL funder trace
  if (verification.senderAddress) {
    const amlMulti = await screenPaymentTxMultiFactor({
      senderAddress: verification.senderAddress,
      feePayerAddress: verification.feePayerAddress,
      involvedAddresses: verification.involvedAddresses,
      rpcConfig: params.config,
      fetchImpl: params.fetchImpl,
      ...(params.amlScreener ? { amlScreener: params.amlScreener } : {}),
    });
    if (!amlMulti.allowed) {
      return {
        status: "rejected",
        verification: {
          ...verification,
          status: "sanctioned_payer",
          retryable: false,
          message:
            amlMulti.screeningResult?.reason ??
            "Payment blocked: sender or upstream funding source is restricted under OFAC/AML sanctions compliance.",
        },
      };
    }
  }

  const blockTime =
    typeof verification.blockTime === "number" ? new Date(verification.blockTime * 1000) : null;

  let settled: Awaited<ReturnType<SettlementClient["applyInvoicePayment"]>>;
  try {
    settled = await client.applyInvoicePayment({
      invoiceId: invoice.id,
      userId,
      signature: verification.signature,
      amountLamports: verification.amountPaidLamports ?? 0n,
      blockTime,
      periodDays,
      payerAddress: verification.senderAddress,
    });
  } catch {
    // The settlement RPC is a single transaction, so a transport failure could
    // not have committed entitlement. Surface it as retryable, never success.
    return {
      status: "inconclusive",
      verification,
      message: "Settlement could not be recorded; retry later.",
    };
  }

  const { data, error } = settled;

  if (error) {
    switch (error.code) {
      case BILLING_SQLSTATE.SIGNATURE_REUSED: {
        // A retry of this same invoice is an idempotent success; a signature
        // owned by any *other* invoice is a replay and is refused.
        try {
          const ownInvoice = await client.invoiceAlreadySettled({
            invoiceId: invoice.id,
            signature: verification.signature,
          });
          return ownInvoice
            ? { status: "already_settled", verification }
            : { status: "rejected_replay", verification };
        } catch {
          // Ownership of the signature cannot be proven. Retrying is safe:
          // the database PK and invoice row still enforce single settlement.
          return {
            status: "inconclusive",
            verification,
            message: "Settlement state could not be determined; retry later.",
          };
        }
      }
      case BILLING_SQLSTATE.NOT_FOUND_OR_FOREIGN:
        return {
          status: "rejected",
          verification: {
            ...verification,
            status: "invoice_mismatch",
            retryable: false,
            message: "Invoice not found or does not belong to the requesting user.",
          },
        };
      case BILLING_SQLSTATE.NOT_PAYABLE:
        return {
          status: "rejected",
          verification: {
            ...verification,
            status: "invoice_not_payable",
            retryable: false,
            message: "Invoice is not in a payable status or payment amount was insufficient.",
          },
        };
      case BILLING_SQLSTATE.EXPIRED:
        return {
          status: "rejected",
          verification: {
            ...verification,
            status: "invoice_expired",
            retryable: false,
            message: "Invoice has expired. Please generate a new invoice.",
          },
        };
      default:
        // Unknown database failure: the RPC is a single transaction, so nothing
        // was committed. Retryable, never an acceptance.
        return {
          status: "inconclusive",
          verification,
          message: "Settlement could not be recorded; retry later.",
        };
    }
  }

  if (data === "already_applied") return { status: "already_settled", verification };
  return { status: "settled", verification };
}
