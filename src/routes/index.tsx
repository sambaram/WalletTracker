import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MarketingLayout } from "@/components/site/MarketingLayout";
import { ProductPreview } from "@/components/site/ProductPreview";
import { PricingTable } from "@/components/site/PricingTable";
import { Reveal } from "@/components/site/Reveal";
import { useSession } from "@/hooks/use-session";
import { WalletConnectModal } from "@/components/wallet/WalletConnectModal";
import { HeroWalletSearch } from "@/components/site/HeroWalletSearch";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "CADELYT — See the wallets moving Solana" },
      { name: "description", content: "Track Solana wallets, investigate on-chain behavior, and get alerts when the wallets you follow make a move." },
      { property: "og:title", content: "CADELYT — See the wallets moving Solana" },
      { property: "og:description", content: "Solana wallet tracking, smart money research and transaction alerts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Home,
});

const capabilities = [
  ["Wallet tracking", "Add any public Solana address, label it, tag it, and keep a clean watchlist."],
  ["Smart money analytics", "Sample-size aware metrics with a transparent, documented methodology."],
  ["Transaction alerts", "In-app notifications for new qualifying activity, with optional Telegram."],
  ["Token intelligence", "See which tokens a wallet touches, classified from token-flow evidence."],
  ["Historical activity", "Browse prior transactions with explorer links and classification confidence."],
];

const steps = [
  ["Add a wallet", "Paste a public address. No keys, no seed phrases — ever."],
  ["Monitor activity", "A monitoring checkpoint is set so only new activity counts."],
  ["Investigate evidence", "Inspect swaps, transfers and tokens with confidence labels."],
  ["Receive alerts", "Get notified in-app, and optionally on Telegram."],
];

function Home() {
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const { session } = useSession();
  const navigate = useNavigate();

  return (
    <MarketingLayout>
      <section className="mx-auto max-w-7xl px-6 pb-20 pt-20 md:pt-28">
        <div className="mx-auto max-w-4xl text-center">
          <h1 className="display rise">See the wallets moving Solana.</h1>
          <p className="rise mx-auto mt-7 max-w-xl text-lg text-muted-foreground" style={{ animationDelay: "100ms" }}>
            Track on-chain activity, investigate wallet behavior, and receive alerts when the wallets you follow make a move.
          </p>
          <div className="rise mt-10 flex justify-center gap-3" style={{ animationDelay: "200ms" }}>
            {session ? (
              <Button asChild size="lg" className="press"><Link to="/dashboard">Open dashboard</Link></Button>
            ) : (
              <Button size="lg" className="press" onClick={() => setWalletModalOpen(true)}>Start Tracking</Button>
            )}
            <Button asChild size="lg" variant="outline" className="press"><Link to="/wallet-intelligence">Explore Features</Link></Button>
          </div>

          <div className="rise mt-8" style={{ animationDelay: "260ms" }}>
            <HeroWalletSearch onStartTracking={() => setWalletModalOpen(true)} />
          </div>
        </div>
        <div className="rise mx-auto mt-20 max-w-5xl" style={{ animationDelay: "320ms" }}>
          <ProductPreview />
        </div>
      </section>

      <section className="border-t bg-secondary">
        <div className="mx-auto max-w-7xl px-6 py-24">
          <Reveal><h2 className="max-w-2xl text-4xl font-semibold md:text-5xl">Everything you need to follow a wallet. Nothing you don't.</h2></Reveal>
          <div className="mt-16 grid gap-px overflow-hidden rounded-xl border bg-border md:grid-cols-3">
            {capabilities.map(([t, d], i) => (
              <Reveal key={t} delay={i * 60} className="bg-background p-8">
                <div className="tabular text-xs text-subtle">0{i + 1}</div>
                <h3 className="mt-6 text-lg font-medium">{t}</h3>
                <p className="mt-2 text-sm text-muted-foreground">{d}</p>
              </Reveal>
            ))}
            <div className="flex items-end bg-ink p-8 text-ink-foreground">
              <Link to="/smart-money" className="group flex items-center gap-2 text-sm">
                Read the methodology <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="bg-ink text-ink-foreground">
        <div className="mx-auto max-w-7xl px-6 py-24">
          <Reveal><h2 className="text-4xl font-semibold md:text-5xl">How it works</h2></Reveal>
          <div className="mt-14 grid gap-10 md:grid-cols-4">
            {steps.map(([t, d], i) => (
              <Reveal key={t} delay={i * 80} className="border-t border-ink-border pt-6">
                <div className="tabular text-sm text-ink-muted">Step {i + 1}</div>
                <h3 className="mt-3 text-xl font-medium">{t}</h3>
                <p className="mt-2 text-sm text-ink-muted">{d}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-6 py-24">
        <Reveal className="text-center">
          <h2 className="text-4xl font-semibold md:text-5xl">Simple pricing</h2>
          <p className="mt-4 text-muted-foreground">Start free. Upgrade when your watchlist grows.</p>
        </Reveal>
        <div className="mt-14"><PricingTable /></div>
      </section>

      <section className="border-t bg-secondary">
        <div className="mx-auto grid max-w-7xl gap-12 px-6 py-24 md:grid-cols-2">
          <Reveal><h2 className="text-4xl font-semibold">Evidence first. Always labeled.</h2></Reveal>
          <Reveal delay={100} className="space-y-5 text-muted-foreground">
            <p>Data comes from Solana RPC and indexing providers. Every metric is labeled as an observed fact, an estimate, or a heuristic score.</p>
            <p>A token transfer is never assumed to be a buy or sell. When evidence is insufficient, CADELYT shows "Unknown".</p>
            <p>Wallet scores depend on sample size and data completeness. Historical performance does not guarantee future results.</p>
          </Reveal>
        </div>
      </section>

      <section className="mx-auto max-w-4xl px-6 py-28 text-center">
        <Reveal>
          <h2 className="text-5xl font-semibold">Start following the evidence.</h2>
          {session ? (
            <Button asChild size="lg" className="press mt-10"><Link to="/dashboard">Open dashboard</Link></Button>
          ) : (
            <Button size="lg" className="press mt-10" onClick={() => setWalletModalOpen(true)}>Start Tracking</Button>
          )}
        </Reveal>
      </section>

      <WalletConnectModal
        open={walletModalOpen}
        onOpenChange={setWalletModalOpen}
        isSignInFlow={true}
        onSuccess={() => navigate({ to: "/dashboard" })}
      />
    </MarketingLayout>
  );
}
