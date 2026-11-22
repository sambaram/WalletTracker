import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowRight, ArrowUpRight } from "lucide-react";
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
      { title: "CADELYT — See Wallets Moving Solana" },
      { name: "description", content: "Track Solana wallets, investigate on-chain behavior, and get alerts when the wallets you follow make a move." },
      { property: "og:title", content: "CADELYT — See Wallets Moving Solana" },
      { property: "og:description", content: "Solana wallet tracking, smart money research and transaction alerts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Home,
});

const capabilities = [
  {
    num: "01",
    tag: "SURVEILLANCE",
    title: "Wallet Tracking",
    desc: "Index any public Solana address instantly. Real-time telemetry monitoring starts the exact microsecond you register.",
  },
  {
    num: "02",
    tag: "ISOLATION",
    title: "Observed-Only MEV Forensics",
    desc: "Multi-pass transaction heuristics filter out noise, arbitrage bots, and liquidations with 0 SOL debit attribution.",
  },
  {
    num: "03",
    tag: "DISPATCH",
    title: "Instant Transaction Alerts",
    desc: "High-conviction alerts delivered straight to your Telegram and private dashboard drawer without latency.",
  },
  {
    num: "04",
    tag: "ACCOUNTING",
    title: "SPL Balance Deltas",
    desc: "Track precision token mint flows, LP pool entries, and whale token migrations directly across all Solana DEXes.",
  },
  {
    num: "05",
    tag: "ROADMAP",
    title: "Smart Money Index (Q1 2027)",
    desc: "Rigorous quantitative wallet profiling backed by verifiable statistical sample sizes and transparent methodology.",
  },
];

const pillars = [
  {
    step: "PHASE I",
    title: "Zero-Knowledge Ingestion",
    desc: "Connect any Solana wallet or paste a public key. Non-custodial, no private keys, zero password friction.",
  },
  {
    step: "PHASE II",
    title: "Checkpoint Isolation",
    desc: "A verifiable slot checkpoint isolates genuine forward actions, preventing misleading retroactive history fees.",
  },
  {
    step: "PHASE III",
    title: "Forensics Audit",
    desc: "10-section deep forensic extraction: compute units, instruction logs, MEV tips, and net lamport delta.",
  },
  {
    step: "PHASE IV",
    title: "Targeted Dispatch",
    desc: "Sub-second notifications via encrypted Telegram outbox and real-time WebSocket dashboard streaming.",
  },
];

function Home() {
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const { session } = useSession();
  const navigate = useNavigate();

  return (
    <MarketingLayout>
      {/* Dulcedo-Inspired Full-Screen Editorial Hero */}
      <section className="relative mx-auto max-w-7xl px-8 pt-28 pb-20 md:px-12 md:pt-40 md:pb-32">
        <div className="mx-auto max-w-5xl">
          {/* Eyebrow badge */}
          <div className="rise mb-8 inline-flex items-center gap-3 rounded-full border border-white/[0.12] bg-white/[0.03] px-5 py-2 backdrop-blur-xl">
            <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
            <span className="font-mono text-xs uppercase tracking-[0.25em] text-zinc-300">
              SOLANA INTELLIGENCE SYSTEM
            </span>
          </div>

          {/* Canonical Slogan in Massive Dulcedo Editorial Typography */}
          <h1 className="display rise text-white tracking-[-0.055em] font-normal leading-[0.92]">
            See Wallets <br className="hidden md:block" />
            <span className="editorial-serif italic font-light text-zinc-300">Moving</span> Solana.
          </h1>

          <p
            className="rise mt-10 max-w-2xl text-lg md:text-xl font-light leading-relaxed text-zinc-400"
            style={{ animationDelay: "140ms" }}
          >
            Real-time on-chain surveillance, capital rotation telemetry, and immediate execution alerts when influential wallets make a move.
          </p>

          <div
            className="rise mt-12 flex flex-wrap items-center gap-5"
            style={{ animationDelay: "240ms" }}
          >
            {session ? (
              <Button
                asChild
                size="lg"
                className="h-14 px-10 rounded-full bg-white text-black hover:bg-zinc-200 text-sm font-semibold tracking-wide transition-all cursor-pointer shadow-[0_10px_35px_-10px_rgba(255,255,255,0.4)]"
              >
                <Link to="/dashboard">Enter Terminal</Link>
              </Button>
            ) : (
              <Button
                size="lg"
                className="h-14 px-10 rounded-full bg-white text-black hover:bg-zinc-200 text-sm font-semibold tracking-wide transition-all cursor-pointer shadow-[0_10px_35px_-10px_rgba(255,255,255,0.4)]"
                onClick={() => setWalletModalOpen(true)}
              >
                Start Tracking
              </Button>
            )}
            <Button
              asChild
              size="lg"
              variant="outline"
              className="h-14 px-10 rounded-full border-white/20 bg-transparent text-sm font-medium text-white hover:border-white hover:bg-white/5 transition-all"
            >
              <Link to="/wallet-intelligence" className="flex items-center gap-2">
                Explore Platform <ArrowUpRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>

          {/* Quick Wallet Search Bar */}
          <div className="rise mt-16" style={{ animationDelay: "320ms" }}>
            <HeroWalletSearch onStartTracking={() => setWalletModalOpen(true)} />
          </div>
        </div>

        {/* Live Interface Preview */}
        <div className="rise mt-28 md:mt-36" style={{ animationDelay: "400ms" }}>
          <ProductPreview />
        </div>
      </section>

      {/* Editorial Capabilities Grid */}
      <section className="border-t border-white/[0.08] bg-black">
        <div className="mx-auto max-w-7xl px-8 py-32 md:px-12 md:py-44">
          <Reveal>
            <div className="editorial-eyebrow mb-6">CAPABILITIES // 01</div>
            <h2 className="max-w-4xl text-4xl md:text-6xl font-normal tracking-tight text-white leading-tight">
              Everything you need to follow high-conviction capital.{" "}
              <span className="editorial-serif italic text-zinc-400">Nothing you don't.</span>
            </h2>
          </Reveal>

          <div className="mt-20 grid gap-px overflow-hidden rounded-3xl border border-white/[0.08] bg-white/[0.06] md:grid-cols-3">
            {capabilities.map((c, i) => (
              <Reveal
                key={c.num}
                delay={i * 80}
                className="group bg-black p-10 md:p-12 transition-all duration-500 hover:bg-zinc-950 flex flex-col justify-between min-h-[300px]"
              >
                <div>
                  <div className="flex items-center justify-between text-xs font-mono text-zinc-500">
                    <span>{c.num}</span>
                    <span className="tracking-widest uppercase">{c.tag}</span>
                  </div>
                  <h3 className="mt-8 text-2xl font-medium tracking-tight text-white group-hover:text-zinc-200 transition-colors">
                    {c.title}
                  </h3>
                  <p className="mt-4 text-sm font-light leading-relaxed text-zinc-400">
                    {c.desc}
                  </p>
                </div>
                <div className="pt-8">
                  <span className="h-1 w-8 bg-zinc-800 group-hover:w-16 group-hover:bg-white transition-all duration-500 block" />
                </div>
              </Reveal>
            ))}

            <div className="flex flex-col justify-between bg-black p-10 md:p-12">
              <div>
                <span className="text-xs font-mono text-zinc-500">06 // RESEARCH</span>
                <h3 className="mt-8 text-2xl font-medium text-white">Continuous Innovation</h3>
                <p className="mt-4 text-sm font-light leading-relaxed text-zinc-400">
                  Read our published technical whitepapers and forensic evaluation frameworks.
                </p>
              </div>
              <div className="pt-8">
                <Link
                  to="/smart-money"
                  className="group flex items-center gap-3 text-sm font-medium tracking-wide text-white hover:text-zinc-300"
                >
                  Read Roadmap <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-2" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Editorial Execution Pipeline */}
      <section className="border-t border-white/[0.08] bg-black">
        <div className="mx-auto max-w-7xl px-8 py-32 md:px-12 md:py-44">
          <Reveal>
            <div className="editorial-eyebrow mb-6">ARCHITECTURE // 02</div>
            <h2 className="text-4xl md:text-6xl font-normal tracking-tight text-white">
              The Forensic Pipeline
            </h2>
          </Reveal>

          <div className="mt-20 grid gap-12 md:grid-cols-4">
            {pillars.map((p, i) => (
              <Reveal
                key={p.step}
                delay={i * 90}
                className="group border-t border-white/[0.12] pt-8 transition-colors duration-500 hover:border-white space-y-4"
              >
                <div className="text-xs font-mono tracking-widest text-zinc-500">{p.step}</div>
                <h3 className="text-xl font-medium tracking-tight text-white">{p.title}</h3>
                <p className="text-sm font-light leading-relaxed text-zinc-400">{p.desc}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Membership & Subscription Section */}
      <section className="border-t border-white/[0.08] bg-black px-8 py-32 md:px-12 md:py-44">
        <div className="mx-auto max-w-5xl">
          <Reveal className="text-center">
            <div className="editorial-eyebrow mb-6">MEMBERSHIP // 03</div>
            <h2 className="text-4xl md:text-6xl font-normal tracking-tight text-white">
              Simple, transparent access
            </h2>
            <p className="mt-6 text-lg font-light text-zinc-400">
              Start free. Upgrade as your high-conviction portfolio expands.
            </p>
          </Reveal>
          <div className="mt-20">
            <PricingTable />
          </div>
        </div>
      </section>

      {/* Verifiability & Manifesto Section */}
      <section className="border-t border-white/[0.08] bg-zinc-950">
        <div className="mx-auto grid max-w-7xl gap-16 px-8 py-32 md:grid-cols-2 md:px-12 md:py-44">
          <Reveal>
            <div className="editorial-eyebrow mb-6">INTEGRITY // 04</div>
            <h2 className="text-4xl md:text-5xl font-normal tracking-tight text-white leading-tight">
              Evidence first. <br />
              <span className="editorial-serif italic text-zinc-400">Always verified.</span>
            </h2>
          </Reveal>
          <Reveal delay={120} className="space-y-6 text-base font-light leading-relaxed text-zinc-400">
            <p>
              All telemetry feeds directly from verified Solana RPC nodes and sub-millisecond websocket streams. Every transaction is labeled as an observed on-chain fact or a deterministic rule verdict.
            </p>
            <p>
              When a transaction lacks explicit program evidence, CADELYT refuses to guess, classifying it as "Unlabeled" rather than fabricating artificial volume.
            </p>
            <p>
              Zero compromises on cryptographic integrity. Your keys never leave your device.
            </p>
          </Reveal>
        </div>
      </section>

      {/* Final Editorial Call to Action */}
      <section className="border-t border-white/[0.08] bg-black px-8 py-36 md:py-52 text-center">
        <Reveal>
          <div className="editorial-eyebrow mb-6">GET STARTED</div>
          <h2 className="display text-white tracking-[-0.055em] font-normal">
            See Wallets <span className="editorial-serif italic text-zinc-400">Moving</span> Solana.
          </h2>
          <p className="mx-auto mt-8 max-w-xl text-lg font-light text-zinc-400">
            Connect your wallet to observe and track influential Solana capital rotations today.
          </p>
          <div className="mt-12 flex justify-center">
            {session ? (
              <Button
                asChild
                size="lg"
                className="h-14 px-12 rounded-full bg-white text-black hover:bg-zinc-200 text-sm font-semibold tracking-wide transition-all cursor-pointer shadow-[0_10px_35px_-10px_rgba(255,255,255,0.4)]"
              >
                <Link to="/dashboard">Enter Terminal</Link>
              </Button>
            ) : (
              <Button
                size="lg"
                className="h-14 px-12 rounded-full bg-white text-black hover:bg-zinc-200 text-sm font-semibold tracking-wide transition-all cursor-pointer shadow-[0_10px_35px_-10px_rgba(255,255,255,0.4)]"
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
}
