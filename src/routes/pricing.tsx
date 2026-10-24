import { createFileRoute } from "@tanstack/react-router";
import { MarketingLayout, PageIntro } from "@/components/site/MarketingLayout";
import { PricingTable } from "@/components/site/PricingTable";

export const Route = createFileRoute("/pricing")({
  head: () => ({
    meta: [
      { title: "Pricing — CADELYT" },
      { name: "description", content: "CADELYT Free and Pro plans for Solana wallet tracking and alerts." },
      { property: "og:title", content: "Pricing — CADELYT" },
      { property: "og:description", content: "Free and Pro plans for Solana wallet intelligence." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: () => (
    <MarketingLayout>
      <PageIntro eyebrow="Pricing" title="Pay for scale, not for basics.">
        Billing is currently in test mode. No real payments are taken yet.
      </PageIntro>
      <div className="mx-auto max-w-5xl px-6 pb-28"><PricingTable /></div>
    </MarketingLayout>
  ),
});
