import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowRight, ArrowUpRight, Activity, Shield, Zap, Terminal, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MarketingLayout } from "@/components/site/MarketingLayout";
import { ProductPreview } from "@/components/site/ProductPreview";
import { PricingTable } from "@/components/site/PricingTable";
import { Reveal } from "@/components/site/Reveal";
import { useSession } from "@/hooks/use-session";
import { WalletConnectModal } from "@/components/wallet/WalletConnectModal";
import { HeroWalletSearch } from "@/components/site/HeroWalletSearch";
import { ScaleBentoGrid } from "@/components/site/ScaleBentoGrid";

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

function CadelytGridBackground() {
  return (
    <div className="absolute inset-0 pointer-events-none overflow-hidden -z-10 select-none">
      {/* 48px Cartesian Grid Pattern */}
      <div
        className="absolute inset-0 opacity-[0.045]"
        style={{
          backgroundImage: `
            linear-gradient(to right, #ffffff 1px, transparent 1px),
            linear-gradient(to bottom, #ffffff 1px, transparent 1px)
          `,
          backgroundSize: "48px 48px",
          maskImage: "radial-gradient(ellipse 75% 65% at 50% 20%, black 20%, transparent 85%)",
          WebkitMaskImage: "radial-gradient(ellipse 75% 65% at 50% 20%, black 20%, transparent 85%)",
        }}
      />

      {/* Coordinate Crosshairs (+) at Grid Nodes */}
      <svg className="absolute inset-0 w-full h-full opacity-[0.07]" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <pattern id="scale-crosshair-pattern" width="96" height="96" patternUnits="userSpaceOnUse">
            <path d="M 48 42 L 48 54 M 42 48 L 54 48" stroke="#ffffff" strokeWidth="1" strokeLinecap="round" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#scale-crosshair-pattern)" />
      </svg>

      {/* Ambient Top Spotlight Cone */}
      <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-[1100px] h-[550px] bg-gradient-to-b from-white/[0.12] via-zinc-400/[0.03] to-transparent blur-3xl pointer-events-none" />
    </div>
  );
}

const pillars = [
  {
    step: "PHASE I",
    subtitle: "INGESTION",
    title: "Zero-Knowledge Watchlist",
    desc: "Add any target Solana wallet. Pure non-custodial surveillance with zero wallet approval prompts or retroactive fee deductions.",
  },
  {
    step: "PHASE II",
    subtitle: "NOISE PURGE",
    title: "Deterministic MEV Filter",
    desc: "Quarantines circular arbitrage, back-run sandwiches, and dust pings. Separates institutional volume from micro-bot noise.",
  },
  {
    step: "PHASE III",
    subtitle: "FORENSICS",
    title: "Address Reconnaissance",
    desc: "Deep instruction extraction: net SPL balance changes, signer attribution, Jito MEV tips, and connected fund origin trees.",
  },
  {
    step: "PHASE IV",
    subtitle: "DISPATCH",
    title: "Sub-340ms Telegram Stream",
    desc: "Direct push notifications to your private Telegram channel with 1-click Solscan, DexScreener, and Photon links.",
  },
];

const tickerEvents = [
  "⚡ SUB-340MS TELEGRAM DISPATCH · DIRECT WSS PRIORITY STREAM",
  "⚡ PUMP.FUN INSIDER DETECTED · 14.5M DEZ ACCUMULATED BEFORE RAYDIUM POOL",
  "⚡ MEV NOISE QUARANTINED · CIRCULAR ARBITRAGE PURGED · CLEAN SIGNAL ONLY",
  "⚡ ADDRESS RECONNAISSANCE · DEV WALLET CO-FUNDING EXPOSED VIA FORENSICS",
  "⚡ TRUE NET SPL ACCOUNTING · 42,000 SOL JUPITER DCA · JITO TIP DECONSTRUCTED",
  "⚡ SOLANA MAINNET TELEMETRY · 2,840 TPS · ZERO RETROACTIVE NOISE",
];

function Home() {
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const { session } = useSession();
  const navigate = useNavigate();

  return (
    <MarketingLayout>
      {/* Editorial Header Status Strip */}
      <div className="border-b border-white/[0.06] bg-black/60 backdrop-blur-xl relative z-20">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-8 py-2.5 text-xs font-mono text-zinc-400 md:px-12">
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-2 text-zinc-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              CADELYT // SOLANA TELEMETRY
            </span>
            <span className="hidden sm:inline text-zinc-600">·</span>
            <span className="hidden sm:inline text-zinc-400">NETWORK: SOLANA MAINNET</span>
          </div>
          <div className="flex items-center gap-4 text-zinc-400">
            <span className="hidden md:inline text-zinc-500">DISPATCH: &lt;340MS</span>
            <span className="text-white font-medium">SLOT SYNCED</span>
          </div>
        </div>
      </div>

      {/* Scale AI Monumental Hero Section */}
      <section className="relative mx-auto max-w-7xl px-8 pt-24 pb-20 md:px-12 md:pt-36 md:pb-32 overflow-hidden">
        {/* Scale AI Cartesian Matrix Grid & Spotlight */}
        <CadelytGridBackground />

        {/* Technical Coordinate Stamps */}
        <div className="hidden lg:flex items-center justify-between font-mono text-[11px] text-zinc-600 tracking-wider mb-8 select-none">
          <span>// 37.7749° N, 122.4194° W · SOLANA MAINNET-BETA</span>
          <span>QUICKNODE WSS · 2,840 TPS · ZERO-KNOWLEDGE NON-CUSTODIAL</span>
        </div>

        <div className="mx-auto max-w-5xl text-center md:text-left">
          {/* Scale AI Eyebrow Badge with Slogan Anchor */}
          <div className="rise mb-8 inline-flex items-center gap-3 rounded-full border border-white/[0.14] bg-white/[0.04] px-5 py-2 backdrop-blur-xl">
            <span className="h-2 w-2 rounded-full bg-emerald-400 scale-live-pulse" />
            <span className="font-mono text-xs uppercase tracking-[0.18em] text-zinc-300 font-medium">
              SOLANA CAPITAL INTELLIGENCE // SEE WALLETS, NOT NOISE
            </span>
          </div>

          {/* Canonical Slogan in Monumental Dulcedo Typography */}
          <h1 className="display rise text-white tracking-[-0.055em] font-normal leading-[0.92]">
            See Wallets <br className="hidden md:block" />
            <span className="editorial-serif italic font-light text-zinc-300">Moving</span> Solana.
          </h1>

          <p
            className="rise mt-10 max-w-2xl text-lg md:text-xl font-light leading-relaxed text-zinc-400"
            style={{ animationDelay: "140ms" }}
          >
            Sub-340ms Telegram alert dispatch, automated MEV noise quarantining, and deep address forensics on Solana. Follow smart money and insider accumulation with zero bot spam.
          </p>

          <div
            className="rise mt-12 flex flex-wrap items-center justify-center md:justify-start gap-4"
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
              className="h-14 px-10 rounded-full border border-white/20 bg-white/[0.02] hover:bg-white/[0.08] hover:border-white/40 text-sm font-medium text-white transition-all"
            >
              <Link to="/wallet-intelligence" className="flex items-center gap-2 font-sans">
                Explore Intelligence <ArrowUpRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>

          {/* Quick Wallet Search Bar */}
          <div className="rise mt-16" style={{ animationDelay: "320ms" }}>
            <HeroWalletSearch onStartTracking={() => setWalletModalOpen(true)} />
          </div>
        </div>

        {/* Live Interface Preview Console */}
        <div className="rise mt-24 md:mt-32" style={{ animationDelay: "400ms" }}>
          <ProductPreview />
        </div>
      </section>

      {/* Infinite Horizontal Telemetry Ticker */}
      <section className="relative overflow-hidden border-y border-white/[0.08] bg-black py-4">
        <div className="animate-marquee whitespace-nowrap">
          <div className="flex items-center gap-12 font-mono text-xs tracking-wide text-zinc-300 uppercase font-light">
            {tickerEvents.map((evt, idx) => (
              <span key={`ticker-1-${idx}`} className="flex items-center gap-4">
                <span className="text-white font-medium">{evt}</span>
                <span className="text-zinc-700">///</span>
              </span>
            ))}
          </div>
          <div className="flex items-center gap-12 font-mono text-xs tracking-wide text-zinc-300 uppercase font-light ml-12">
            {tickerEvents.map((evt, idx) => (
              <span key={`ticker-2-${idx}`} className="flex items-center gap-4">
                <span className="text-white font-medium">{evt}</span>
                <span className="text-zinc-700">///</span>
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Scale AI 4-Card Master Bento Grid Section */}
      <section className="border-b border-white/[0.08] bg-black relative">
        <ScaleBentoGrid />
      </section>

      {/* Scale AI Technical Isolation Gates Pipeline */}
      <section className="border-b border-white/[0.08] bg-black">
        <div className="mx-auto max-w-7xl px-8 py-32 md:px-12 md:py-44">
          <Reveal>
            <div className="editorial-eyebrow mb-6">ARCHITECTURE // 02</div>
            <h2 className="text-4xl md:text-6xl font-normal tracking-tight text-white">
              The Forensic Pipeline
            </h2>
            <p className="mt-6 max-w-2xl text-lg font-light text-zinc-400">
              Four sequential isolation gates ensure that every notification represents a genuine forward action.
            </p>
          </Reveal>

          <div className="mt-20 grid gap-10 md:grid-cols-4">
            {pillars.map((p, i) => (
              <Reveal
                key={p.step}
                delay={i * 90}
                className="group border-t border-white/[0.12] pt-8 transition-all duration-500 hover:border-white space-y-4 text-left"
              >
                <div className="flex items-center justify-between text-xs font-mono tracking-wide text-zinc-400 font-medium">
                  <span className="text-white">{p.step}</span>
                  <span className="text-zinc-500">// {p.subtitle}</span>
                </div>
                <h3 className="text-xl font-medium tracking-tight text-white">{p.title}</h3>
                <p className="text-sm font-light leading-relaxed text-zinc-400">{p.desc}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Membership & Subscription Section */}
      <section className="border-b border-white/[0.08] bg-black px-8 py-32 md:px-12 md:py-44">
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

      {/* Verifiability & Integrity Section */}
      <section className="border-b border-white/[0.08] bg-[#050507]">
        <div className="mx-auto grid max-w-7xl gap-16 px-8 py-32 md:grid-cols-2 md:px-12 md:py-44 text-left">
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
      <section className="bg-black px-8 py-36 md:py-52 text-center">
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
