import { createFileRoute } from "@tanstack/react-router";
import { MarketingLayout, PageIntro } from "@/components/site/MarketingLayout";
import { PricingTable } from "@/components/site/PricingTable";
import { BillingStatusCard } from "@/components/site/BillingStatusCard";
import { useSession } from "@/hooks/use-session";

function PricingPage() {
  const { session } = useSession();

  return (
    <MarketingLayout>
      <PageIntro eyebrow="Pricing" title="Pay for scale, not for basics.">
        Start free. Upgrade as your watchlist and monitoring requirements grow.
      </PageIntro>
      <div className="mx-auto max-w-7xl px-6 pb-28">
        <PricingTable />
        {session ? (
          <div className="mx-auto mt-12 max-w-5xl">
            <p className="mb-3 text-center font-sans text-[11px] uppercase tracking-[0.16em] text-zinc-500">
              Secure checkout
            </p>
            <BillingStatusCard />
          </div>
        ) : null}
      </div>
    </MarketingLayout>
  );
}

export const Route = createFileRoute("/pricing")({
  head: () => ({
    meta: [
      { title: "Pricing — CADELYT" },
      {
        name: "description",
        content: "CADELYT pricing plans for Solana wallet tracking and intelligence.",
      },
      { property: "og:title", content: "Pricing — CADELYT" },
      {
        property: "og:description",
        content: "Flexible pricing plans for Solana wallet tracking and alerts.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PricingPage,
});
