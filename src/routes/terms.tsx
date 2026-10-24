import { createFileRoute } from "@tanstack/react-router";
import { MarketingLayout, PageIntro } from "@/components/site/MarketingLayout";

export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: [
      { title: "Terms — CADELYT" },
      { name: "description", content: "Terms of use for CADELYT." },
      { property: "og:title", content: "Terms — CADELYT" },
      { property: "og:description", content: "Terms of use for CADELYT." },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <MarketingLayout>
      <PageIntro eyebrow="Legal" title="Terms of use" />
      <div className="mx-auto max-w-3xl space-y-5 px-6 pb-28 text-muted-foreground">
        <p>CADELYT provides analytics and information about public blockchain data. It is not financial, investment or tax advice, and it does not guarantee any returns.</p>
        <p>You are responsible for your own decisions. Historical performance does not guarantee future results.</p>
        <p>Never share private keys or seed phrases with CADELYT or anyone claiming to represent it.</p>
        <p className="text-sm">These terms are a draft and will be finalized before launch.</p>
      </div>
    </MarketingLayout>
  ),
});
