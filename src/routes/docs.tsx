import { createFileRoute } from "@tanstack/react-router";
import { MarketingLayout, PageIntro } from "@/components/site/MarketingLayout";

export const Route = createFileRoute("/docs")({
  head: () => ({
    meta: [
      { title: "Documentation — CADELYT" },
      { name: "description", content: "How CADELYT tracks Solana wallets, classifies activity and sends alerts." },
      { property: "og:title", content: "Documentation — CADELYT" },
      { property: "og:description", content: "Guides and methodology for CADELYT." },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Page,
});

const sections = [
  ["Adding a wallet", "Open the dashboard, paste a public Solana address, and optionally add a name, tags and notes. CADELYT never asks for private keys or seed phrases."],
  ["Plan limits", "Free includes up to 3 tracked wallets; Pro Pilot includes up to 100. Limits are enforced on our servers, and your current usage is always shown in the dashboard."],
  ["Monitoring checkpoint", "When you add a wallet, CADELYT records a checkpoint. Only transactions after that point can produce new-activity alerts."],
  ["Activity classification", "Transactions are classified as Swap, Token transfer, SOL transfer, Other or Unknown using token-flow evidence. A transfer is never assumed to be a trade."],
  ["Monitoring frequency", "Free plans run a daily sync sweep. Pro Pilot runs on a 5-minute sync cadence and delivers real-time alert notifications. Each wallet's last sync time is shown in the dashboard."],
  ["Data sources and limitations", "Activity is read from Solana data providers. Some transactions may be unclassifiable or delayed. Metrics show their confidence and completeness."],
];

function Page() {
  return (
    <MarketingLayout>
      <PageIntro eyebrow="Documentation" title="How CADELYT works" />
      <div className="mx-auto max-w-3xl space-y-12 px-6 pb-28">
        {sections.map(([t, d]) => (
          <section key={t} className="border-t pt-6">
            <h2 className="text-xl font-medium tracking-tight">{t}</h2>
            <p className="mt-3 text-muted-foreground">{d}</p>
          </section>
        ))}
      </div>
    </MarketingLayout>
  );
}
