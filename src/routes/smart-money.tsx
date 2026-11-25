import { createFileRoute } from "@tanstack/react-router";
import { MarketingLayout, PageIntro } from "@/components/site/MarketingLayout";
import { Reveal } from "@/components/site/Reveal";

export const Route = createFileRoute("/smart-money")({
  head: () => ({
    meta: [
      { title: "Smart Money Research & Roadmap — CADELYT" },
      {
        name: "description",
        content:
          "Transparent, evidence-based research methodology on Solana wallets — planned for the Q1 2027 roadmap.",
      },
      { property: "og:title", content: "Smart Money Research & Roadmap — CADELYT" },
      {
        property: "og:description",
        content: "Evidence-based Solana wallet research methodology (Q1 2027 roadmap).",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Page,
});

const labels = [
  [
    "Insufficient Data",
    "Too few classifiable trades or too short a history to say anything meaningful.",
  ],
  ["Candidate", "Enough activity to analyze, with early signals worth watching."],
  ["Monitored", "Under active observation as more evidence accumulates."],
  [
    "Strong Historical Evidence",
    "Consistent observed results across a meaningful sample. Still not a prediction.",
  ],
];

const metrics = [
  "Number of classifiable trades",
  "Observation history",
  "Estimated realized PnL (FIFO cost basis)",
  "Win rate on eligible closed positions",
  "Consistency across observations",
  "Estimated holding duration",
  "Concentration and risk indicators",
  "Counterparty sanctions, mixer & bridge exposure",
  "Data completeness and confidence",
];

function Page() {
  return (
    <MarketingLayout>
      <PageIntro
        eyebrow="Research Methodology & Roadmap (Q1 2027)"
        title="Skill is a claim. We look for evidence."
      >
        A methodology preview only. Smart Money discovery is in development and targeted for Q1
        2027, after the December 2026 MVP.
      </PageIntro>
      <section className="border-b border-border/40 bg-zinc-950/60 px-6 py-4">
        <div className="mx-auto max-w-7xl flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-zinc-400">
          <span className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse" />
            <span>Status: Roadmap — In Development · Q1 2027 Target</span>
          </span>
          <span className="text-zinc-500">
            December 2026 MVP focuses on real-time wallet tracking &amp; forensics
          </span>
        </div>
      </section>
      <section className="bg-ink text-ink-foreground">
        <div className="mx-auto grid max-w-7xl gap-14 px-6 py-24 md:grid-cols-2">
          <Reveal>
            <h2 className="text-3xl font-semibold">What we measure</h2>
            <ul className="mt-8 divide-y divide-ink-border border-y border-ink-border">
              {metrics.map((m) => (
                <li key={m} className="py-3.5 text-sm">
                  {m}
                </li>
              ))}
            </ul>
          </Reveal>
          <Reveal delay={100}>
            <h2 className="text-3xl font-semibold">How we label wallets</h2>
            <div className="mt-8 space-y-6">
              {labels.map(([t, d]) => (
                <div key={t}>
                  <div className="font-medium">{t}</div>
                  <p className="mt-1 text-sm text-ink-muted">{d}</p>
                </div>
              ))}
            </div>
          </Reveal>
        </div>
      </section>
      <section className="mx-auto max-w-3xl px-6 py-24 text-muted-foreground">
        <Reveal>
          <p>
            PnL uses first-in-first-out cost basis and accounts for partial exits and fees where
            data allows. Transfers, missing prices and incomplete history reduce confidence and are
            shown as such. Smart money discovery is currently in development and scheduled for
            post-MVP release in Q1 2027. It is not an active feature in the current December 2026
            MVP. The current MVP already screens tracked transactions for zero-noise MEV filtering,
            micro-SOL dusting and address-poisoning patterns, and attaches 1-hop OFAC / mixer /
            bridge counterparty exposure to every dossier.
          </p>
        </Reveal>
      </section>
    </MarketingLayout>
  );
}
