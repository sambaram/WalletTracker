import { createFileRoute } from "@tanstack/react-router";
import { MarketingLayout, PageIntro } from "@/components/site/MarketingLayout";
import { Reveal } from "@/components/site/Reveal";

export const Route = createFileRoute("/smart-money")({
  head: () => ({
    meta: [
      { title: "Smart Money Discovery — CADELYT" },
      { name: "description", content: "Transparent, evidence-based research on Solana wallets — with sample size and confidence." },
      { property: "og:title", content: "Smart Money Discovery — CADELYT" },
      { property: "og:description", content: "Evidence-based Solana wallet research." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Page,
});

const labels = [
  ["Insufficient Data", "Too few classifiable trades or too short a history to say anything meaningful."],
  ["Candidate", "Enough activity to analyze, with early signals worth watching."],
  ["Monitored", "Under active observation as more evidence accumulates."],
  ["Strong Historical Evidence", "Consistent observed results across a meaningful sample. Still not a prediction."],
];

const metrics = ["Number of classifiable trades", "Observation history", "Estimated realized PnL (FIFO cost basis)", "Win rate on eligible closed positions", "Consistency across observations", "Estimated holding duration", "Concentration and risk indicators", "Data completeness and confidence"];

function Page() {
  return (
    <MarketingLayout>
      <PageIntro eyebrow="Smart Money Discovery (Roadmap Preview)" title="Skill is a claim. We look for evidence.">
        CADELYT ranks wallets only on what can be verified on-chain. Automated clustering and discovery are currently in development for Q1 2027.
      </PageIntro>

      {/* Closed Beta Status Notice */}
      <div className="mx-auto max-w-4xl px-6 pb-6">
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-5 text-sm text-amber-500">
          <div className="flex items-center gap-2 font-semibold">
            <span className="rounded bg-amber-500/20 px-2 py-0.5 text-xs uppercase tracking-wider">
              Roadmap Feature
            </span>
            <span>Smart Money Discovery Engine is in active development</span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            The current CADELYT Closed Beta focuses on core single-wallet monitoring, on-chain transaction ingestion, and in-app activity inspection (Telegram alert integration requires bot setup). Automated smart-money discovery algorithms and leaderboards will roll out to Pro accounts in Q1 2027.
          </p>
        </div>
      </div>

      <section className="bg-ink text-ink-foreground">
        <div className="mx-auto grid max-w-7xl gap-14 px-6 py-24 md:grid-cols-2">
          <Reveal>
            <h2 className="text-3xl font-semibold">What we measure</h2>
            <ul className="mt-8 divide-y divide-ink-border border-y border-ink-border">
              {metrics.map((m) => <li key={m} className="py-3.5 text-sm">{m}</li>)}
            </ul>
          </Reveal>
          <Reveal delay={100}>
            <h2 className="text-3xl font-semibold">How we label wallets</h2>
            <div className="mt-8 space-y-6">
              {labels.map(([t, d]) => (
                <div key={t}><div className="font-medium">{t}</div><p className="mt-1 text-sm text-ink-muted">{d}</p></div>
              ))}
            </div>
          </Reveal>
        </div>
      </section>
      <section className="mx-auto max-w-3xl px-6 py-24 text-muted-foreground">
        <Reveal>
          <p>PnL uses first-in-first-out cost basis and accounts for partial exits and fees where data allows. Transfers, missing prices and incomplete history reduce confidence and are shown as such. Smart money discovery is being rolled out to Pro accounts.</p>
        </Reveal>
      </section>
    </MarketingLayout>
  );
}
