import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useSession } from "@/hooks/use-session";
import { getUserEntitlement } from "@/lib/billing.functions";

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
      "3 tracked wallets",
      "15-minute refresh interval",
      "Direct on-chain balance & fee tracking",
      "No credit card required",
    ],
    cta: "Start free",
    ctaLink: "/auth?mode=signup",
    ctaVariant: "outline",
  },
  {
    id: "pro",
    name: "Pro Pilot",
    price: "0.05 SOL",
    period: "/ 30 days",
    badge: "Live Pilot",
    popular: true,
    features: [
      "Up to 25 tracked wallets",
      "1-minute refresh interval",
      "Real-time WebSocket transaction alerts",
      "On-chain Solana payment settlement",
      "30-day activity history",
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
      "100+ tracked wallets",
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
    ctaLink: "mailto:support@cadelyt.com",
    ctaVariant: "outline",
  },
];

export function PricingTable() {
  const { session, loading: sessionLoading } = useSession();
  const getEntitlement = useServerFn(getUserEntitlement);
  const entitlementQuery = useQuery({
    queryKey: ["user-entitlement"],
    queryFn: async () => await getEntitlement(),
    enabled: Boolean(session),
    retry: false,
  });
  const isActivePro = Boolean(
    entitlementQuery.data?.ok && entitlementQuery.data.entitlement?.isActivePro,
  );
  const planStatusLoading = sessionLoading || (Boolean(session) && entitlementQuery.isLoading);

  function focusBillingCheckout(event: React.MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    const card = document.getElementById("billing-checkout");
    if (!card) {
      window.location.hash = "billing-checkout";
      return;
    }
    window.history.replaceState(null, "", "#billing-checkout");
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.focus({ preventScroll: true });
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
              "lift flex flex-col justify-between rounded-xl border p-6 transition-all duration-200",
              isFeatured
                ? "border-primary bg-card text-card-foreground shadow-md ring-1 ring-primary"
                : "bg-background text-foreground hover:border-border",
              plan.disabled && "opacity-80",
            )}
          >
            <div>
              <div className="flex items-center justify-between">
                <h3 className="text-xl font-semibold tracking-tight">{plan.name}</h3>
                {proBadge && (
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-xs font-medium",
                      isFeatured || (isProPlan && isActivePro)
                        ? "bg-primary/10 text-primary"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {proBadge}
                  </span>
                )}
              </div>

              <div className="mt-5 flex items-baseline gap-1">
                <span className="tabular text-4xl font-bold tracking-tight">{plan.price}</span>
                {plan.period && (
                  <span className="text-sm text-muted-foreground">{plan.period}</span>
                )}
              </div>

              <ul className="mt-6 space-y-3 text-sm text-muted-foreground">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-start gap-2.5">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <span className="text-foreground/90">{f}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-8">
              {isProPlan && !isActivePro ? (
                planStatusLoading ? (
                  <Button variant="default" disabled className="w-full">
                    Checking plan...
                  </Button>
                ) : session ? (
                  <Button asChild variant="default" className="w-full shadow-sm">
                    <a href="#billing-checkout" onClick={focusBillingCheckout}>
                      Upgrade to Pro Pilot
                    </a>
                  </Button>
                ) : (
                  <Button asChild variant="default" className="w-full shadow-sm">
                    <Link to="/auth" search={{ mode: "signup" }}>
                      Sign in to upgrade
                    </Link>
                  </Button>
                )
              ) : isProPlan && isActivePro ? (
                <Button asChild variant="secondary" className="w-full shadow-sm">
                  <Link to="/dashboard">{proCta}</Link>
                </Button>
              ) : plan.disabled ? (
                <Button variant="outline" disabled className="w-full cursor-not-allowed opacity-60">
                  {plan.cta}
                </Button>
              ) : plan.ctaLink.startsWith("mailto:") ? (
                <Button asChild variant={plan.ctaVariant || "outline"} className="w-full">
                  <a href={plan.ctaLink}>{plan.cta}</a>
                </Button>
              ) : plan.ctaLink.startsWith("/dashboard") ? (
                <Button
                  asChild
                  variant={isFeatured ? "default" : plan.ctaVariant || "outline"}
                  className={cn("w-full", isFeatured && "shadow-sm")}
                >
                  <Link to="/dashboard">{plan.cta}</Link>
                </Button>
              ) : (
                <Button
                  asChild
                  variant={isFeatured ? "default" : plan.ctaVariant || "outline"}
                  className={cn("w-full", isFeatured && "shadow-sm")}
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
    </div>
  );
}
