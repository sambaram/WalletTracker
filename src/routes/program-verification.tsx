import { createFileRoute } from "@tanstack/react-router";
import { MarketingLayout, PageIntro } from "@/components/site/MarketingLayout";
import { ProgramVerificationPanel } from "@/components/site/ProgramVerificationPanel";

export const Route = createFileRoute("/program-verification")({
  head: () => ({
    meta: [
      { title: "Program Verification — CADELYT" },
      {
        name: "description",
        content:
          "Check whether a deployed Solana program has a verified build and compare its on-chain and executable hashes.",
      },
      { property: "og:title", content: "Program Verification — CADELYT" },
      {
        property: "og:description",
        content: "Verified-build lookup for Solana programs, backed by the Solana Verified Builds service.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Page,
});

function Page() {
  return (
    <MarketingLayout>
      <PageIntro eyebrow="Program Verification" title="Prove the bytecode.">
        Check any deployed Solana program against the Solana Verified Builds service: is it
        verified, and does the on-chain executable hash match the reproducible build hash?
      </PageIntro>
      <ProgramVerificationPanel />
    </MarketingLayout>
  );
}
