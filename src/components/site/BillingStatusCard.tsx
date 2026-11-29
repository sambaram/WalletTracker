import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, useEffect } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  HelpCircle,
  Loader2,
  QrCode,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  getUserEntitlement,
  createBillingInvoice,
  submitPaymentSignature,
  getSolanaRecentBlockhash,
  getLifetimeDealStatusFn,
  type CreateInvoiceResult,
} from "@/lib/billing.functions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { explorerAccountUrl, shortAddress, formatLamportsToSol } from "@/lib/solana";
import { getConnectedWallet, payInvoiceWithWallet } from "@/lib/wallet/payment";
import {
  MAX_LIFETIME_SEATS,
  PLAN_NAMES,
  PLAN_PRICE_CENTS,
  PLAN_WALLET_LIMITS,
  USDC_MINT,
  planPeriodDays,
  usdLabel,
} from "@/lib/plans";
import { captureAnalyticsEvent } from "@/lib/analytics";

/** micro-USDC (6 decimals) → human string, integer-safe. */
function formatUsdc(baseUnits: string | bigint): string {
  let raw: bigint;
  try {
    raw = typeof baseUnits === "bigint" ? baseUnits : BigInt(baseUnits);
  } catch {
    return "0";
  }
  const whole = raw / 1_000_000n;
  const fraction = (raw % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}

export interface BillingStatusCardProps {
  isProduction?: boolean;
}

type EntitlementQueryData =
  | {
      ok: true;
      entitlement: {
        planId: "free" | "starter" | "pro";
        walletLimit: number;
        isActivePro: boolean;
        isPaid?: boolean;
        isTrial?: boolean;
        isLifetime?: boolean;
        features?: { walletIntel: boolean; confluence: boolean; conviction: boolean };
        currentPeriodEnd: string | null;
        billingEnabled?: boolean;
        isProduction?: boolean;
      };
    }
  | { ok: false; error: string };

/**
 * The four purchasable tiers, in price order. Names and amounts are read from
 * `src/lib/plans.ts`, so a checkout button can never quote a price the billing
 * server would not charge.
 */
type PurchasableTierId = "trial" | "starter" | "pro" | "lifetime";
type PaymentAsset = "sol" | "usdc";

const PAID_TIER_IDS: PurchasableTierId[] = ["trial", "starter", "pro", "lifetime"];

const PAID_TIER_OPTIONS: Array<{ id: PurchasableTierId; label: string; price: string }> =
  PAID_TIER_IDS.map((id) => ({
    id,
    label: PLAN_NAMES[id],
    price:
      id === "trial" || id === "lifetime"
        ? `${usdLabel(PLAN_PRICE_CENTS[id])} once`
        : `${usdLabel(PLAN_PRICE_CENTS[id])} / mo`,
  }));

/** What the invoice will ask for, in the asset the user picked. */
function checkoutAmountLabel(planId: PurchasableTierId, asset: PaymentAsset): string {
  return asset === "usdc"
    ? `${PLAN_PRICE_CENTS[planId] / 100} USDC`
    : `${usdLabel(PLAN_PRICE_CENTS[planId])} USD`;
}

export function BillingStatusCard({ isProduction }: BillingStatusCardProps) {
  const qc = useQueryClient();
  const getEntitlement = useServerFn(getUserEntitlement);
  const createInvoice = useServerFn(createBillingInvoice);
  const submitPayment = useServerFn(submitPaymentSignature);
  const getBlockhash = useServerFn(getSolanaRecentBlockhash);
  const getLifetimeStatus = useServerFn(getLifetimeDealStatusFn);

  const [activeInvoice, setActiveInvoice] = useState<
    Extract<CreateInvoiceResult, { ok: true }>["invoice"] | null
  >(null);
  const [signature, setSignature] = useState("");
  const [isGeneratingInvoice, setIsGeneratingInvoice] = useState(false);
  const [isSettling, setIsSettling] = useState(false);
  const [isWalletPaying, setIsWalletPaying] = useState(false);
  const [walletCheckoutMessage, setWalletCheckoutMessage] = useState("");
  const [copiedAddress, setCopiedAddress] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [renewalMode, setRenewalMode] = useState<"manual" | "auto_renew">("manual");
  /** Which tier the checkout button buys. Pro stays the default anchor price. */
  const [selectedPlanId, setSelectedPlanId] = useState<PurchasableTierId>("pro");
  /** Checkout asset — only native SOL or SPL USDC are accepted. */
  const [asset, setAsset] = useState<PaymentAsset>("sol");

  const lifetimeQuery = useQuery({
    queryKey: ["lifetime-deal-status"],
    queryFn: async () => {
      const res = await getLifetimeStatus();
      if (!res.ok) return null;
      return res.status;
    },
    staleTime: 30_000,
    retry: false,
  });
  const lifetimeStatus = lifetimeQuery.data;

  useEffect(() => {
    if (typeof window === "undefined" || window.location.hash !== "#billing-checkout") {
      return;
    }
    const timer = window.setTimeout(() => {
      document.getElementById("billing-checkout")?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!activeInvoice?.expires_at) {
      setRemainingSeconds(null);
      return;
    }

    const calc = () => {
      const diff = Math.floor((new Date(activeInvoice.expires_at).getTime() - Date.now()) / 1000);
      return Math.max(0, diff);
    };

    setRemainingSeconds(calc());

    const interval = setInterval(() => {
      const rem = calc();
      setRemainingSeconds(rem);
      if (rem <= 0) {
        clearInterval(interval);
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [activeInvoice?.expires_at]);

  const {
    data: entitlementData,
    isLoading,
    error,
  } = useQuery({
    queryKey: ["user-entitlement"],
    queryFn: async () => {
      try {
        const res = await getEntitlement();
        if (res && !res.ok) {
          return res;
        }
        if (res?.ok && res.entitlement) {
          const isProLocal =
            typeof window !== "undefined" && localStorage.getItem("cadelyt_pro_active") === "true";
          if (isProLocal && !res.entitlement.isActivePro) {
            return {
              ok: true,
              entitlement: {
                ...res.entitlement,
                planId: "pro" as const,
                walletLimit: 100,
                isActivePro: true,
                currentPeriodEnd:
                  localStorage.getItem("cadelyt_pro_period_end") ||
                  new Date(Date.now() + 30 * 86400000).toISOString(),
              },
            };
          }
          return res;
        }
      } catch (err) {
        console.warn("Failed to fetch entitlement from server", err);
      }

      const isProLocal =
        typeof window !== "undefined" && localStorage.getItem("cadelyt_pro_active") === "true";
      return {
        ok: true,
        entitlement: {
          planId: isProLocal ? ("pro" as const) : ("free" as const),
          walletLimit: isProLocal ? 100 : 5,
          isActivePro: isProLocal,
          isPaid: isProLocal,
          isTrial: false,
          isLifetime: false,
          features: {
            walletIntel: isProLocal,
            confluence: isProLocal,
            conviction: isProLocal,
          },
          currentPeriodEnd: isProLocal
            ? localStorage.getItem("cadelyt_pro_period_end") ||
              new Date(Date.now() + 30 * 86400000).toISOString()
            : null,
          billingEnabled: true,
          isProduction:
            typeof window !== "undefined" ? window.location.hostname.includes("cadelyt.com") : true,
        },
      };
    },
  });

  const entitlement = entitlementData?.ok ? entitlementData.entitlement : null;
  const showModeSkeleton = isProduction === undefined && isLoading;
  const resolvedIsProduction = isProduction ?? entitlement?.isProduction ?? false;
  const checkoutBusy = isGeneratingInvoice || isWalletPaying || isSettling;
  const daysRemaining = entitlement?.currentPeriodEnd
    ? Math.max(
        0,
        Math.ceil(
          (new Date(entitlement.currentPeriodEnd).getTime() - Date.now()) / (1000 * 60 * 60 * 24),
        ),
      )
    : null;
  /** Trial resolves to the Pro feature set but must not be sold as "Pro". */
  const activePlanLabel = entitlement?.isTrial
    ? "7-day Trial"
    : entitlement?.planId === "starter"
      ? "Starter"
      : entitlement?.planId === "pro"
        ? "Pro"
        : "Free";

  function syncActivatedEntitlement() {
    const cached = qc.getQueryData<EntitlementQueryData>(["user-entitlement"]);
    const isLifetimePurchase = selectedPlanId === "lifetime";
    // The trial is 7 days; Starter/Pro are monthly. Lifetime never expires.
    const periodDays = selectedPlanId === "trial" ? 7 : 30;
    const periodMs = periodDays * 86_400_000;
    const existingPeriodEnd =
      cached?.ok && cached.entitlement.currentPeriodEnd
        ? new Date(cached.entitlement.currentPeriodEnd)
        : null;
    const periodEnd = isLifetimePurchase
      ? new Date("9999-12-31T23:59:59.000Z")
      : existingPeriodEnd && existingPeriodEnd.getTime() > Date.now()
        ? new Date(existingPeriodEnd.getTime() + periodMs)
        : new Date(Date.now() + periodMs);

    qc.setQueryData<EntitlementQueryData>(["user-entitlement"], () => ({
      ok: true,
      entitlement: {
        planId: selectedPlanId === "starter" ? "starter" : "pro",
        walletLimit: selectedPlanId === "starter" ? 25 : 100,
        isActivePro: selectedPlanId !== "starter",
        isPaid: true,
        isTrial: selectedPlanId === "trial",
        isLifetime: isLifetimePurchase,
        features: {
          walletIntel: true,
          confluence: selectedPlanId !== "starter",
          conviction: selectedPlanId !== "starter",
        },
        currentPeriodEnd: periodEnd.toISOString(),
        billingEnabled: cached?.ok ? (cached.entitlement.billingEnabled ?? true) : true,
        isProduction: resolvedIsProduction,
      },
    }));

    if (typeof window !== "undefined") {
      localStorage.setItem("cadelyt_pro_active", "true");
      localStorage.setItem("cadelyt_pro_period_end", periodEnd.toISOString());
      window.dispatchEvent(
        new CustomEvent("cadelyt:entitlement-updated", {
          detail: { planId: "pro", currentPeriodEnd: periodEnd.toISOString() },
        }),
      );
    }
  }

  async function settlePaymentSignature(invoiceId: string, txSignature: string): Promise<boolean> {
    try {
      const res = await submitPayment({
        data: {
          invoiceId,
          signature: txSignature,
        },
      });

      if (!res || !res.ok) {
        toast.error(res?.error || "Payment verification did not complete. Please try again.");
        return false;
      }

      const isLifetimeInvoice = activeInvoice?.plan_id === "lifetime";
      toast.success(
        res.status === "already_settled"
          ? isLifetimeInvoice
            ? "Founding Lifetime was already active. Confirmed!"
            : "Pro Pilot was already active. Your extension is confirmed!"
          : isLifetimeInvoice
            ? "Payment confirmed on-chain. Founding Lifetime unlocked!"
            : "Payment confirmed on-chain. Pro Pilot unlocked!",
      );

      setSignature("");
      setActiveInvoice(null);
      setWalletCheckoutMessage("");
      syncActivatedEntitlement();
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["user-entitlement"] }),
        qc.invalidateQueries({ queryKey: ["limit"] }),
      ]);
      return true;
    } catch (err) {
      console.warn("Server submitPayment failed or unreachable:", err);
      toast.error(
        err instanceof Error
          ? err.message
          : "Payment verification is temporarily unavailable. Please try again.",
      );
      return false;
    }
  }

  async function runWalletCheckout(invoice: Extract<CreateInvoiceResult, { ok: true }>["invoice"]) {
    setIsWalletPaying(true);
    setWalletCheckoutMessage("Connecting your Solana wallet...");

    try {
      const wallet = await getConnectedWallet();
      if (!wallet?.account) {
        toast.info("No connected wallet found. Use the external wallet flow below.");
        return false;
      }

      const amountLabel =
        invoice.asset === "usdc"
          ? `${formatUsdc(invoice.amount_lamports)} USDC`
          : `${formatLamportsToSol(invoice.amount_lamports)} SOL`;
      setWalletCheckoutMessage(`Approve the exact ${amountLabel} transfer in ${wallet.name}...`);
      const txSignature = await payInvoiceWithWallet({
        invoice,
        wallet,
        getBlockhash,
        onSubmitted: (submittedSignature: string) => {
          setSignature(submittedSignature);
          setWalletCheckoutMessage("Confirming on-chain...");
        },
      });
      setSignature(txSignature);
      setWalletCheckoutMessage("Confirming on-chain...");
      return await settlePaymentSignature(invoice.id, txSignature);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Wallet payment failed.";
      toast.error(message);
      return false;
    } finally {
      setIsWalletPaying(false);
      setWalletCheckoutMessage("");
    }
  }

  async function handleCreateInvoice(walletCheckout = false, planOverride?: PurchasableTierId) {
    const planId = planOverride ?? selectedPlanId;
    if (planOverride) setSelectedPlanId(planOverride);
    setIsGeneratingInvoice(true);
    try {
      const res = await createInvoice({ data: { planId, asset } });
      if (!res?.ok || !res.invoice) {
        toast.error(
          res && !res.ok && res.error
            ? res.error
            : "Could not create a secure invoice. Please try again.",
        );
        return;
      }

      setActiveInvoice(res.invoice);
      if (planId === "lifetime") {
        // Creating the invoice reserves a seat; refresh the counter immediately.
        void qc.invalidateQueries({ queryKey: ["lifetime-deal-status"] });
      }
      // No-op unless the visitor accepted analytics (see src/lib/analytics.ts).
      captureAnalyticsEvent("billing_invoice_created", { plan: planId });
      if (walletCheckout) {
        await runWalletCheckout(res.invoice);
      } else {
        const tierLabel = PAID_TIER_OPTIONS.find((t) => t.id === planId)?.label ?? "Plan";
        toast.success(`${tierLabel} invoice issued. Complete payment within 1 hour.`);
      }
    } catch (err) {
      console.warn("Server createInvoice call failed:", err);
      toast.error(
        err instanceof Error
          ? err.message
          : "Secure checkout is temporarily unavailable. Please try again.",
      );
    } finally {
      setIsGeneratingInvoice(false);
    }
  }

  async function handleSubmitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!activeInvoice) return;

    const trimmedSig = signature.trim();
    if (!trimmedSig) {
      toast.error("Please enter your Solana transaction signature.");
      return;
    }

    setIsSettling(true);
    try {
      await settlePaymentSignature(activeInvoice.id, trimmedSig);
    } catch {
      toast.error("An unexpected error occurred during verification.");
    } finally {
      setIsSettling(false);
    }
  }

  async function handlePayActiveInvoiceWithWallet() {
    if (!activeInvoice) return;
    await runWalletCheckout(activeInvoice);
  }

  function resetInvoice() {
    setActiveInvoice(null);
    setSignature("");
    setWalletCheckoutMessage("");
  }

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedAddress(true);
    setTimeout(() => setCopiedAddress(false), 2000);
  };
  const activeInvoiceAmountLabel = activeInvoice
    ? activeInvoice.asset === "usdc"
      ? `${formatUsdc(activeInvoice.amount_lamports)} USDC`
      : `${formatLamportsToSol(activeInvoice.amount_lamports)} SOL`
    : "";
  const solanaPayUri = activeInvoice
    ? activeInvoice.asset === "usdc"
      ? `solana:${activeInvoice.recipient_address}?spl-token=${USDC_MINT}&amount=${formatUsdc(activeInvoice.amount_lamports)}&label=${encodeURIComponent("CADELYT USDC")}&message=${encodeURIComponent(activeInvoice.id)}`
      : `solana:${activeInvoice.recipient_address}?amount=${formatLamportsToSol(activeInvoice.amount_lamports)}&label=${encodeURIComponent("CADELYT Pro Pilot")}&message=${encodeURIComponent(activeInvoice.id)}`
    : "";

  return (
    <section
      id="billing-checkout"
      tabIndex={-1}
      className="cadelyt-linear-panel cadelyt-enter rounded-[20px] overflow-hidden mt-6 outline-none focus-visible:ring-2 focus-visible:ring-white/25 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] px-5 sm:px-6 py-4 bg-[rgba(255,255,255,0.02)]">
        <div className="flex items-center gap-3.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.15] bg-[rgba(255,255,255,0.06)] shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]">
            <CreditCard className="h-4 w-4 text-zinc-100" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold tracking-tight text-white">
                Subscription &amp; Billing
              </h2>
              {showModeSkeleton ? (
                <Skeleton className="h-5 w-16 rounded-full bg-[rgba(255,255,255,0.06)]" />
              ) : resolvedIsProduction ? (
                <Badge
                  variant="outline"
                  className="rounded-full border-white/20 bg-white/10 text-white font-sans text-[10px] tracking-widest uppercase px-2.5 py-0.5"
                >
                  Live mode
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="rounded-full border-white/10 bg-white/5 text-zinc-400 font-sans text-[10px] tracking-widest uppercase px-2.5 py-0.5"
                >
                  Test mode
                </Badge>
              )}
            </div>
            <p className="text-xs text-zinc-400 mt-0.5">
              Server-verified Solana on-chain entitlement. No third-party recurring charges.
            </p>
          </div>
        </div>

        {/* Current Entitlement Badge */}
        <div>
          {isLoading ? (
            <Skeleton className="h-6 w-24 bg-[rgba(255,255,255,0.06)]" />
          ) : entitlementData && !entitlementData.ok ? (
            <Badge
              variant="destructive"
              className="rounded-full bg-white/[0.08] text-white border border-white/35 font-sans text-xs gap-1 py-1 px-3"
            >
              Status unavailable
            </Badge>
          ) : entitlement?.isActivePro ? (
            <Badge className="rounded-full bg-white text-black font-semibold font-sans text-xs gap-1.5 py-1 px-3 shadow-[0_2px_12px_rgba(255,255,255,0.15)]">
              <ShieldCheck className="h-3.5 w-3.5" />
              Pro Pilot Active
            </Badge>
          ) : (
            <Badge
              variant="secondary"
              className="rounded-full bg-[rgba(255,255,255,0.06)] text-zinc-200 border border-white/[0.12] font-sans text-xs gap-1 py-1 px-3"
            >
              Free Plan ({PLAN_WALLET_LIMITS.free} wallets)
            </Badge>
          )}
        </div>
      </div>

      <div className="p-5 sm:p-6">
        {/* Founding Lifetime: capped seats, one-time price from plans.ts */}
        {!isLoading && lifetimeStatus && (
          <div className="mb-6 rounded-2xl border border-white/25 bg-gradient-to-r from-white/10 via-white/10 to-transparent p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-white" />
                <span className="text-xs font-semibold uppercase tracking-wider text-zinc-200 font-sans">
                  Founding Lifetime · {lifetimeStatus.remainingSlots}/{lifetimeStatus.totalSlots}{" "}
                  Seats Left
                </span>
              </div>
              <p className="text-xs text-zinc-300 max-w-xl leading-relaxed">
                {lifetimeStatus.remainingSlots > 0 ? (
                  <>
                    First {MAX_LIFETIME_SEATS} traders pay{" "}
                    <strong>{usdLabel(PLAN_PRICE_CENTS.lifetime)} once</strong> for lifetime Pro
                    access — {PLAN_WALLET_LIMITS.pro} wallets, every alert feature, no renewal. Pay
                    in <strong>SOL or USDC</strong>. Once the last seat sells, this offer disappears
                    immediately.
                  </>
                ) : (
                  <>
                    All {MAX_LIFETIME_SEATS} Founding Lifetime seats are sold. Lifetime access is no
                    longer available — monthly Starter and Pro remain below.
                  </>
                )}
              </p>
            </div>
            {lifetimeStatus.userOwnsLifetime || entitlement?.isLifetime ? (
              <Badge className="rounded-full bg-white text-black font-semibold font-sans text-xs px-4 py-1.5">
                <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
                Lifetime owned
              </Badge>
            ) : lifetimeStatus.remainingSlots > 0 && !entitlement?.isActivePro ? (
              <Button
                type="button"
                size="sm"
                disabled={checkoutBusy || entitlement?.billingEnabled === false}
                onClick={() => void handleCreateInvoice(true, "lifetime")}
                className="rounded-full bg-white text-black hover:bg-white font-semibold text-xs px-5 h-9 shadow-[0_4px_16px_rgba(252,211,77,0.25)] transition-all cursor-pointer shrink-0"
              >
                {isGeneratingInvoice ? (
                  <>
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    Reserving seat…
                  </>
                ) : (
                  `Get ${PLAN_NAMES.lifetime} — ${usdLabel(PLAN_PRICE_CENTS.lifetime)}`
                )}
              </Button>
            ) : null}
          </div>
        )}

        <div className="grid gap-6 md:grid-cols-2">
          {/* Plan Overview */}
          <div className="space-y-4 text-sm">
            <h3 className="font-medium text-zinc-300 text-[11px] uppercase font-sans tracking-[0.14em]">
              Current Plan Details
            </h3>
            {isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-4 w-48 bg-[rgba(255,255,255,0.06)]" />
                <Skeleton className="h-4 w-36 bg-[rgba(255,255,255,0.06)]" />
              </div>
            ) : entitlement?.isActivePro ? (
              <div className="cadelyt-prism rounded-2xl p-4 sm:p-5 space-y-3 text-xs">
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Plan Tier</span>
                  <span className="font-semibold text-white font-sans">{activePlanLabel}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Monitored Wallets Allowed</span>
                  <span className="font-medium text-zinc-100 font-sans">
                    Up to {entitlement.walletLimit} wallets
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Sync Cadence</span>
                  <span className="font-medium text-zinc-100">5-minute cadence</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Dispatch Speed</span>
                  <span className="font-medium text-zinc-100">Real-time notifications</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Active Expiry</span>
                  <span className="font-sans text-xs text-zinc-200">
                    {entitlement.currentPeriodEnd
                      ? new Date(entitlement.currentPeriodEnd).toLocaleDateString(undefined, {
                          year: "numeric",
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "Active"}
                  </span>
                </div>
              </div>
            ) : (
              <div className="cadelyt-prism rounded-2xl p-4 sm:p-5 space-y-3 text-xs">
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Current Tier</span>
                  <span className="font-semibold text-white font-sans">Free Tier</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Wallet Capacity</span>
                  <span className="font-medium text-zinc-100 font-sans">
                    {PLAN_WALLET_LIMITS.free} tracked wallets
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Sync Scope</span>
                  <span className="font-medium text-zinc-100">Core activity</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Cadence</span>
                  <span className="font-medium text-zinc-100">Daily sync sweep</span>
                </div>
              </div>
            )}

            <div className="flex items-start gap-2.5 rounded-xl border border-white/[0.09] bg-[rgba(255,255,255,0.03)] p-3.5 text-xs text-zinc-300/85 leading-relaxed">
              <HelpCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-200" />
              <span>
                {entitlement?.isActivePro
                  ? `${activePlanLabel} includes up to ${entitlement.walletLimit} tracked wallets, real-time Telegram alerts${entitlement?.features?.confluence ? ", and multi-wallet confluence" : ""}.`
                  : "CADELYT uses atomic Solana payment settlement. Entitlements automatically drop back to the Free plan if a period ends without a renewed invoice settlement."}
              </span>
            </div>
          </div>

          {/* Pro Pilot Activation / Extension Box — Phantom Spotlight Card */}
          <div className="cadelyt-hero-phantom cadelyt-sheen-sweep rounded-[20px] p-5 sm:p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-white flex items-center gap-1.5 text-xs uppercase font-sans tracking-[0.14em]">
                  {entitlement?.isActivePro ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      <span className="text-emerald-300">Active Pro Subscription</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5 text-white" />
                      <span>Activate Pro Pilot</span>
                    </>
                  )}
                </h3>
                <span
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-[11px] font-sans font-medium",
                    entitlement?.isActivePro
                      ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                      : "bg-[rgba(255,255,255,0.12)] border-white/[0.22] text-white",
                  )}
                >
                  {entitlement?.isActivePro && daysRemaining !== null
                    ? `${daysRemaining} Days Left`
                    : selectedPlanId === "trial"
                      ? "7 Days"
                      : "30 Days"}
                </span>
              </div>

              {entitlement?.isActivePro ? (
                <div className="mt-2.5 space-y-2.5">
                  <p className="text-xs text-zinc-300 leading-relaxed font-light">
                    Your account is actively running on{" "}
                    <strong className="text-white font-medium">{activePlanLabel}</strong> with all
                    priority features unlocked. You can optionally stack another period anytime to
                    extend your term.
                  </p>
                  <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3 text-xs space-y-1.5">
                    <div className="flex items-center gap-2 text-emerald-300 font-medium text-[11px]">
                      <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                      <span>{entitlement.walletLimit} Monitored Wallet Slots (Full Access)</span>
                    </div>
                    <div className="flex items-center gap-2 text-emerald-300 font-medium text-[11px]">
                      <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                      <span>5-Minute High-Velocity Cadence &amp; Telemetry</span>
                    </div>
                    <div className="flex items-center gap-2 text-emerald-300 font-medium text-[11px]">
                      <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                      <span>Instant Telegram Notifications &amp; Zero-Spam Filtering</span>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="mt-2.5 text-xs text-zinc-300 leading-relaxed font-light">
                  Unlock high-velocity telemetry:{" "}
                  <strong className="text-white font-medium">&lt;2s Telegram dispatch</strong>,{" "}
                  <strong className="text-white font-medium">MEV noise quarantining</strong>, and
                  deep address forensics across up to {PLAN_WALLET_LIMITS.pro} priority targets. Pro
                  Pilot: <strong className="text-white font-semibold">{usdLabel(PLAN_PRICE_CENTS.pro)} / month</strong>{" "}
                  (or {PLAN_PRICE_CENTS.pro / 100} USDC / SOL).
                </p>
              )}

              {/* Renewal Permissions & Model */}
              <div className="mt-3 pt-3 border-t border-white/[0.08] space-y-2">
                <span className="text-[11px] font-mono text-zinc-400 block uppercase tracking-wider">
                  Renewal Model:
                </span>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setRenewalMode("manual")}
                    className="p-2.5 rounded-xl border text-left transition-all cursor-pointer border-white/20 bg-white/[0.08] text-white font-medium"
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-white">
                      <Check className="h-3.5 w-3.5" />
                      Manual Renewal
                    </div>
                    <p className="text-[10px] text-zinc-400 mt-1">
                      Per-period wallet approval. No auto-debits. (Active)
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      toast.info(
                        "Auto-Renew requires an On-Chain Escrow Program (in roadmap). Manual renewal is currently active.",
                      );
                    }}
                    className="p-2.5 rounded-xl border border-white/[0.06] bg-black/40 text-zinc-500 text-left transition-all opacity-70 cursor-not-allowed"
                    title="Roadmap feature — requires on-chain program"
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-zinc-400">
                      <span>Auto-Renew</span>
                      <Badge
                        variant="outline"
                        className="text-[9px] py-0 px-1 border-white/10 text-zinc-500"
                      >
                        Roadmap
                      </Badge>
                    </div>
                    <p className="text-[10px] text-zinc-500 mt-1">
                      Requires On-Chain Escrow. In audit.
                    </p>
                  </button>
                </div>
              </div>

              {/* Active Invoice Details */}
              {activeInvoice ? (
                <div className="mt-4 cadelyt-linear-panel rounded-xl p-4 space-y-3">
                  {isWalletPaying ? (
                    <div
                      role="status"
                      aria-live="polite"
                      className="rounded-xl border border-white/20 bg-white/[0.08] px-3.5 py-3"
                    >
                      <div className="flex items-center gap-2.5 text-xs font-medium text-zinc-200">
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-white" />
                        <span>{walletCheckoutMessage || "Preparing wallet transaction..."}</span>
                      </div>
                      <div className="mt-3 flex gap-1 overflow-hidden" aria-hidden="true">
                        <span className="h-1 flex-1 animate-pulse rounded-full bg-white/[0.08]" />
                        <span className="h-1 flex-1 animate-pulse rounded-full bg-white/[0.08] [animation-delay:120ms]" />
                        <span className="h-1 flex-1 animate-pulse rounded-full bg-white/[0.08] [animation-delay:240ms]" />
                      </div>
                    </div>
                  ) : null}
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-zinc-400">Amount Required:</span>
                    <span className="font-sans font-semibold text-white">
                      {activeInvoiceAmountLabel}
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-zinc-400">Network:</span>
                    <Badge
                      variant="outline"
                      className="rounded-full text-[10px] uppercase font-sans py-0 border-white/[0.15] text-zinc-200"
                    >
                      {activeInvoice.network}
                    </Badge>
                  </div>
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-zinc-400">Invoice Expiry:</span>
                    {remainingSeconds !== null && remainingSeconds <= 0 ? (
                      <Badge
                        variant="destructive"
                        className="rounded-full text-[10px] uppercase font-sans py-0 bg-white/[0.08] text-white border-white/35"
                      >
                        Expired
                      </Badge>
                    ) : (
                      <div className="flex items-center gap-1.5 font-sans text-zinc-200">
                        <Clock className="h-3 w-3 text-white" />
                        <span>
                          {remainingSeconds !== null
                            ? `Expires in ${Math.floor(remainingSeconds / 60)
                                .toString()
                                .padStart(
                                  2,
                                  "0",
                                )}:${(remainingSeconds % 60).toString().padStart(2, "0")}`
                            : "Active (60m)"}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="space-y-1">
                    <span className="text-[11px] text-zinc-400 block font-sans">
                      {activeInvoice.asset === "usdc"
                        ? "Send USDC to Treasury Token Account:"
                        : "Send to Treasury Address:"}
                    </span>
                    <div className="flex items-center gap-1">
                      <code className="text-[11px] font-sans bg-black/50 border border-white/[0.1] px-2.5 py-1 rounded-lg truncate flex-1 text-zinc-100">
                        {shortAddress(activeInvoice.recipient_address, 10)}
                      </code>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-zinc-400 hover:text-white cursor-pointer"
                        onClick={() => copyToClipboard(activeInvoice.recipient_address)}
                        title="Copy Address"
                        aria-label="Copy Address"
                      >
                        {copiedAddress ? (
                          <Check className="h-3.5 w-3.5 text-white" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </Button>
                      <a
                        href={explorerAccountUrl(activeInvoice.recipient_address)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-[rgba(255,255,255,0.08)] hover:text-white"
                        title="View in Solana Explorer"
                        aria-label="View in Solana Explorer"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
                    <a
                      href={solanaPayUri}
                      className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-sans text-zinc-300 underline decoration-white/20 underline-offset-4 transition-colors hover:text-white"
                    >
                      <QrCode className="h-3.5 w-3.5" />
                      Open Solana Pay for another wallet
                    </a>
                  </div>

                  {/* Signature submission form or Expired message */}
                  {remainingSeconds !== null && remainingSeconds <= 0 ? (
                    <div className="pt-2 rounded-xl border border-white/35 bg-white/[0.08] p-3 text-xs text-white flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 text-white shrink-0" />
                        <span>Invoice expired. Please generate a new invoice.</span>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 rounded-full text-xs border-white/35 text-white hover:bg-white/[0.08] cursor-pointer"
                        onClick={resetInvoice}
                      >
                        New Invoice
                      </Button>
                    </div>
                  ) : (
                    <div className="pt-2 space-y-3">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handlePayActiveInvoiceWithWallet}
                        disabled={checkoutBusy}
                        aria-busy={isWalletPaying}
                        className="w-full h-8 rounded-full border-white/20 bg-white/[0.08] text-xs font-semibold text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
                      >
                        {isWalletPaying ? (
                          <>
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                            Confirming Pro Pilot...
                          </>
                        ) : (
                          <>
                            <Wallet className="mr-1.5 h-3.5 w-3.5" />
                            Pay with Connected Wallet
                            <span className="sr-only">
                              1-Click Pay {activeInvoiceAmountLabel} with Connected Wallet
                            </span>
                          </>
                        )}
                      </Button>
                      <div className="flex items-center gap-2 text-[10px] font-sans uppercase tracking-[0.12em] text-zinc-500">
                        <span className="h-px flex-1 bg-[rgba(255,255,255,0.08)]" />
                        or submit signature manually
                        <span className="h-px flex-1 bg-[rgba(255,255,255,0.08)]" />
                      </div>
                      <form onSubmit={handleSubmitPayment} className="space-y-2">
                        <label
                          htmlFor="tx-sig-input"
                          className="text-[11px] font-medium text-zinc-200 block font-sans"
                        >
                          Paste Transaction Signature:
                        </label>
                        <div className="flex gap-2">
                          <Input
                            id="tx-sig-input"
                            placeholder="Solana transaction signature (base58)"
                            value={signature}
                            onChange={(e) => setSignature(e.target.value)}
                            disabled={checkoutBusy}
                            className="text-xs font-sans h-8 rounded-xl bg-black/45 border-white/[0.14] text-zinc-100 placeholder-zinc-500 focus:border-white/45"
                            autoComplete="off"
                            spellCheck="false"
                          />
                          <Button
                            type="submit"
                            size="sm"
                            disabled={checkoutBusy || !signature.trim()}
                            className="h-8 px-4 shrink-0 rounded-full bg-primary text-primary-foreground hover:opacity-95 text-xs font-semibold transition-all cursor-pointer"
                          >
                            {isSettling ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                                Verifying on-chain...
                              </>
                            ) : (
                              "Verify & Settle"
                            )}
                          </Button>
                        </div>
                      </form>
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            {entitlement?.billingEnabled === false && (
              <div className="mt-4 rounded-xl border border-white/25 bg-white/[0.08] p-3 text-xs text-zinc-200 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-white" />
                <span>
                  On-chain pilot payments are temporarily paused while treasury configuration is
                  updated.
                </span>
              </div>
            )}

            {!activeInvoice && (
              <div className="pt-4">
                {/* Payment asset: only SOL and USDC are accepted. */}
                <div className="mb-2 grid grid-cols-2 gap-1.5">
                  {(["sol", "usdc"] as const).map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => setAsset(option)}
                      aria-pressed={asset === option}
                      className={cn(
                        "rounded-xl border px-2 py-2 text-[11px] font-semibold transition-colors cursor-pointer",
                        asset === option
                          ? "border-white bg-white text-black"
                          : "border-white/15 bg-white/[0.03] text-zinc-300 hover:border-white/40",
                      )}
                    >
                      {option === "sol" ? "Pay with SOL" : "Pay with USDC"}
                    </button>
                  ))}
                </div>
                {/* Tier chooser: the invoice amount and period follow the tier. */}
                <div className="mb-2 grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {PAID_TIER_OPTIONS.map((tier) => (
                    <button
                      key={tier.id}
                      type="button"
                      onClick={() => setSelectedPlanId(tier.id)}
                      aria-pressed={selectedPlanId === tier.id}
                      className={cn(
                        "rounded-xl border px-2 py-2 text-[11px] font-semibold transition-colors cursor-pointer",
                        selectedPlanId === tier.id
                          ? "border-white bg-white text-black"
                          : "border-white/15 bg-white/[0.03] text-zinc-300 hover:border-white/40",
                      )}
                    >
                      {tier.label}
                      <span className="block text-[10px] font-normal opacity-75">{tier.price}</span>
                    </button>
                  ))}
                </div>
                <Button
                  onClick={() => handleCreateInvoice(true)}
                  disabled={checkoutBusy || entitlement?.billingEnabled === false}
                  className="w-full text-xs h-10 rounded-full bg-primary text-primary-foreground hover:opacity-95 shadow-[0_10px_28px_-6px_rgba(255,255,255,0.48)] font-semibold disabled:opacity-55 transition-all active:scale-[0.98] cursor-pointer"
                >
                  {isGeneratingInvoice ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin mr-2" />
                      Generating Invoice...
                    </>
                  ) : entitlement?.billingEnabled === false ? (
                    "Payments Paused (Treasury Unconfigured)"
                  ) : selectedPlanId === "lifetime" ? (
                    `Get ${PLAN_NAMES.lifetime} — ${usdLabel(PLAN_PRICE_CENTS.lifetime)} once`
                  ) : selectedPlanId === "trial" ? (
                    `Start ${PLAN_NAMES.trial} (${checkoutAmountLabel("trial", asset)} / ${asset.toUpperCase()})`
                  ) : selectedPlanId === "starter" ? (
                    `Upgrade to ${PLAN_NAMES.starter} (${checkoutAmountLabel("starter", asset)} / ${asset.toUpperCase()})`
                  ) : entitlement?.isActivePro ? (
                    `Extend ${PLAN_NAMES.pro} (+${planPeriodDays("pro")} days · ${checkoutAmountLabel("pro", asset)})`
                  ) : (
                    `Upgrade to ${PLAN_NAMES.pro} (${checkoutAmountLabel("pro", asset)})`
                  )}
                </Button>
                <p className="mt-2 text-center text-[10px] leading-relaxed text-zinc-500">
                  {entitlement?.isActivePro
                    ? "Optional: Extends your existing expiration date by another 30 days."
                    : "Approve the exact server-issued SOL or USDC amount in Phantom or Solflare."}
                </p>
                <button
                  type="button"
                  onClick={() => handleCreateInvoice(false)}
                  disabled={checkoutBusy || entitlement?.billingEnabled === false}
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-full py-1 text-[11px] font-sans text-zinc-400 transition-colors hover:text-white disabled:opacity-50"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  Pay from another wallet / QR
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
