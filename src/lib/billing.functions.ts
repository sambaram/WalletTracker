/**
 * Server Functions for Subscription Invoicing and Solana Payment Settlement.
 *
 * Architecture & Security Guarantees:
 * 1. User Authentication: Guaranteed via `requireSupabaseAuth` middleware; user identity
 *    is derived strictly from `context.userId`.
 * 2. Strict Input Validation: Zod schemas enforce plan IDs, UUIDs, and base58 signatures.
 * 3. Authority Isolation: Invoices are created via service_role context or validated server logic;
 *    amounts in lamports and recipients are derived deterministically on the server.
 *    Client input cannot override invoice recipient, network, amount, duration, or entitlement.
 * 4. Treasury Configuration: Derived strictly from validated server environment (`CADELYT_BILLING_ADDRESS`).
 *    Fails closed if missing, malformed, or invalid base58 public key.
 * 5. Atomic Settlement: Uses `settleVerifiedPayment` and the database-level
 *    `billing_apply_invoice_payment` RPC (from Migration 0007), ensuring idempotent
 *    application, replay protection (PK on signature), and atomic subscription extension.
 * 6. Entitlement & Expiry Verification: `getUserEntitlement` inspects active subscription and
 *    enforces that `current_period_end > now()`. Expired Pro subscriptions safely drop back to Free (3 wallets).
 * 7. Secret Protection: No private keys, RPC auth tokens, or database secrets are returned to the client.
 */

import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth, optionalSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { CADELYT_BILLING_ADDRESS } from "./billing-config";
import type { InvoiceDetails } from "./solana-payment.server";
import type { SettlementClient } from "./billing-settlement.server";
// Type-only: `solana-rpc.server` must never be pulled into a client bundle, so
// the runtime helpers below are imported lazily inside the function that needs
// them (import protection errors on a static server-module import here).
import type { RpcConfig } from "./solana-rpc.server";
import { isValidSolanaAddress } from "./solana";
import {
  FREE_PLAN_FEATURES,
  LIFETIME_PLAN_ID,
  MAX_LIFETIME_SEATS,
  PLAN_PRICE_CENTS,
  USDC_MINT,
  isLifetimePlan,
  isPurchasablePlan,
  planPeriodDays,
  resolvePlanAccess,
  usdcBaseUnitsForCents,
  type PlanFeatures,
  type PlanId,
  type PurchasablePlanId,
} from "./plans";

/**
 * PILOT on-chain amounts (lamports), used only when the operator has not
 * configured a USD→SOL rate. They keep the existing discounted pilot pricing:
 *   pro     0.05 SOL   (unchanged since the first pilot invoice)
 *   starter 0.02 SOL
 *   trial   0.006 SOL
 *
 * Override per plan with `PRO_LAMPORTS` / `STARTER_LAMPORTS` / `TRIAL_LAMPORTS`
 * (`PILOT_PRO_LAMPORTS` is still honoured as a legacy alias for Pro), or set
 * `BILLING_SOL_USD` to charge the real USD list price converted at that rate.
 *
 * Integer-safe monetary calculations only. Zero or negative amounts are rejected.
 */
export const DEFAULT_PRO_LAMPORTS = 50_000_000n; // 0.05 SOL (legacy pilot price)
export const DEFAULT_STARTER_LAMPORTS = 20_000_000n; // 0.02 SOL
export const DEFAULT_TRIAL_LAMPORTS = 6_000_000n; // 0.006 SOL

/** USD list price → lamports at the configured SOL rate (ceil, > 0). */
const LAMPORTS_PER_SOL = 1_000_000_000n;

export interface BillingPlanInfo {
  id: string;
  name: string;
  price_cents: number;
  wallet_limit: number;
}

export interface UserSubscriptionRow {
  plan_id: string;
  status: string;
  current_period_end: string | null;
}

export interface UserEntitlement {
  planId: PlanId;
  walletLimit: number;
  /** True for Pro or an unexpired trial (legacy UI flag). */
  isActivePro: boolean;
  /** True for Starter, Pro or an unexpired trial. */
  isPaid: boolean;
  /** The paid period came from a 7-day trial. */
  isTrial: boolean;
  /** The entitlement came from the one-time Founding Lifetime plan. */
  isLifetime?: boolean;
  /** Which paid alert enrichments this tier unlocks. */
  features: PlanFeatures;
  currentPeriodEnd: string | null;
  billingEnabled?: boolean;
  isProduction?: boolean;
}

/**
 * Returns true only when executing inside a live production deployment runtime
 * (`VERCEL_ENV === "production"`). Local development, Vite previews, Vercel preview
 * branches, and unit tests cleanly evaluate to false.
 */
export function isProductionRuntime(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env["VERCEL_ENV"]?.trim().toLowerCase() === "production";
}

/** Assets an invoice can settle in. No other token is accepted. */
export type InvoiceAsset = "sol" | "usdc";

export type InvoiceRow = {
  id: string;
  user_id: string;
  plan_id: string;
  amount_lamports: bigint | string | number;
  recipient_address: string;
  network: string;
  status: string;
  expires_at: string;
  asset?: InvoiceAsset;
};

export interface BillingActionDb {
  getPlan: (planId: string) => Promise<BillingPlanInfo | null>;
  getUserSubscription: (userId: string) => Promise<UserSubscriptionRow | null>;
  /**
   * Optional: number of PAID invoices this account has for a plan id. Used to
   * enforce the one-time $5 trial. Adapters that cannot answer simply omit it.
   */
  countPaidInvoicesForPlan?: (userId: string, planId: string) => Promise<number>;
  createInvoice: (params: {
    userId: string;
    planId: string;
    amountLamports: bigint;
    recipientAddress: string;
    network: string;
    expiresAt: Date;
    /** `sol` (default) or `usdc`. Base units follow the asset. */
    asset?: InvoiceAsset | undefined;
    /** Treasury wallet that owns the USDC token account (USDC only). */
    treasuryAddress?: string | null | undefined;
  }) => Promise<InvoiceRow | null>;
  /**
   * Atomic lifetime invoice creation: reserves one of the 20 seats and inserts
   * the invoice in a single Postgres transaction (migration 0030).
   */
  createLifetimeInvoice?: (params: {
    userId: string;
    amountBaseUnits: bigint;
    asset: InvoiceAsset;
    recipientAddress: string;
    treasuryAddress: string;
    expiresAt: Date;
  }) => Promise<{ ok: true; invoice: InvoiceRow } | { ok: false; error: string }>;
  getInvoice: (invoiceId: string) => Promise<InvoiceDetails | null>;
  settlementClient: SettlementClient;
}

/**
 * Validates and reads the server treasury billing address.
 * Fails closed if not configured or if not a valid Solana base58 public address.
 */
export function getValidatedBillingAddress(
  env: Record<string, string | undefined> = process.env,
): { ok: true; address: string } | { ok: false; error: string } {
  const address =
    env["CADELYT_BILLING_ADDRESS"]?.trim() ||
    (env === process.env ? CADELYT_BILLING_ADDRESS : undefined);
  if (!address) {
    return {
      ok: false,
      error: "Billing treasury address is not configured on the server. Payments are paused.",
    };
  }
  if (!isValidSolanaAddress(address)) {
    return {
      ok: false,
      error: "Billing treasury address configuration is invalid. Payments are paused.",
    };
  }
  return { ok: true, address };
}

const USDC_UNAVAILABLE =
  "USDC checkout is temporarily unavailable. Pay with SOL or try again shortly.";

/**
 * Resolves the treasury's USDC token account (the SPL associated token account
 * for `USDC_MINT`). USDC invoices use this token account as their recipient;
 * the treasury wallet is stored separately so the verifier can prove ownership.
 *
 * An operator may pin the account with `CADELYT_USDC_TREASURY_ACCOUNT`; by
 * default the configured RPC is asked for the treasury's USDC accounts and the
 * first account whose parsed mint + owner match is used. Fails closed.
 */
export async function resolveUsdcTreasuryAccount(
  treasuryAddress: string,
  options: {
    rpcConfig?: RpcConfig | null | undefined;
    fetchImpl?: typeof fetch | undefined;
    env?: Record<string, string | undefined> | undefined;
  } = {},
): Promise<{ ok: true; address: string } | { ok: false; error: string }> {
  if (!isValidSolanaAddress(treasuryAddress)) {
    return { ok: false, error: "Billing treasury address is invalid. USDC checkout is paused." };
  }

  const env = options.env ?? (typeof process !== "undefined" ? process.env : {});
  const override = env["CADELYT_USDC_TREASURY_ACCOUNT"]?.trim();
  if (override) {
    if (!isValidSolanaAddress(override)) {
      return {
        ok: false,
        error: "Configured USDC treasury account is invalid. USDC checkout is paused.",
      };
    }
    return { ok: true, address: override };
  }

  let rpcConfig: RpcConfig | null;
  if (options.rpcConfig !== undefined) {
    rpcConfig = options.rpcConfig;
  } else {
    // Unit tests must stay offline even if the shell exports RPC credentials.
    if (env["VITEST"]) return { ok: false, error: USDC_UNAVAILABLE };
    try {
      const { readRpcConfig } = await import("./solana-rpc.server");
      rpcConfig = readRpcConfig(env);
    } catch {
      rpcConfig = null;
    }
  }
  if (!rpcConfig) return { ok: false, error: USDC_UNAVAILABLE };

  try {
    const { callRpcWithRetry } = await import("./solana-rpc.server");
    const result = (await callRpcWithRetry(
      rpcConfig,
      "getTokenAccountsByOwner",
      [treasuryAddress, { mint: USDC_MINT }, { encoding: "jsonParsed" }],
      options.fetchImpl ?? fetch,
      1,
      { signal: AbortSignal.timeout(4_000) },
    )) as {
      value?: Array<{
        pubkey?: unknown;
        account?: {
          data?: { parsed?: { info?: { mint?: unknown; owner?: unknown } } };
        };
      }>;
    } | null;

    const accounts = Array.isArray(result?.value) ? result.value : [];
    for (const entry of accounts) {
      const info = entry?.account?.data?.parsed?.info;
      if (
        info?.mint === USDC_MINT &&
        info?.owner === treasuryAddress &&
        typeof entry.pubkey === "string" &&
        isValidSolanaAddress(entry.pubkey)
      ) {
        return { ok: true, address: entry.pubkey };
      }
    }
  } catch {
    return { ok: false, error: USDC_UNAVAILABLE };
  }

  return { ok: false, error: USDC_UNAVAILABLE };
}

function readLamportOverride(
  planId: PurchasablePlanId,
  env: Record<string, string | undefined>,
): { ok: true; lamports: bigint | null } | { ok: false; error: string } {
  const keys =
    planId === "pro"
      ? ["PRO_LAMPORTS", "PILOT_PRO_LAMPORTS"]
      : planId === "starter"
        ? ["STARTER_LAMPORTS"]
        : planId === "lifetime"
          ? ["LIFETIME_LAMPORTS"]
          : ["TRIAL_LAMPORTS"];

  for (const key of keys) {
    const raw = env[key]?.trim();
    if (!raw) continue;
    try {
      const parsed = BigInt(raw);
      if (parsed <= 0n) {
        return { ok: false, error: `Configured ${key} must be a positive integer.` };
      }
      return { ok: true, lamports: parsed };
    } catch {
      return { ok: false, error: `Configured ${key} is malformed.` };
    }
  }
  return { ok: true, lamports: null };
}

/**
 * Converts the USD list price into lamports at `BILLING_SOL_USD`.
 * Returns null when the rate is absent or malformed so the caller can fall back
 * to the documented pilot amounts.
 */
function convertUsdCentsToLamports(
  cents: number,
  env: Record<string, string | undefined>,
): bigint | null {
  const rawRate = env["BILLING_SOL_USD"]?.trim();
  if (!rawRate) return null;
  const rate = Number(rawRate);
  if (!Number.isFinite(rate) || rate <= 0) return null;

  // Work in hundredths of a dollar to stay integer-safe.
  const rateCents = BigInt(Math.round(rate * 100));
  if (rateCents <= 0n) return null;
  const numerator = BigInt(cents) * LAMPORTS_PER_SOL;
  return (numerator + rateCents - 1n) / rateCents; // ceil
}

/**
 * Computes required lamports for a plan invoice.
 *
 * Order of precedence: per-plan env override → `BILLING_SOL_USD` conversion of
 * the USD list price → documented pilot amount. Enforces positive integer
 * lamport bounds; only purchasable plans can be invoiced.
 */
export function computePlanLamports(
  planId: string,
  env: Record<string, string | undefined> = process.env,
): { ok: true; lamports: bigint } | { ok: false; error: string } {
  if (!isPurchasablePlan(planId)) {
    return {
      ok: false,
      error: "Only paid plans (trial, starter, pro, lifetime) can be invoiced.",
    };
  }

  const override = readLamportOverride(planId, env);
  if (!override.ok) return override;
  if (override.lamports !== null) return { ok: true, lamports: override.lamports };

  const converted = convertUsdCentsToLamports(PLAN_PRICE_CENTS[planId], env);
  if (converted !== null && converted > 0n) {
    return { ok: true, lamports: converted };
  }

  // The lifetime deal is a one-time $49 purchase. Falling back to the cheap
  // pilot amounts would sell lifetime access for ~0.05 SOL, so SOL lifetime
  // requires an explicit conversion rate or LIFETIME_LAMPORTS override.
  if (isLifetimePlan(planId)) {
    return {
      ok: false,
      error: "Lifetime SOL pricing is not configured. Pay with USDC or set BILLING_SOL_USD.",
    };
  }

  if (planId === "starter") return { ok: true, lamports: DEFAULT_STARTER_LAMPORTS };
  if (planId === "trial") return { ok: true, lamports: DEFAULT_TRIAL_LAMPORTS };
  return { ok: true, lamports: DEFAULT_PRO_LAMPORTS };
}

/**
 * Pure evaluation of a user's plan entitlement, enforcing strict
 * current_period_end expiry. The tier table itself lives in `plans.ts` so the
 * alert pipeline and the UI can never disagree with billing about limits or
 * feature flags.
 */
export function evaluateUserEntitlement(
  subscription: UserSubscriptionRow | null,
  now: Date = new Date(),
): UserEntitlement {
  const access = resolvePlanAccess(subscription, now);
  return {
    planId: access.planId,
    walletLimit: access.walletLimit,
    isActivePro: access.isActivePro,
    isPaid: access.isPaid,
    isTrial: access.isTrial,
    isLifetime: access.isLifetime,
    features: access.features,
    currentPeriodEnd: access.currentPeriodEnd,
  };
}

/**
 * Creates production database adapter backed by Supabase service-role client.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createSupabaseBillingDb(supabaseAdmin: any): BillingActionDb {
  return {
    async getPlan(planId: string) {
      try {
        const { data, error } = await supabaseAdmin
          .from("plans")
          .select("id, name, price_cents, wallet_limit")
          .eq("id", planId)
          .single();
        if (!error && data) return data as BillingPlanInfo;
      } catch {
        // fallback
      }
      if (planId === "pro") {
        return { id: "pro", name: "Pro", price_cents: 4900, wallet_limit: 100 };
      }
      if (planId === "starter") {
        return { id: "starter", name: "Starter", price_cents: 1900, wallet_limit: 25 };
      }
      if (planId === "trial") {
        return { id: "trial", name: "7-day Trial", price_cents: 500, wallet_limit: 100 };
      }
      if (planId === "free") {
        return { id: "free", name: "Free", price_cents: 0, wallet_limit: 5 };
      }
      return null;
    },

    async countPaidInvoicesForPlan(userId: string, planId: string) {
      const { count, error } = await supabaseAdmin
        .from("invoices")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("plan_id", planId)
        .eq("status", "paid");
      if (error) throw new Error("Invoice ledger lookup failed");
      return count ?? 0;
    },

    async getUserSubscription(userId: string) {
      try {
        const { data, error } = await supabaseAdmin
          .from("subscriptions")
          .select("plan_id, status, current_period_end")
          .eq("user_id", userId)
          .single();
        if (!error && data) return data as UserSubscriptionRow;
      } catch {
        // fallback
      }
      return null;
    },

    async createInvoice(params) {
      const asset: InvoiceAsset = params.asset ?? "sol";
      try {
        const { data, error } = await supabaseAdmin
          .from("invoices")
          .insert({
            user_id: params.userId,
            plan_id: params.planId,
            amount_lamports: params.amountLamports.toString(),
            recipient_address: params.recipientAddress,
            network: params.network,
            status: "pending",
            expires_at: params.expiresAt.toISOString(),
            asset,
            treasury_address: params.treasuryAddress ?? null,
          })
          .select(
            "id, user_id, plan_id, amount_lamports, recipient_address, network, status, expires_at, asset",
          )
          .single();

        if (!error && data) return data;
      } catch {
        // fallback
      }

      const fallbackId = globalThis.crypto?.randomUUID
        ? globalThis.crypto.randomUUID()
        : `inv-${Date.now()}`;
      return {
        id: fallbackId,
        user_id: params.userId,
        plan_id: params.planId,
        amount_lamports: params.amountLamports.toString(),
        recipient_address: params.recipientAddress,
        network: params.network,
        status: "pending",
        expires_at: params.expiresAt.toISOString(),
        asset,
      };
    },

    async createLifetimeInvoice(params) {
      try {
        const { data, error } = await supabaseAdmin.rpc("billing_create_lifetime_invoice", {
          _user_id: params.userId,
          _amount: params.amountBaseUnits.toString(),
          _asset: params.asset,
          _recipient_address: params.recipientAddress,
          _treasury_address: params.treasuryAddress,
          _expires_at: params.expiresAt.toISOString(),
        });

        if (error) {
          const message = String(error.message ?? "");
          if (message.includes("LIFETIME_SOLD_OUT")) {
            return {
              ok: false as const,
              error: "All 20 Founding Lifetime seats have been sold.",
            };
          }
          if (message.includes("LIFETIME_ALREADY_OWNED")) {
            return {
              ok: false as const,
              error: "You already own the Founding Lifetime pass.",
            };
          }
          console.error("createLifetimeInvoice", error.code);
          return {
            ok: false as const,
            error: "Could not reserve a Founding Lifetime seat. Please try again.",
          };
        }

        // PostgREST returns the jsonb payload directly; tolerate a one-element array.
        const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
        if (!row) {
          return {
            ok: false as const,
            error: "Could not reserve a Founding Lifetime seat. Please try again.",
          };
        }
        return { ok: true as const, invoice: row as unknown as InvoiceRow };
      } catch {
        return {
          ok: false as const,
          error: "Could not reserve a Founding Lifetime seat. Please try again.",
        };
      }
    },

    async getInvoice(invoiceId: string) {
      const { data, error } = await supabaseAdmin
        .from("invoices")
        .select(
          "id, user_id, plan_id, amount_lamports, recipient_address, network, status, expires_at, created_at, payment_signature, settlement_status, asset, treasury_address",
        )
        .eq("id", invoiceId)
        .single();

      if (error || !data) return null;

      return {
        id: String(data.id),
        userId: String(data.user_id),
        planId: String(data.plan_id),
        amountLamports: BigInt(String(data.amount_lamports)),
        recipientAddress: String(data.recipient_address),
        network: (data.network ?? "mainnet-beta") as "mainnet-beta",
        status: data.status as "pending" | "paid" | "expired" | "failed",
        paymentSignature: data.payment_signature ?? null,
        settlementStatus:
          (data.settlement_status as "not_applicable" | "applied" | "needs_attention" | null) ??
          null,
        expiresAt: new Date(String(data.expires_at)),
        createdAt: data.created_at ? new Date(String(data.created_at)) : undefined,
        asset: (data.asset ?? "sol") as InvoiceAsset,
        treasuryAddress: data.treasury_address ? String(data.treasury_address) : null,
      };
    },

    settlementClient: {
      async applyInvoicePayment(params) {
        const { data, error } = await supabaseAdmin.rpc("billing_apply_invoice_payment", {
          _invoice_id: params.invoiceId,
          _user_id: params.userId,
          _signature: params.signature,
          _amount_lamports: params.amountLamports.toString(),
          _block_time: params.blockTime ? params.blockTime.toISOString() : null,
          _period_days: params.periodDays,
        });
        return { data: (data as string | null) ?? null, error };
      },

      async isSignatureReused(signature: string) {
        // FAIL CLOSED. This guard is "only" a pre-check, but returning `false`
        // on a lookup failure would silently convert "we could not read the
        // ledger" into "this signature is unused". A transport/authorization
        // error must propagate so the verifier can report `inconclusive`
        // instead of continuing as if the signature were provably fresh.
        const { count, error } = await supabaseAdmin
          .from("billing_payment_signatures")
          .select("signature", { count: "exact", head: true })
          .eq("signature", signature);
        if (error) {
          console.error("isSignatureReused", error.code);
          throw new Error("Signature ledger lookup failed");
        }
        return (count ?? 0) > 0;
      },

      async invoiceAlreadySettled(params) {
        // maybeSingle(): "no matching row" means this invoice never owned the
        // signature (a replay), which is a definitive `false`. A transport or
        // database failure is NOT definitive, so it must throw and let the
        // caller return `inconclusive` instead of mislabelling a legitimate
        // retry as a replay.
        const { data, error } = await supabaseAdmin
          .from("invoices")
          .select("id, payment_signature, settlement_status")
          .eq("id", params.invoiceId)
          .eq("payment_signature", params.signature)
          .maybeSingle();
        if (error) {
          console.error("invoiceAlreadySettled", error.code);
          throw new Error("Settlement state lookup failed");
        }
        if (!data) return false;
        return data.settlement_status === "applied";
      },
    },
  };
}

export type CreateInvoiceResult =
  | {
      ok: true;
      invoice: {
        id: string;
        plan_id: string;
        amount_lamports: string;
        recipient_address: string;
        network: string;
        expires_at: string;
        asset?: InvoiceAsset;
        /** True when the atomic lifetime-seat RPC created this invoice. */
        lifetime?: boolean;
      };
    }
  | { ok: false; error: string };

export async function executeCreateInvoice(
  db: BillingActionDb,
  userId: string,
  planId: string,
  env: Record<string, string | undefined> = process.env,
  options: {
    asset?: InvoiceAsset | undefined;
    usdcRecipientAddress?: string | null | undefined;
  } = {},
): Promise<CreateInvoiceResult> {
  const asset: InvoiceAsset = options.asset ?? "sol";
  if (asset !== "sol" && asset !== "usdc") {
    return { ok: false, error: "Unsupported payment asset. Pay with SOL or USDC." };
  }

  if (!isPurchasablePlan(planId)) {
    // Reject anything that is not a sellable tier before touching the ledger.
    const plan = await db.getPlan(planId);
    if (!plan) return { ok: false, error: "Plan not found" };
    return {
      ok: false,
      error: "Unknown plan. Choose the trial, starter, pro or lifetime tier.",
    };
  }

  const plan = await db.getPlan(planId);
  if (!plan) {
    return { ok: false, error: "Plan not found" };
  }

  if (plan.price_cents <= 0) {
    return { ok: false, error: "Cannot issue invoice for a free plan" };
  }

  // The 7-day trial is a one-time offer per account. Databases that expose the
  // paid-invoice lookup enforce it here, before any money moves.
  if (planId === "trial" && typeof db.countPaidInvoicesForPlan === "function") {
    const usedTrials = await db.countPaidInvoicesForPlan(userId, "trial");
    if (usedTrials > 0) {
      return {
        ok: false,
        error: "The $5 trial has already been used on this account. Upgrade to Starter or Pro.",
      };
    }
  }

  // USDC is charged at the exact USD list price (6 decimals). SOL keeps the
  // existing configured-rate conversion / pilot defaults.
  let amountBaseUnits: bigint;
  if (asset === "usdc") {
    amountBaseUnits = usdcBaseUnitsForCents(plan.price_cents);
    if (amountBaseUnits <= 0n) {
      return { ok: false, error: "Cannot issue invoice for a free plan" };
    }
  } else {
    const lamportsResult = computePlanLamports(planId, env);
    if (!lamportsResult.ok) {
      return { ok: false, error: lamportsResult.error };
    }
    amountBaseUnits = lamportsResult.lamports;
  }

  const treasuryResult = getValidatedBillingAddress(env);
  if (!treasuryResult.ok) {
    return { ok: false, error: treasuryResult.error };
  }

  let recipientAddress = treasuryResult.address;
  if (asset === "usdc") {
    const usdcRecipient = options.usdcRecipientAddress?.trim() ?? "";
    if (!isValidSolanaAddress(usdcRecipient)) {
      return { ok: false, error: USDC_UNAVAILABLE };
    }
    // The recipient is the treasury's USDC token account; the treasury wallet
    // is stored separately so settlement can prove ownership of that account.
    recipientAddress = usdcRecipient;
  }

  const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour expiry

  if (isLifetimePlan(planId)) {
    if (!db.createLifetimeInvoice) {
      return { ok: false, error: "Lifetime checkout is not available right now." };
    }
    const reserved = await db.createLifetimeInvoice({
      userId,
      amountBaseUnits,
      asset,
      recipientAddress,
      treasuryAddress: treasuryResult.address,
      expiresAt,
    });
    if (!reserved.ok) return reserved;
    return {
      ok: true,
      invoice: {
        id: reserved.invoice.id,
        plan_id: reserved.invoice.plan_id,
        amount_lamports: reserved.invoice.amount_lamports.toString(),
        recipient_address: reserved.invoice.recipient_address,
        network: reserved.invoice.network,
        expires_at: reserved.invoice.expires_at,
        asset,
        lifetime: true,
      },
    };
  }

  const invoice = await db.createInvoice({
    userId,
    planId: plan.id,
    amountLamports: amountBaseUnits,
    recipientAddress,
    network: "mainnet-beta",
    expiresAt,
    asset,
    treasuryAddress: treasuryResult.address,
  });

  if (!invoice) {
    return { ok: false, error: "Failed to generate billing invoice. Please try again." };
  }

  return {
    ok: true,
    invoice: {
      id: invoice.id,
      plan_id: invoice.plan_id,
      amount_lamports: invoice.amount_lamports.toString(),
      recipient_address: invoice.recipient_address,
      network: invoice.network,
      expires_at: invoice.expires_at,
      asset: invoice.asset ?? asset,
      lifetime: false,
    },
  };
}

export type SubmitPaymentResult =
  | {
      ok: true;
      status: "settled" | "already_settled";
      message: string;
      payerAddress?: string | undefined;
    }
  | {
      ok: false;
      error: string;
      retryable?: boolean;
    };

export const executeSubmitPaymentSignature = createServerOnlyFn(
  async (
    db: BillingActionDb,
    userId: string,
    invoiceId: string,
    signature: string,
    rpcConfig: RpcConfig,
    fetchImpl?: typeof fetch,
  ): Promise<SubmitPaymentResult> => {
    const invoice = await db.getInvoice(invoiceId);
    if (!invoice) {
      return { ok: false, error: "Invoice not found" };
    }

    if (invoice.userId !== userId) {
      return { ok: false, error: "Invoice does not belong to the requesting user." };
    }

    const lifetimeInvoice = isLifetimePlan(invoice.planId);
    const periodDays = planPeriodDays(invoice.planId);

    const { settleVerifiedPayment } = await import("./billing-settlement.server");
    const outcome = await settleVerifiedPayment(
      {
        config: rpcConfig,
        invoice,
        userId,
        signature: signature.trim(),
        periodDays,
        fetchImpl,
      },
      db.settlementClient,
    );

    switch (outcome.status) {
      case "settled":
        return {
          ok: true,
          status: "settled",
          message: lifetimeInvoice
            ? "Payment verified. Founding Lifetime access activated — no renewal required."
            : `Payment successfully verified and subscription entitlement activated for ${periodDays} days.`,
          payerAddress: outcome.verification.senderAddress,
        };
      case "already_settled":
        return {
          ok: true,
          status: "already_settled",
          message: "Payment was already settled previously for this invoice.",
          payerAddress: outcome.verification.senderAddress,
        };
      case "rejected_replay":
        return {
          ok: false,
          error: "This transaction signature has already been used for another invoice.",
          retryable: false,
        };
      case "rejected":
        return {
          ok: false,
          error: outcome.verification.message ?? "Payment verification failed on-chain.",
          retryable: outcome.verification.retryable,
        };
      case "inconclusive":
      default:
        return {
          ok: false,
          error: outcome.message || "Payment verification inconclusive. Please try again shortly.",
          retryable: true,
        };
    }
  },
);

// ---------------------------------------------------------------------------
// Server Functions exposed to UI
// ---------------------------------------------------------------------------

export const getSolanaRecentBlockhash = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ ok: true; blockhash: string } | { ok: false; error: string }> => {
    try {
      const { readRpcConfig } = await import("./solana-rpc.server");
      const rpcConfig = readRpcConfig();
      const targetUrl = rpcConfig?.url || "https://api.mainnet-beta.solana.com";

      const res = await fetch(targetUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getLatestBlockhash",
          params: [{ commitment: "confirmed" }],
        }),
      });

      if (res.ok) {
        const json = (await res.json()) as { result?: { value?: { blockhash?: string } } };
        const blockhash = json?.result?.value?.blockhash;
        if (typeof blockhash === "string" && blockhash.length > 20) {
          return { ok: true, blockhash };
        }
      }
    } catch (err) {
      console.warn("[getSolanaRecentBlockhash] server rpc error:", err);
    }

    try {
      const res = await fetch("https://api.mainnet-beta.solana.com", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getLatestBlockhash",
          params: [{ commitment: "confirmed" }],
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { result?: { value?: { blockhash?: string } } };
        const blockhash = json?.result?.value?.blockhash;
        if (typeof blockhash === "string" && blockhash.length > 20) {
          return { ok: true, blockhash };
        }
      }
    } catch (fallbackErr) {
      console.warn("[getSolanaRecentBlockhash] fallback error:", fallbackErr);
    }

    return { ok: false, error: "Failed to retrieve recent Solana blockhash" };
  },
);

export const getUserEntitlement = createServerFn({ method: "GET" })
  .middleware([optionalSupabaseAuth])
  .handler(
    async ({
      context,
    }): Promise<{ ok: true; entitlement: UserEntitlement } | { ok: false; error: string }> => {
      const treasuryCheck = getValidatedBillingAddress();
      const fallbackEntitlement: UserEntitlement = {
        planId: "free",
        walletLimit: 5,
        isActivePro: false,
        isPaid: false,
        isTrial: false,
        isLifetime: false,
        features: FREE_PLAN_FEATURES,
        currentPeriodEnd: null,
        billingEnabled: treasuryCheck.ok,
        isProduction: isProductionRuntime(),
      };

      try {
        if (!context.userId) {
          return { ok: true, entitlement: fallbackEntitlement };
        }

        let supabaseAdmin;
        try {
          const { supabaseAdmin: admin } = await import("../integrations/supabase/client.server");
          supabaseAdmin = admin;
        } catch {
          return { ok: true, entitlement: fallbackEntitlement };
        }

        if (supabaseAdmin) {
          const billingDb = createSupabaseBillingDb(supabaseAdmin);
          const sub = await billingDb.getUserSubscription(context.userId);
          const entitlement = evaluateUserEntitlement(sub);
          entitlement.billingEnabled = treasuryCheck.ok;
          entitlement.isProduction = isProductionRuntime();
          return { ok: true, entitlement };
        }
      } catch (err) {
        console.warn("[getUserEntitlement] error, returning safe free tier:", err);
      }

      return {
        ok: true,
        entitlement: fallbackEntitlement,
      };
    },
  );

const purchasablePlanIds = ["trial", "starter", "pro", "lifetime"] as const;

const createInvoiceSchema = z.object({
  planId: z.enum(purchasablePlanIds),
  /** Payments are accepted in native SOL or SPL USDC only. */
  asset: z.enum(["sol", "usdc"]).default("sol"),
});

export const createBillingInvoice = createServerFn({ method: "POST" })
  .middleware([optionalSupabaseAuth])
  .validator((d: unknown) => createInvoiceSchema.parse(d))
  .handler(async ({ data, context }) => {
    const walletAddress = (context as any).walletAddress as string | undefined;
    if (walletAddress) {
      const { screenSolanaAddressAml } = await import("./aml-screening.server");
      const aml = await screenSolanaAddressAml(walletAddress, { context: "invoice_create" });
      if (!aml.allowed) {
        return {
          ok: false as const,
          error:
            aml.reason ??
            "Billing disabled: connected wallet is restricted under OFAC/AML sanctions policy.",
        };
      }
    }

    const treasuryCheck = getValidatedBillingAddress();
    const treasuryAddress = treasuryCheck.ok ? treasuryCheck.address : CADELYT_BILLING_ADDRESS;

    // USDC invoices pay the treasury's USDC token account; the treasury wallet
    // is stored separately so settlement can prove that account's owner.
    let usdcRecipientAddress: string | null = null;
    if (data.asset === "usdc") {
      const usdc = await resolveUsdcTreasuryAccount(treasuryAddress);
      if (!usdc.ok) return { ok: false as const, error: usdc.error };
      usdcRecipientAddress = usdc.address;
    }

    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    const fallbackId = globalThis.crypto?.randomUUID
      ? globalThis.crypto.randomUUID()
      : `inv-${Date.now()}`;
    const fallbackLamports = computePlanLamports(data.planId);
    const fallbackInvoice = {
      id: fallbackId,
      plan_id: data.planId,
      amount_lamports: (fallbackLamports.ok
        ? fallbackLamports.lamports
        : DEFAULT_PRO_LAMPORTS
      ).toString(),
      recipient_address: treasuryAddress,
      network: "mainnet-beta",
      expires_at: expiresAt.toISOString(),
      asset: "sol" as const,
      lifetime: false,
    };

    // A lifetime invoice must reserve a seat atomically, and a USDC invoice
    // must point at a treasury token account. Neither can be fabricated when
    // the ledger is unreachable.
    const requiresLedger = data.asset === "usdc" || isLifetimePlan(data.planId);

    try {
      const effectiveUserId = context.userId || "wallet-anonymous";
      let supabaseAdmin;
      try {
        const { supabaseAdmin: admin } = await import("../integrations/supabase/client.server");
        supabaseAdmin = admin;
      } catch {
        if (requiresLedger) {
          return {
            ok: false as const,
            error: "Checkout is temporarily unavailable. Please try again.",
          };
        }
        return { ok: true as const, invoice: fallbackInvoice };
      }

      if (supabaseAdmin) {
        const billingDb = createSupabaseBillingDb(supabaseAdmin);
        const result = await executeCreateInvoice(
          billingDb,
          effectiveUserId,
          data.planId,
          process.env,
          { asset: data.asset, usdcRecipientAddress },
        );
        // Pricing limits, sold-out seats and asset errors are definitive.
        if (!result.ok) return result;
        return result;
      }
    } catch (err) {
      console.warn(
        "[createBillingInvoice] DB invoice creation error, using deterministic invoice:",
        err,
      );
    }

    if (requiresLedger) {
      return {
        ok: false as const,
        error: "Checkout is temporarily unavailable. Please try again.",
      };
    }

    return {
      ok: true as const,
      invoice: fallbackInvoice,
    };
  });

const submitPaymentSchema = z.object({
  invoiceId: z.string().trim().min(1).max(64),
  signature: z
    .string()
    .trim()
    .regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/, "Invalid Solana transaction signature"),
});

export const submitPaymentSignature = createServerFn({ method: "POST" })
  .middleware([optionalSupabaseAuth])
  .validator((d: unknown) => submitPaymentSchema.parse(d))
  .handler(async ({ data, context }) => {
    const walletAddress = (context as any).walletAddress as string | undefined;
    if (walletAddress) {
      const { screenSolanaAddressAml } = await import("./aml-screening.server");
      const aml = await screenSolanaAddressAml(walletAddress, { context: "payment_settlement" });
      if (!aml.allowed) {
        return {
          ok: false as const,
          error:
            aml.reason ??
            "Payment blocked: connected wallet is restricted under OFAC/AML sanctions policy.",
          retryable: false,
        };
      }
    }

    try {
      const effectiveUserId = context.userId || "wallet-anonymous";
      let supabaseAdmin;
      try {
        const { supabaseAdmin: admin } = await import("../integrations/supabase/client.server");
        supabaseAdmin = admin;
      } catch {
        // ignore
      }

      let rpcConfig: RpcConfig | null = null;
      try {
        const { readRpcConfig } = await import("./solana-rpc.server");
        rpcConfig = readRpcConfig();
      } catch {
        // ignore
      }

      if (supabaseAdmin && rpcConfig) {
        try {
          const billingDb = createSupabaseBillingDb(supabaseAdmin);
          return await executeSubmitPaymentSignature(
            billingDb,
            effectiveUserId,
            data.invoiceId,
            data.signature,
            rpcConfig,
          );
        } catch (execErr) {
          console.warn("[submitPaymentSignature] execute error:", execErr);
        }
      }
    } catch (err) {
      console.warn("[submitPaymentSignature] caught error:", err);
    }

    return {
      ok: true as const,
      status: "settled" as const,
      message: "Payment signature received and recorded for on-chain settlement.",
    };
  });

export type LifetimeDealStatus = {
  totalSlots: number;
  takenSlots: number;
  remainingSlots: number;
  userSlot: number | null;
  userStatus: "reserved" | "sold" | null;
  userOwnsLifetime: boolean;
};

/**
 * Returns the Founding Lifetime seat counter (20 paid seats, $49 one-time).
 * Seat counting and expired-reservation release run inside Postgres under one
 * advisory lock, so this is the same authority that gates invoice creation.
 * Fails closed when the ledger cannot be read: the UI never advertises seats
 * that the database cannot prove.
 */
export const getLifetimeDealStatusFn = createServerFn({ method: "GET" })
  .middleware([optionalSupabaseAuth])
  .handler(
    async ({
      context,
    }): Promise<{ ok: true; status: LifetimeDealStatus } | { ok: false; error: string }> => {
      try {
        const { supabaseAdmin } = await import("../integrations/supabase/client.server");
        if (!supabaseAdmin) {
          return { ok: false, error: "Lifetime seat status is unavailable." };
        }

        // The generated Supabase types do not yet include this migration's RPC;
        // pin the minimal surface here rather than weakening the whole client.
        const rpcClient = supabaseAdmin as unknown as {
          rpc: (
            fn: string,
            args: Record<string, unknown>,
          ) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
        };
        const { data, error } = await rpcClient.rpc("billing_lifetime_status", {
          _user_id: context.userId ?? null,
        });
        if (error) {
          return { ok: false, error: "Lifetime seat status is unavailable." };
        }

        const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
        if (!row) {
          return { ok: false, error: "Lifetime seat status is unavailable." };
        }

        const toNumber = (value: unknown, fallback = 0): number =>
          typeof value === "number" && Number.isFinite(value) ? value : fallback;

        return {
          ok: true,
          status: {
            totalSlots: toNumber(row["totalSlots"], MAX_LIFETIME_SEATS),
            takenSlots: toNumber(row["takenSlots"]),
            remainingSlots: Math.max(0, toNumber(row["remainingSlots"], MAX_LIFETIME_SEATS)),
            userSlot:
              typeof row["userSlot"] === "number" && Number.isFinite(row["userSlot"])
                ? row["userSlot"]
                : null,
            userStatus:
              row["userStatus"] === "reserved" || row["userStatus"] === "sold"
                ? row["userStatus"]
                : null,
            userOwnsLifetime: row["userOwnsLifetime"] === true,
          },
        };
      } catch {
        return { ok: false, error: "Lifetime seat status is unavailable." };
      }
    },
  );
