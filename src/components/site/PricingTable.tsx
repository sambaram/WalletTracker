import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface PlanItem {
  id: string;
  name: string;
  price: string;
  period: string;
  badge?: string;
  popular?: boolean;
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
      "Basic wallet activity",
      "Limited history",
      "No Telegram alerts",
    ],
    cta: "Start free",
    ctaLink: "/auth?mode=signup",
    ctaVariant: "outline",
  },
  {
    id: "pro",
    name: "Pro",
    price: "$29",
    period: "/ month",
    badge: "Recommended",
    popular: true,
    features: [
      "50 tracked wallets",
      "Smart-money monitoring",
      "Real-time or near-real-time alerts*",
      "Telegram notifications",
      "30-day activity history",
    ],
    cta: "Get Pro",
    ctaLink: "/auth?mode=signup",
    ctaVariant: "default",
  },
  {
    id: "advanced",
    name: "Advanced",
    price: "$99",
    period: "/ month",
    features: [
      "250 tracked wallets",
      "Advanced wallet analytics",
      "Custom alert filters",
      "Priority monitoring",
      "90-day activity history",
      "API access*",
    ],
    cta: "Get Advanced",
    ctaLink: "/auth?mode=signup",
    ctaVariant: "outline",
  },
  {
    id: "enterprise",
    name: "Enterprise",
    price: "Custom",
    period: "",
    features: [
      "Custom wallet limits",
      "API integrations",
      "Team access",
      "Custom monitoring infrastructure",
      "Dedicated support",
      "Custom SLA",
    ],
    cta: "Contact us",
    ctaLink: "mailto:support@cadelyt.com",
    ctaVariant: "outline",
  },
];

export function PricingTable() {
  return (
    <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
      {PRICING_PLANS.map((plan) => {
        const isFeatured = plan.popular;
        return (
          <div
            key={plan.id}
            className={cn(
              "lift flex flex-col justify-between rounded-xl border p-6 transition-all duration-200",
              isFeatured
                ? "border-primary bg-card text-card-foreground shadow-md ring-1 ring-primary"
                : "bg-background text-foreground hover:border-border",
            )}
          >
            <div>
              <div className="flex items-center justify-between">
                <h3 className="text-xl font-semibold tracking-tight">{plan.name}</h3>
                {plan.badge && (
                  <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
                    {plan.badge}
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
              {plan.ctaLink.startsWith("mailto:") ? (
                <Button asChild variant={plan.ctaVariant || "outline"} className="w-full">
                  <a href={plan.ctaLink}>{plan.cta}</a>
                </Button>
              ) : (
                <Button
                  asChild
                  variant={isFeatured ? "default" : (plan.ctaVariant || "outline")}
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