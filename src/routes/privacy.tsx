import { createFileRoute } from "@tanstack/react-router";
import { MarketingLayout, PageIntro } from "@/components/site/MarketingLayout";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy — CADELYT" },
      { name: "description", content: "How CADELYT handles your data." },
      { property: "og:title", content: "Privacy — CADELYT" },
      { property: "og:description", content: "How CADELYT handles your data." },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <MarketingLayout>
      <PageIntro eyebrow="Legal" title="Privacy" />
      <div className="mx-auto max-w-3xl space-y-5 px-6 pb-28 text-muted-foreground">
        <p>We store your account email, your watchlist (public addresses, labels, tags, notes) and your notification preferences. Your watchlist is private to your account.</p>
        <p>We never collect private keys or seed phrases. Payment card details are handled by the payment provider and never stored by CADELYT.</p>
        <p className="text-sm">This policy is a draft and will be finalized before launch.</p>
      </div>
    </MarketingLayout>
  ),
});
