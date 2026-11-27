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

export const PRICING_PLANS: PlanItem[] = [
  {
    id: "free",
    name: "Free",
    price: "$0",
    period: "/ month",
    features: [
      "Up to 10 tracked wallets",
      "7-day Leaderboard: Top 11 – Top 50 (unlocks with 3+ wallets)",
      "Top 10 Leaderboard: Locked & blurred",
      "Telegram alerts: Standard delivery (15–20s cadence)",
      "Daily alert limit: Up to 50 alerts / day",
      "Zero-Noise & micro-SOL dust filtering",
      "Wallet tags: Basic (1 group)",
      "Confluence radar: Not included",
      "No credit card required",
    ],
    cta: "Start free",
    ctaLink: "/auth?mode=signup",
    ctaVariant: "outline",
  },
  {
    id: "pro",
    name: "Pro Pilot",
    price: "$49 USD",
    period: "/ month (or 49 USDC / SOL via wallet)",
    badge: "Popular",
    popular: true,
    features: [
      "Up to 100 tracked wallets",
      "Full 7-day Leaderboard: Top 1 – Top 100 unlocked with Win-rate & PnL filtering",
      "Real-time Telegram stream (<2s priority dispatch)",
      "Unlimited Telegram alerts / day",
      "Smart Money Confluence alerts (>=2 watchlist wallets buying the same token within 5m)",
      "Unlimited custom tags & per-wallet forensic notes",
      "1-click Solana payment via Phantom / Solflare (49 USDC or SOL equivalent)",
      "Zero-Noise MEV filtering (clean signals only)",
      "1-hop AML & scammer source-of-funds screening",
      "Deep address forensics & fund genealogy",
    ],
    cta: "Get Pro Pilot",
    ctaLink: "/dashboard",
    ctaVariant: "default",
  },
  {
    id: "advanced",
    name: "Advanced",
    price: "Roadmap",
    period: "",
    badge: "In Development",
    disabled: true,
    features: [
      "500+ tracked wallets",
      "Sub-minute RPC streaming",
      "Custom alert webhooks & filters",
      "Multi-wallet portfolio analytics",
      "API access",
    ],
    cta: "Coming Soon",
    ctaLink: "#",
    ctaVariant: "outline",
  },
  {
    id: "enterprise",
    name: "Enterprise",
    price: "Custom",
    period: "",
    features: [
      "Custom wallet limits",
      "Dedicated RPC infrastructure",
      "Team access & custom SLA",
      "Direct engineer support",
    ],
    cta: "Contact us",
    ctaLink: "mailto:cadelyt.dev@gmail.com",
    ctaVariant: "outline",
  },
];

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
  const isActivePro = Boolean(
    entitlementQuery.data?.ok && entitlementQuery.data.entitlement?.isActivePro,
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
    if (planId === "pro") {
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
      return;
    }
  }

  return (
    <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
      {PRICING_PLANS.map((plan) => {
        const isFeatured = plan.popular;
        const isProPlan = plan.id === "pro";
        const proBadge = isProPlan && isActivePro ? "Current Plan (Active)" : plan.badge;
        const proCta = isProPlan && isActivePro ? "Manage billing" : plan.cta;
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
              <div className="flex items-center justify-between">
                <h3 className="text-xl font-medium tracking-tight text-white">{plan.name}</h3>
                {proBadge && (
                  <span
                    className={cn(
                      "rounded-full px-3 py-1 text-[11px] font-sans tracking-wider uppercase",
                      isFeatured || (isProPlan && isActivePro)
                        ? "bg-white text-black font-semibold"
                        : "border border-white/10 text-zinc-400 bg-white/[0.02]",
                    )}
                  >
                    {proBadge}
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

              {isProPlan && (
                <div className="mt-3.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-2.5 text-[11px] font-sans text-emerald-300 leading-snug">
                  💡 <strong>1 winning trade pays for the year:</strong> Catching just one early signal from the Top 10 Leaderboard or &lt;2s alerts easily covers your entire subscription.
                </div>
              )}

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
              {isProPlan && !isActivePro ? (
                planStatusLoading ? (
                  <Button
                    variant="default"
                    disabled
                    className="w-full h-12 rounded-full font-medium"
                  >
                    Checking plan...
                  </Button>
                ) : session ? (
                  <Button
                    type="button"
                    onClick={() => handleStartPlan("pro")}
                    variant="default"
                    className="w-full h-12 px-4 rounded-full bg-white text-black hover:bg-zinc-200 text-xs sm:text-sm font-semibold shadow-md press cursor-pointer whitespace-nowrap overflow-hidden text-ellipsis"
                  >
                    Upgrade to Pro Pilot
                  </Button>
                ) : (
                  <Button
                    type="button"
                    onClick={() => handleStartPlan("pro")}
                    variant="default"
                    className="w-full h-12 px-4 rounded-full bg-white text-black hover:bg-zinc-200 text-xs sm:text-sm font-semibold shadow-md press cursor-pointer whitespace-nowrap overflow-hidden text-ellipsis"
                  >
                    Get Pro Pilot
                  </Button>
                )
              ) : isProPlan && isActivePro ? (
                <Button
                  asChild
                  variant="secondary"
                  className="w-full h-12 rounded-full border border-white/20 bg-white/10 text-white hover:bg-white/20 press cursor-pointer"
                >
                  <Link to="/dashboard">{proCta}</Link>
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
                  asChild
                  variant={isFeatured ? "default" : "outline"}
                  className={cn(
                    "w-full h-12 rounded-full press cursor-pointer",
                    isFeatured
                      ? "bg-white text-black hover:bg-zinc-200 font-semibold"
                      : "border-white/20 bg-transparent text-white hover:bg-white/5 hover:border-white",
                  )}
                >
                  <Link to="/dashboard">{plan.cta}</Link>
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
  );
}
