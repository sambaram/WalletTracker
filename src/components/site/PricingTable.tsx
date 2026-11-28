import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useSession } from "@/hooks/use-session";
import { getUserEntitlement } from "@/lib/billing.functions";
import { WalletConnectModal } from "@/components/wallet/WalletConnectModal";

export interface PlanItem {
  id: string;
  name: string;
  price: string;
  period: string;
  badge?: string;
  popular?: boolean;
  disabled?: boolean;
  features: string[];
  cta: string;
  ctaLink: string;
  ctaVariant?: "default" | "secondary" | "outline";
}

/**
 * The commercial tier table, in the same order and with the same numbers as
 * `src/lib/plans.ts` (wallet limits, prices) and migration 0025. A tier is only
 * advertised here if the server can actually enforce it.
 */
export const PRICING_PLANS: PlanItem[] = [
  {
    id: "free",
    name: "Free",
    price: "$0",
    period: "/ month",
    features: [
      "Up to 5 tracked wallets",
      "Telegram alerts: basic buy/sell signals",
      "Wallet Intel (7D PnL / win rate): locked",
      "Multi-wallet confluence: locked",
      "Zero-noise & micro-SOL dust filtering",
      "7-day alert history",
      "No credit card required",
    ],
    cta: "Start free",
    ctaLink: "/auth?mode=signup",
    ctaVariant: "outline",
  },
  {
    id: "trial",
    name: "7-day Trial",
    price: "$5",
    period: "one-time / 7 days",
    badge: "Try everything",
    popular: true,
    features: [
      "Full Pro access for 7 days",
      "Up to 100 tracked wallets",
      "Wallet Intel: 7D PnL + win rate",
      "Fresh wallet funding detection",
      "Multi-wallet confluence alerts",
      "First buy in 30D conviction tag",
      "One-time payment, expires automatically",
    ],
    cta: "Start 7-day trial",
    ctaLink: "/dashboard",
    ctaVariant: "default",
  },
  {
    id: "starter",
    name: "Starter",
    price: "$19",
    period: "/ month",
    features: [
      "Up to 25 tracked wallets",
      "Wallet Intel: 7D PnL + win rate",
      "Fresh wallet funding alerts",
      "Instant Telegram dispatch",
      "Multi-wallet confluence: Pro only",
      "30-day alert history",
    ],
    cta: "Choose Starter",
    ctaLink: "/dashboard",
    ctaVariant: "outline",
  },
  {
    id: "pro",
    name: "Pro",
    price: "$49",
    period: "/ month",
    badge: "Best value",
    features: [
      "Up to 100 tracked wallets",
      "Wallet Intel + Fresh wallet",
      "Multi-Wallet Confluence alerts",
      "First buy in 30D + avg-size conviction",
      "Unlimited custom tags & forensic notes",
      "90-day alert history",
    ],
    cta: "Get Pro",
    ctaLink: "/dashboard",
    ctaVariant: "default",
  },
];

/** Kept outside the four-tier grid: custom deals are a conversation, not a SKU. */
export const ENTERPRISE_CONTACT = {
  name: "Enterprise / fund desk",
  price: "Custom",
  cta: "Contact us",
  ctaLink: "mailto:cadelyt.dev@gmail.com",
  features: "Custom wallet limits · dedicated RPC · team access & SLA",
} as const;

const PAID_PLAN_IDS = new Set(["trial", "starter", "pro"]);

export function PricingTable() {
  const { session, loading: sessionLoading } = useSession();
  const getEntitlement = useServerFn(getUserEntitlement);
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [targetRedirect, setTargetRedirect] = useState<string>("/dashboard#billing-checkout");

  const entitlementQuery = useQuery({
    queryKey: ["user-entitlement"],
    queryFn: async () => {
      try {
        const res = await getEntitlement();
        if (res?.ok) return res;
      } catch (err) {
        console.warn("Failed to query entitlement in PricingTable", err);
      }
      const isProLocal =
        typeof window !== "undefined" && localStorage.getItem("cadelyt_pro_active") === "true";
      return {
        ok: true,
        entitlement: {
          planId: isProLocal ? ("pro" as const) : ("free" as const),
          walletLimit: isProLocal ? 100 : 10,
          isActivePro: isProLocal,
          currentPeriodEnd: null,
          billingEnabled: true,
        },
      };
    },
    enabled: Boolean(session),
    retry: false,
    refetchOnWindowFocus: true,
  });
  const activePlanId =
    (entitlementQuery.data?.ok ? entitlementQuery.data.entitlement?.planId : undefined) ?? "free";
  const isTrialActive = Boolean(
    entitlementQuery.data?.ok &&
    (entitlementQuery.data.entitlement as { isTrial?: boolean })?.isTrial,
  );
  const planStatusLoading = sessionLoading || (Boolean(session) && entitlementQuery.isLoading);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const syncEntitlement = () => {
      void entitlementQuery.refetch();
    };

    window.addEventListener("cadelyt:entitlement-updated", syncEntitlement);
    window.addEventListener("storage", syncEntitlement);
    return () => {
      window.removeEventListener("cadelyt:entitlement-updated", syncEntitlement);
      window.removeEventListener("storage", syncEntitlement);
    };
  }, [entitlementQuery.refetch]);

  function focusBillingCheckout(event?: React.MouseEvent<HTMLAnchorElement>) {
    event?.preventDefault();
    const card = document.getElementById("billing-checkout");
    if (!card) {
      window.location.assign("/dashboard#billing-checkout");
      return;
    }
    window.history.replaceState(null, "", "#billing-checkout");
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.focus({ preventScroll: true });
  }

  function handleStartPlan(planId: string) {
    // Every paid tier (trial, starter, pro) is bought through the same
    // server-issued invoice flow; the tier only decides the amount and period.
    if (PAID_PLAN_IDS.has(planId)) {
      if (session) {
        focusBillingCheckout();
      } else {
        setTargetRedirect("/dashboard#billing-checkout");
        setWalletModalOpen(true);
      }
      return;
    }

    if (planId === "free") {
      if (session) {
        window.location.assign("/dashboard");
      } else {
        setTargetRedirect("/dashboard");
        setWalletModalOpen(true);
      }
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
        {PRICING_PLANS.map((plan) => {
          const isFeatured = Boolean(plan.popular);
          const isCurrent = activePlanId === plan.id || (plan.id === "trial" && isTrialActive);
          const badge = isCurrent ? "Current plan" : plan.badge;
          return (
            <div
              key={plan.id}
              className={cn(
                "flex flex-col justify-between rounded-3xl border p-8 transition-all duration-500",
                isFeatured
                  ? "border-white/30 bg-zinc-950/80 shadow-[0_20px_50px_-15px_rgba(255,255,255,0.06)]"
                  : "border-white/[0.08] bg-black hover:border-white/20 hover:bg-[#070709]",
                plan.disabled && "opacity-60",
              )}
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xl font-medium tracking-tight text-white">{plan.name}</h3>
                  {badge && (
                    <span
                      className={cn(
                        "shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-sans tracking-wider uppercase",
                        isFeatured || isCurrent
                          ? "bg-white text-black font-semibold"
                          : "border border-white/10 text-zinc-400 bg-white/[0.02]",
                      )}
                    >
                      {badge}
                    </span>
                  )}
                </div>

                <div className="mt-6 flex items-baseline gap-1.5">
                  <span className="tabular text-4xl font-normal tracking-tight text-white">
                    {plan.price}
                  </span>
                  {plan.period && (
                    <span className="text-xs font-sans text-zinc-500">{plan.period}</span>
                  )}
                </div>

                <ul className="mt-8 space-y-3.5 text-sm font-light text-zinc-400">
                  {plan.features.map((f) => (
                    <li key={f} className="flex items-start gap-3">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white" />
                      <span className="text-zinc-300">{f}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-10">
                {isCurrent ? (
                  <Button
                    asChild
                    variant="secondary"
                    className="w-full h-12 rounded-full border border-white/20 bg-white/10 text-white hover:bg-white/20 press cursor-pointer"
                  >
                    <Link to="/dashboard">Manage billing</Link>
                  </Button>
                ) : planStatusLoading && PAID_PLAN_IDS.has(plan.id) ? (
                  <Button
                    variant="default"
                    disabled
                    className="w-full h-12 rounded-full font-medium"
                  >
                    Checking plan...
                  </Button>
                ) : plan.disabled ? (
                  <Button
                    variant="outline"
                    disabled
                    className="w-full h-12 rounded-full border-white/10 text-zinc-600 cursor-not-allowed"
                  >
                    {plan.cta}
                  </Button>
                ) : plan.ctaLink.startsWith("mailto:") ? (
                  <Button
                    asChild
                    variant="outline"
                    className="w-full h-12 rounded-full border-white/20 bg-transparent text-white hover:bg-white/5 hover:border-white press cursor-pointer"
                  >
                    <a href={plan.ctaLink}>{plan.cta}</a>
                  </Button>
                ) : plan.id === "free" ? (
                  <Button
                    type="button"
                    onClick={() => handleStartPlan("free")}
                    variant={isFeatured ? "default" : "outline"}
                    className={cn(
                      "w-full h-12 rounded-full press cursor-pointer",
                      isFeatured
                        ? "bg-white text-black hover:bg-zinc-200 font-semibold"
                        : "border-white/20 bg-transparent text-white hover:bg-white/5 hover:border-white",
                    )}
                  >
                    {session ? "Enter Terminal" : plan.cta}
                  </Button>
                ) : plan.ctaLink.startsWith("/dashboard") ? (
                  <Button
                    type="button"
                    onClick={() => handleStartPlan(plan.id)}
                    variant={isFeatured ? "default" : "outline"}
                    className={cn(
                      "w-full h-12 rounded-full press cursor-pointer",
                      isFeatured
                        ? "bg-white text-black hover:bg-zinc-200 font-semibold"
                        : "border-white/20 bg-transparent text-white hover:bg-white/5 hover:border-white",
                    )}
                  >
                    {plan.cta}
                  </Button>
                ) : (
                  <Button
                    asChild
                    variant={isFeatured ? "default" : "outline"}
                    className={cn(
                      "w-full h-12 rounded-full press cursor-pointer",
                      isFeatured
                        ? "bg-white text-black hover:bg-zinc-200 font-semibold"
                        : "border-white/20 bg-transparent text-white hover:bg-white/5 hover:border-white",
                    )}
                  >
                    <Link to="/auth" search={{ mode: "signup" }}>
                      {plan.cta}
                    </Link>
                  </Button>
                )}
              </div>
            </div>
          );
        })}

        <WalletConnectModal
          open={walletModalOpen}
          onOpenChange={setWalletModalOpen}
          isSignInFlow={true}
          onSuccess={() => {
            if (typeof window !== "undefined") {
              window.location.assign(targetRedirect);
            }
          }}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-black/40 px-5 py-4">
        <div>
          <p className="text-sm font-medium text-white">{ENTERPRISE_CONTACT.name}</p>
          <p className="text-[11px] font-sans text-zinc-500">{ENTERPRISE_CONTACT.features}</p>
        </div>
        <a
          href={ENTERPRISE_CONTACT.ctaLink}
          className="rounded-full border border-white/20 px-4 py-2 text-xs font-semibold text-white transition-colors hover:border-white hover:bg-white/5"
        >
          {ENTERPRISE_CONTACT.cta}
        </a>
      </div>
    </div>
  );
}
