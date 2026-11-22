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
      <section className="relative mx-auto max-w-7xl px-6 pb-24 pt-24 md:pt-36">
        <div className="mx-auto max-w-5xl text-center">
          <div className="rise editorial-eyebrow mb-6 inline-flex items-center gap-2 rounded-full border border-white/[0.12] bg-white/[0.03] px-4 py-1.5 backdrop-blur-md">
            <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
            <span>SOLANA INTELLIGENCE TERMINAL</span>
          </div>
          
          <h1 className="display rise tracking-[-0.05em] font-semibold text-white">
            See Wallets Moving Solana.
          </h1>
          
          <p className="rise mx-auto mt-8 max-w-2xl text-lg font-light leading-relaxed text-zinc-400 md:text-xl" style={{ animationDelay: "120ms" }}>
            Real-time on-chain surveillance, capital rotation telemetry, and immediate execution alerts when influential wallets make a move.
          </p>

          <div className="rise mt-10 flex flex-wrap items-center justify-center gap-4" style={{ animationDelay: "220ms" }}>
            {session ? (
              <Button asChild size="lg" className="press h-12 rounded-full bg-white px-8 text-sm font-medium text-black hover:bg-zinc-200">
                <Link to="/dashboard">Open dashboard</Link>
              </Button>
            ) : (
              <Button
                size="lg"
                className="press h-12 rounded-full bg-white px-8 text-sm font-medium text-black hover:bg-zinc-200"
                onClick={() => setWalletModalOpen(true)}
              >
                Start Tracking
              </Button>
            )}
            <Button
              asChild
              size="lg"
              variant="outline"
              className="press h-12 rounded-full border-white/20 bg-transparent px-8 text-sm font-medium text-white hover:border-white hover:bg-white/5"
            >
              <Link to="/wallet-intelligence">Explore Features</Link>
            </Button>
          </div>

          <div className="rise mt-12" style={{ animationDelay: "300ms" }}>
            <HeroWalletSearch onStartTracking={() => setWalletModalOpen(true)} />
          </div>
        </div>

        <div className="rise mx-auto mt-24 max-w-5xl" style={{ animationDelay: "380ms" }}>
          <ProductPreview />
        </div>
      </section>

      <section className="border-t border-white/[0.08] bg-black">
        <div className="mx-auto max-w-7xl px-6 py-28 md:py-36">
          <Reveal>
            <div className="editorial-eyebrow mb-4">CAPABILITIES</div>
            <h2 className="max-w-3xl text-4xl font-semibold tracking-tight md:text-6xl text-white">
              Everything you need to follow a wallet. Nothing you don't.
            </h2>
          </Reveal>
          <div className="mt-20 grid gap-px overflow-hidden rounded-2xl border border-white/[0.1] bg-white/[0.08] md:grid-cols-3">
            {capabilities.map(([t, d], i) => (
              <Reveal key={t} delay={i * 80} className="group bg-black p-10 transition-colors duration-500 hover:bg-zinc-950">
                <div className="tabular text-xs font-mono tracking-widest text-zinc-500">0{i + 1} // ARCHITECTURE</div>
                <h3 className="mt-8 text-xl font-medium tracking-tight text-white">{t}</h3>
                <p className="mt-3 text-sm font-light leading-relaxed text-zinc-400">{d}</p>
              </Reveal>
            ))}
            <div className="flex items-end bg-black p-10">
              <Link to="/smart-money" className="group flex items-center gap-3 text-sm font-medium tracking-wide text-white hover:text-zinc-300">
                Read the methodology <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1.5" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="border-t border-white/[0.08] bg-black text-white">
        <div className="mx-auto max-w-7xl px-6 py-28 md:py-36">
          <Reveal>
            <div className="editorial-eyebrow mb-4">EXECUTION PIPELINE</div>
            <h2 className="text-4xl font-semibold tracking-tight md:text-6xl text-white">How it works</h2>
          </Reveal>
          <div className="mt-20 grid gap-12 md:grid-cols-4">
            {steps.map(([t, d], i) => (
              <Reveal key={t} delay={i * 100} className="group border-t border-white/[0.15] pt-8 transition-colors duration-500 hover:border-white">
                <div className="tabular text-xs font-mono tracking-widest text-zinc-500">PHASE 0{i + 1}</div>
                <h3 className="mt-4 text-xl font-medium tracking-tight text-white">{t}</h3>
                <p className="mt-3 text-sm font-light leading-relaxed text-zinc-400">{d}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="border-t border-white/[0.08] bg-black px-6 py-28 md:py-36">
        <div className="mx-auto max-w-5xl">
          <Reveal className="text-center">
            <div className="editorial-eyebrow mb-4">SUBSCRIPTION TIERS</div>
            <h2 className="text-4xl font-semibold tracking-tight md:text-6xl text-white">Simple, transparent pricing</h2>
            <p className="mt-5 text-lg font-light text-zinc-400">Start free. Upgrade when your watchlist grows.</p>
          </Reveal>
          <div className="mt-16"><PricingTable /></div>
        </div>
      </section>

      <section className="border-t border-white/[0.08] bg-zinc-950">
        <div className="mx-auto grid max-w-7xl gap-16 px-6 py-28 md:grid-cols-2 md:py-36">
          <Reveal>
            <div className="editorial-eyebrow mb-4">VERIFIABILITY</div>
            <h2 className="text-4xl font-semibold tracking-tight md:text-5xl text-white">Evidence first. Always labeled.</h2>
          </Reveal>
          <Reveal delay={120} className="space-y-6 text-base font-light leading-relaxed text-zinc-400">
            <p>Data comes directly from Solana RPC validators and high-throughput websocket pipelines. Every metric is strictly labeled as an observed fact, an estimate, or a heuristic score.</p>
            <p>A token transfer is never assumed to be an automated buy or sell without cryptographic proof. When evidence is insufficient, CADELYT displays "Unknown".</p>
            <p>Wallet scores evaluate verifiable transaction telemetry and sample size. Historical performance on-chain does not guarantee future results.</p>
          </Reveal>
        </div>
      </section>

      <section className="border-t border-white/[0.08] bg-black px-6 py-32 md:py-44 text-center">
        <Reveal>
          <div className="editorial-eyebrow mb-4">GET STARTED</div>
          <h2 className="text-5xl font-semibold tracking-tight md:text-7xl text-white">
            See Wallets Moving Solana.
          </h2>
          <p className="mx-auto mt-6 max-w-xl text-lg font-light text-zinc-400">
            Connect your wallet to begin tracking the most influential wallets on Solana today.
          </p>
          <div className="mt-12 flex justify-center">
            {session ? (
              <Button asChild size="lg" className="press h-12 rounded-full bg-white px-10 text-sm font-medium text-black hover:bg-zinc-200">
                <Link to="/dashboard">Open dashboard</Link>
              </Button>
            ) : (
              <Button
                size="lg"
                className="press h-12 rounded-full bg-white px-10 text-sm font-medium text-black hover:bg-zinc-200"
                onClick={() => setWalletModalOpen(true)}
              >
                Start Tracking
              </Button>
            )}
          </div>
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
