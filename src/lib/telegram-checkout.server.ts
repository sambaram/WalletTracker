/**
 * CADELYT — native Telegram checkout (server-only).
 *
 * The strategy's third pillar: a trader should never have to open a browser to
 * upgrade. The bot creates a real invoice through the existing billing ledger,
 * shows the exact USDC amount and treasury token account in-chat, and then
 * watches the treasury for a matching transfer.
 *
 * MONEY SAFETY:
 *  - This module never grants entitlement. The only grant path is
 *    `executeSubmitPaymentSignature` → `billing_apply_invoice_payment`, which
 *    re-verifies recipient, asset, amount, timing, replay and invoice state.
 *  - Scanning only *proposes* a signature; a wrong proposal is rejected by the
 *    same verifier the web checkout uses.
 *  - Sessions are service-role only; a chat can only read its own session and
 *    only the linked account can settle it.
 */

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  createSupabaseBillingDb,
  executeCreateInvoice,
  executeSubmitPaymentSignature,
  getValidatedBillingAddress,
  resolveUsdcTreasuryAccount,
} from "./billing.functions";
import { PLAN_NAMES, isPurchasablePlan } from "./plans";
import { resolveUserPlanAccess } from "./plan-entitlement.server";
import {
  getSignaturesForAddress,
  getTransaction,
  readRpcConfig,
  type RpcConfig,
  type SignatureInfo,
} from "./solana-rpc.server";
import {
  EXPIRY_GRACE_MS,
  REQUIRED_COMMITMENT,
  findNativeSolTransferTo,
  findUsdcTransferCheckedTo,
} from "./solana-payment.server";
import { sendTelegramMessage } from "./telegram.server";

/** Plans sold from inside chat. Lifetime stays a web-only deal. */
export const TELEGRAM_CHECKOUT_PLAN_IDS = ["trial", "starter", "pro"] as const;
export type TelegramCheckoutPlanId = (typeof TELEGRAM_CHECKOUT_PLAN_IDS)[number];

export const TELEGRAM_CHECKOUT_MAX_SCAN_SIGNATURES = 25;
export const TELEGRAM_CHECKOUT_MAX_SETTLE_ATTEMPTS = 5;
export const TELEGRAM_CHECKOUT_POLL_LIMIT = 20;
const USDC_BASE_UNITS = 1_000_000n;

export type TelegramCheckoutSession = {
  invoice_id: string;
  chat_id: string;
  user_id: string;
  plan_id: string;
  asset: "sol" | "usdc";
  amount_base_units: string | number;
  recipient_address: string;
  status: "pending" | "paid" | "expired" | "failed";
  created_at: string;
  expires_at: string;
};

type CheckoutQuery = PromiseLike<{
  data: TelegramCheckoutSession[] | null;
  error: unknown;
}> & {
  eq: (column: string, value: unknown) => CheckoutQuery;
  maybeSingle: () => PromiseLike<{ data: TelegramCheckoutSession | null; error: unknown }>;
};

type CheckoutClient = {
  from: (table: "telegram_checkout_sessions") => {
    select: (columns: string) => CheckoutQuery;
    insert: (row: Record<string, unknown>) => PromiseLike<{ error: unknown }>;
    update: (patch: Record<string, unknown>) => {
      eq: (column: string, value: unknown) => PromiseLike<{ error: unknown }>;
    };
  };
};

function asCheckoutDb(client: unknown): CheckoutClient {
  return client as CheckoutClient;
}

export function isTelegramCheckoutPlanId(value: unknown): value is TelegramCheckoutPlanId {
  return (
    typeof value === "string" && (TELEGRAM_CHECKOUT_PLAN_IDS as readonly string[]).includes(value)
  );
}

function planLabel(planId: string): string {
  return isPurchasablePlan(planId) ? PLAN_NAMES[planId] : planId;
}

/**
 * 19_000_000n -> "19.00"; 19_000_042n -> "19.000042". Exact integer math, no
 * floats. Micro-USDC order tags stay visible so the payer can send the tagged
 * amount that identifies their invoice.
 */
export function formatUsdcBaseUnits(raw: string | number | bigint): string {
  let value: bigint;
  try {
    value = typeof raw === "bigint" ? raw : BigInt(String(raw).trim());
  } catch {
    return "0.00";
  }
  if (value < 0n) value = 0n;
  const whole = value / USDC_BASE_UNITS;
  const fraction = value % USDC_BASE_UNITS;
  if (fraction % 10_000n === 0n) {
    const cents = fraction / 10_000n;
    return `${whole}.${cents.toString().padStart(2, "0")}`;
  }
  return `${whole}.${fraction.toString().padStart(6, "0")}`;
}

function formatExpiry(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "soon";
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${hours}:${minutes} UTC`;
}

export function formatTelegramCheckoutMessage(input: {
  planId: string;
  amountBaseUnits: string | number;
  recipientAddress: string;
  expiresAt: string;
}): string {
  return [
    `💎 <b>CADELYT ${planLabel(input.planId)}</b>`,
    "",
    `Send exactly <b>${formatUsdcBaseUnits(input.amountBaseUnits)} USDC</b> on Solana to:`,
    `<code>${input.recipientAddress}</code>`,
    "",
    "Those trailing decimals are your unique order tag. The bot watches this treasury, matches your transfer to this order and unlocks the plan automatically, usually within seconds.",
    "",
    `Expires ${formatExpiry(input.expiresAt)}. If it does not unlock within a minute, tap “I've paid — verify”.`,
  ].join("\n");
}

export function formatTelegramCheckoutPaid(planId: string): string {
  return [
    `✅ <b>Payment confirmed — ${planLabel(planId)} is active</b>`,
    "",
    "Your wallet limit, filters and alert enrichments are upgraded in this same account.",
    "Use /wallets to see the new cap, or /filters to tune the feed.",
  ].join("\n");
}

export function formatTelegramCheckoutExpired(): string {
  return [
    "⌛ <b>That invoice expired</b>",
    "",
    "No payment was detected in time. Create a fresh one from /menu → Upgrade Plan; unused invoices never charge anything.",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

export async function loadTelegramCheckoutSession(
  invoiceId: string,
  client: unknown = supabaseAdmin,
): Promise<TelegramCheckoutSession | null> {
  if (!/^[0-9a-f-]{36}$/i.test(invoiceId)) return null;
  try {
    const db = asCheckoutDb(client);
    const { data, error } = await db
      .from("telegram_checkout_sessions")
      .select("*")
      .eq("invoice_id", invoiceId)
      .maybeSingle();
    if (error || !data) return null;
    return data as TelegramCheckoutSession;
  } catch {
    return null;
  }
}

/** Every pending session regardless of expiry; used for tag allocation. */
export async function loadPendingTelegramCheckoutSessions(
  client: unknown = supabaseAdmin,
): Promise<TelegramCheckoutSession[]> {
  try {
    const db = asCheckoutDb(client);
    const { data, error } = await db
      .from("telegram_checkout_sessions")
      .select("*")
      .eq("status", "pending");
    return error || !Array.isArray(data) ? [] : data;
  } catch {
    return [];
  }
}

/**
 * A 1..9999 micro-USDC tag that makes the payable amount unique among open
 * invoices, so a treasury transfer can be attributed to exactly one order. The
 * extra cost is at most $0.009999; the invoice itself is still for list price
 * and settlement accepts any amount at or above it.
 */
export function pickOrderTag(
  invoiceId: string,
  takenAmounts: ReadonlySet<string>,
  baseUnits: bigint,
): number {
  const hex = invoiceId.replace(/[^0-9a-f]/gi, "").slice(-4) || "1";
  let tag = (Number.parseInt(hex, 16) % 9999) + 1;
  for (let attempt = 0; attempt < 9999; attempt += 1) {
    if (!takenAmounts.has(String(baseUnits + BigInt(tag)))) return tag;
    tag = (tag % 9999) + 1;
  }
  return tag;
}

export async function findOpenTelegramCheckoutForUser(
  userId: string,
  client: unknown = supabaseAdmin,
  now: Date = new Date(),
): Promise<TelegramCheckoutSession | null> {
  try {
    const db = asCheckoutDb(client);
    const { data, error } = await db
      .from("telegram_checkout_sessions")
      .select("*")
      .eq("user_id", userId)
      .eq("status", "pending");
    if (error || !Array.isArray(data)) return null;
    return data.find((row) => new Date(row.expires_at).getTime() > now.getTime()) ?? null;
  } catch {
    return null;
  }
}

async function markSessionStatus(
  invoiceId: string,
  status: TelegramCheckoutSession["status"],
  client: unknown = supabaseAdmin,
): Promise<boolean> {
  try {
    const db = asCheckoutDb(client);
    const { error } = await db
      .from("telegram_checkout_sessions")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("invoice_id", invoiceId);
    return !error;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Session creation (invoice through the existing ledger)
// ---------------------------------------------------------------------------

export type CreateTelegramCheckoutResult =
  | {
      ok: true;
      session: TelegramCheckoutSession;
      reused: boolean;
    }
  | { ok: false; error: string };

export async function createTelegramCheckoutSession(input: {
  userId: string;
  chatId: string;
  planId: string;
  client?: unknown;
  now?: Date;
}): Promise<CreateTelegramCheckoutResult> {
  const userId = typeof input.userId === "string" ? input.userId.trim() : "";
  const chatId = typeof input.chatId === "string" ? input.chatId.trim() : "";
  if (!userId || !/^-?[0-9]{1,20}$/.test(chatId)) {
    return { ok: false, error: "This chat cannot start a checkout." };
  }
  if (!isTelegramCheckoutPlanId(input.planId)) {
    return { ok: false, error: "Choose the trial, Starter or Pro plan." };
  }

  // Never sell a plan the account already holds: a Pro/lifetime/trial user
  // tapping Pro again, or a Starter user tapping Starter, must not pay twice.
  // Starter -> Pro is the one legitimate in-chat upgrade.
  try {
    const access = await resolveUserPlanAccess(userId);
    const alreadyCovered =
      access.isLifetime ||
      access.isActivePro ||
      (access.planId === "starter" && input.planId !== "pro");
    if (access.isPaid && alreadyCovered) {
      return {
        ok: false,
        error: `Your ${access.planId === "pro" ? "Pro" : access.planId === "starter" ? "Starter" : "current"} plan already covers this. Use /menu → Upgrade only when you want to move up a tier.`,
      };
    }
  } catch {
    // Entitlement lookup is best-effort; invoice creation re-checks trial use.
  }

  // One open invoice per account: repeated taps reuse the same address and
  // amount instead of littering the ledger with dozens of payable invoices.
  const open = await findOpenTelegramCheckoutForUser(
    userId,
    input.client ?? supabaseAdmin,
    input.now ?? new Date(),
  );
  if (open) return { ok: true, session: open, reused: true };

  const treasury = getValidatedBillingAddress();
  if (!treasury.ok) {
    return { ok: false, error: "Checkout is temporarily unavailable." };
  }
  const usdc = await resolveUsdcTreasuryAccount(treasury.address);
  if (!usdc.ok) {
    return { ok: false, error: "USDC checkout is temporarily unavailable. Try the web checkout." };
  }

  try {
    const client = input.client ?? supabaseAdmin;
    const billingDb = createSupabaseBillingDb(supabaseAdmin);
    const [invoice, pending] = await Promise.all([
      executeCreateInvoice(billingDb, userId, input.planId, process.env, {
        asset: "usdc",
        usdcRecipientAddress: usdc.address,
      }),
      loadPendingTelegramCheckoutSessions(client),
    ]);
    if (!invoice.ok) return { ok: false, error: invoice.error };

    // Unique micro-USDC order tag: two $19 invoices no longer share an amount,
    // so a treasury transfer can only be attributed to one of them.
    const baseUnits = BigInt(invoice.invoice.amount_lamports);
    const taken = new Set(pending.map((row) => String(row.amount_base_units)));
    const amountWithTag = baseUnits + BigInt(pickOrderTag(invoice.invoice.id, taken, baseUnits));

    const row = {
      invoice_id: invoice.invoice.id,
      chat_id: chatId,
      user_id: userId,
      plan_id: invoice.invoice.plan_id,
      asset: "usdc" as const,
      amount_base_units: String(amountWithTag),
      recipient_address: invoice.invoice.recipient_address,
      status: "pending" as const,
      created_at: new Date().toISOString(),
      expires_at: invoice.invoice.expires_at,
      updated_at: new Date().toISOString(),
    };
    const db = asCheckoutDb(client);
    const { error } = await db.from("telegram_checkout_sessions").insert(row);
    if (error) {
      return { ok: false, error: "Could not open the checkout. Please try again." };
    }
    return { ok: true, session: row as TelegramCheckoutSession, reused: false };
  } catch {
    return { ok: false, error: "Checkout is temporarily unavailable. Please try again." };
  }
}

// ---------------------------------------------------------------------------
// On-chain matching
// ---------------------------------------------------------------------------

function expectedUnits(session: TelegramCheckoutSession): bigint {
  try {
    return BigInt(String(session.amount_base_units));
  } catch {
    return 0n;
  }
}

/**
 * Scans recent treasury signatures and returns signatures whose transfer to the
 * invoice recipient is at least the invoice amount inside the invoice window.
 * Nothing here settles anything; the caller hands each candidate to the
 * authoritative settlement verifier.
 */
export async function findCandidateSignaturesForSession(input: {
  session: TelegramCheckoutSession;
  rpcConfig: RpcConfig;
  fetchImpl?: typeof fetch;
  signatures?: SignatureInfo[] | null;
}): Promise<string[]> {
  const { session, rpcConfig } = input;
  const fetchImpl = input.fetchImpl ?? fetch;
  const expected = expectedUnits(session);
  if (expected <= 0n) return [];

  let signatures = input.signatures ?? null;
  if (!signatures) {
    try {
      signatures = await getSignaturesForAddress(
        rpcConfig,
        session.recipient_address,
        TELEGRAM_CHECKOUT_MAX_SCAN_SIGNATURES,
        fetchImpl,
      );
    } catch {
      return [];
    }
  }

  const createdMs = new Date(session.created_at).getTime();
  const expiresMs = new Date(session.expires_at).getTime();
  const candidates: string[] = [];

  for (const info of signatures) {
    if (candidates.length >= TELEGRAM_CHECKOUT_MAX_SETTLE_ATTEMPTS) break;
    if (info.err) continue;
    const blockTime = typeof info.blockTime === "number" ? info.blockTime : null;
    if (blockTime === null) continue;
    const txMs = blockTime * 1000;
    if (Number.isFinite(createdMs) && txMs < createdMs - EXPIRY_GRACE_MS) continue;
    if (Number.isFinite(expiresMs) && txMs > expiresMs + EXPIRY_GRACE_MS) continue;

    let tx;
    try {
      tx = await getTransaction(rpcConfig, info.signature, fetchImpl, {
        commitment: REQUIRED_COMMITMENT,
      });
    } catch {
      continue;
    }
    if (!tx?.meta || tx.meta.err !== null) continue;

    if (session.asset === "usdc") {
      const finding = findUsdcTransferCheckedTo(tx, session.recipient_address);
      if (finding.kind === "ok" && finding.amountBaseUnits >= expected) {
        candidates.push(info.signature);
      }
    } else {
      const finding = findNativeSolTransferTo(tx, session.recipient_address);
      if (finding.kind === "ok" && finding.amountLamports >= expected) {
        candidates.push(info.signature);
      }
    }
  }

  return candidates;
}

export type TelegramCheckoutVerification =
  | {
      ok: true;
      status: "settled" | "already_settled";
      signature: string;
      session: TelegramCheckoutSession;
    }
  | {
      ok: false;
      status: "not_found" | "expired" | "rejected" | "unavailable";
      error: string;
      retryable: boolean;
    };

/**
 * Candidate signatures -> authoritative settlement. The session is marked
 * `paid` only after the settlement ledger confirms it.
 */
export async function verifyTelegramCheckout(input: {
  invoiceId: string;
  chatId: string;
  userId: string;
  rpcConfig?: RpcConfig | null;
  fetchImpl?: typeof fetch;
  signatures?: SignatureInfo[] | null;
  client?: unknown;
  now?: Date;
}): Promise<TelegramCheckoutVerification> {
  const client = input.client ?? supabaseAdmin;
  const session = await loadTelegramCheckoutSession(input.invoiceId, client);
  if (!session) {
    return { ok: false, status: "not_found", error: "Invoice not found.", retryable: false };
  }
  if (session.chat_id !== input.chatId || session.user_id !== input.userId) {
    return {
      ok: false,
      status: "not_found",
      error: "That invoice belongs to another account.",
      retryable: false,
    };
  }
  if (session.status === "paid") {
    return {
      ok: true,
      status: "already_settled",
      signature: "",
      session,
    };
  }
  if (session.status === "expired") {
    return { ok: false, status: "expired", error: "Invoice expired.", retryable: false };
  }
  if (session.status === "failed") {
    return {
      ok: false,
      status: "rejected",
      error: "This checkout needs support. Contact support with your transaction signature.",
      retryable: false,
    };
  }

  const now = input.now ?? new Date();
  if (new Date(session.expires_at).getTime() <= now.getTime()) {
    await markSessionStatus(session.invoice_id, "expired", client);
    return { ok: false, status: "expired", error: "Invoice expired.", retryable: false };
  }

  let rpcConfig = input.rpcConfig ?? null;
  if (!rpcConfig) {
    try {
      rpcConfig = readRpcConfig();
    } catch {
      rpcConfig = null;
    }
  }
  if (!rpcConfig) {
    return {
      ok: false,
      status: "unavailable",
      error: "The payment network is unavailable. Try again shortly.",
      retryable: true,
    };
  }

  const candidates = await findCandidateSignaturesForSession({
    session,
    rpcConfig,
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
    ...(input.signatures ? { signatures: input.signatures } : {}),
  });
  if (candidates.length === 0) {
    return {
      ok: false,
      status: "not_found",
      error: "No matching payment found yet.",
      retryable: true,
    };
  }

  const billingDb = createSupabaseBillingDb(supabaseAdmin);
  let lastError = "Payment could not be verified yet.";
  let anyRetryable = false;
  for (const signature of candidates) {
    const result = await executeSubmitPaymentSignature(
      billingDb,
      session.user_id,
      session.invoice_id,
      signature,
      rpcConfig,
      input.fetchImpl,
    );
    if (result.ok) {
      await markSessionStatus(session.invoice_id, "paid", client);
      return {
        ok: true,
        status: result.status,
        signature,
        session: { ...session, status: "paid" },
      };
    }
    lastError = result.error;
    if (result.retryable) anyRetryable = true;
  }

  // Only a set of purely terminal rejections (replay, wrong asset, malformed
  // transfer) closes the session; a transient RPC failure stays retryable.
  if (!anyRetryable) {
    await markSessionStatus(session.invoice_id, "failed", client);
    return { ok: false, status: "rejected", error: lastError, retryable: false };
  }
  return { ok: false, status: "rejected", error: lastError, retryable: true };
}

// ---------------------------------------------------------------------------
// Background poller (Fly daemon)
// ---------------------------------------------------------------------------

export type TelegramCheckoutPollSummary = {
  checked: number;
  settled: number;
  expired: number;
  errors: number;
};

/**
 * Settles pending Telegram invoices and notifies each chat. Called on a timer by
 * the long-polling daemon; safe to call concurrently because settlement itself
 * is idempotent and replay-protected.
 */
export async function processPendingTelegramCheckouts(
  input: {
    client?: unknown;
    botToken?: string | null;
    rpcConfig?: RpcConfig | null;
    fetchImpl?: typeof fetch;
    limit?: number;
    now?: Date;
  } = {},
): Promise<TelegramCheckoutPollSummary> {
  const summary: TelegramCheckoutPollSummary = {
    checked: 0,
    settled: 0,
    expired: 0,
    errors: 0,
  };
  const client = input.client ?? supabaseAdmin;
  const botToken = input.botToken?.trim() || process.env["TELEGRAM_BOT_TOKEN"]?.trim() || null;

  let pending: TelegramCheckoutSession[] = [];
  try {
    const db = asCheckoutDb(client);
    const { data, error } = await db
      .from("telegram_checkout_sessions")
      .select("*")
      .eq("status", "pending");
    if (error || !Array.isArray(data)) return summary;
    pending = data.slice(
      0,
      Math.max(1, Math.min(input.limit ?? TELEGRAM_CHECKOUT_POLL_LIMIT, 100)),
    );
  } catch {
    return summary;
  }

  let rpcConfig = input.rpcConfig ?? null;
  if (!rpcConfig) {
    try {
      rpcConfig = readRpcConfig();
    } catch {
      rpcConfig = null;
    }
  }

  const signatureCache = new Map<string, SignatureInfo[]>();
  const now = input.now ?? new Date();

  for (const session of pending) {
    summary.checked += 1;
    if (new Date(session.expires_at).getTime() <= now.getTime()) {
      await markSessionStatus(session.invoice_id, "expired", client);
      summary.expired += 1;
      if (botToken) {
        await sendTelegramMessage(
          formatTelegramCheckoutExpired(),
          { botToken, chatId: session.chat_id, timeoutMs: 8000 },
          input.fetchImpl ?? fetch,
          { parse_mode: "HTML", disable_web_page_preview: true },
        );
      }
      continue;
    }

    if (!rpcConfig) {
      summary.errors += 1;
      continue;
    }

    let signatures = signatureCache.get(session.recipient_address) ?? null;
    if (!signatures) {
      try {
        signatures = await getSignaturesForAddress(
          rpcConfig,
          session.recipient_address,
          TELEGRAM_CHECKOUT_MAX_SCAN_SIGNATURES,
          input.fetchImpl ?? fetch,
        );
        signatureCache.set(session.recipient_address, signatures);
      } catch {
        summary.errors += 1;
        continue;
      }
    }

    const result = await verifyTelegramCheckout({
      invoiceId: session.invoice_id,
      chatId: session.chat_id,
      userId: session.user_id,
      rpcConfig,
      signatures,
      client,
      now,
      ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
    });

    if (result.ok) {
      summary.settled += 1;
      if (botToken) {
        await sendTelegramMessage(
          formatTelegramCheckoutPaid(result.session.plan_id),
          { botToken, chatId: session.chat_id, timeoutMs: 8000 },
          input.fetchImpl ?? fetch,
          { parse_mode: "HTML", disable_web_page_preview: true },
        );
      }
    } else if (result.status === "expired") {
      summary.expired += 1;
    } else if (result.status === "rejected" && !result.retryable) {
      summary.errors += 1;
      if (botToken) {
        await sendTelegramMessage(
          "⚠️ <b>Payment found, but this order could not be applied</b>\n\nThe transfer may already belong to another invoice. Contact support with your transaction signature and we will credit it manually.",
          { botToken, chatId: session.chat_id, timeoutMs: 8000 },
          input.fetchImpl ?? fetch,
          { parse_mode: "HTML", disable_web_page_preview: true },
        );
      }
    } else if (result.status !== "not_found") {
      summary.errors += 1;
    }
  }

  return summary;
}
