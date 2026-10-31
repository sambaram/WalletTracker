import { createFileRoute } from "@tanstack/react-router";
import { MarketingLayout, PageIntro } from "@/components/site/MarketingLayout";
import { PricingTable } from "@/components/site/PricingTable";

export const Route = createFileRoute("/pricing")({
  head: () => ({
    meta: [
      { title: "Pricing — CADELYT" },
      { name: "description", content: "CADELYT pricing plans for Solana wallet tracking and intelligence." },
      { property: "og:title", content: "Pricing — CADELYT" },
      { property: "og:description", content: "Flexible pricing plans for Solana wallet tracking and alerts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: () => (
    <MarketingLayout>
      <PageIntro eyebrow="Pricing" title="Pay for scale, not for basics.">
        Start free. Upgrade as your watchlist and monitoring requirements grow.
      </PageIntro>
      <div className="mx-auto max-w-7xl px-6 pb-28">
        <PricingTable />
      </div>
    </MarketingLayout>
  ),
});