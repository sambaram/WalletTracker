import { createFileRoute, Link } from "@tanstack/react-router";
import { MarketingLayout, PageIntro } from "@/components/site/MarketingLayout";
import { Button } from "@/components/ui/button";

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
  ["Verified builds (solana-verify)", "Before tracking a token or program, you can check whether its deployed bytecode matches public source. CADELYT reads the Solana Verified Builds service (verify.osec.io) — the same index behind solana-verify — and compares the on-chain executable hash with the reproducible build hash. A verified build proves the bytecode matches the source at a pinned commit; it is not a code audit."],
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

        <section className="border-t pt-6">
          <h2 className="text-xl font-medium tracking-tight">Publishing a verified build</h2>
          <p className="mt-3 text-muted-foreground">
            Program teams verify from the repository the program was built from. Add{" "}
            <code className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[0.85em]">
              --remote
            </code>{" "}
            and the reproducible build runs on the verifier instead of your machine:
          </p>
          <pre className="mt-4 overflow-x-auto rounded-2xl border border-white/[0.08] bg-white/[0.03] p-4 text-xs leading-relaxed">
            <code className="font-mono">{`solana-verify verify-from-repo \\
  --remote -um \\
  --program-id <PROGRAM_ID> \\
  <REPOSITORY_URL>`}</code>
          </pre>
          <p className="mt-3 text-xs text-muted-foreground">
            Recent CLI releases deprecate <code className="font-mono">--remote</code> in favour of
            uploading the build PDA and then queuing the job with{" "}
            <code className="font-mono">solana-verify remote submit-job</code>.
          </p>
          <Button asChild className="mt-5 press">
            <Link to="/program-verification">Check a deployed program</Link>
          </Button>
        </section>
      </div>
    </MarketingLayout>
  );
}
