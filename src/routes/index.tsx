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
import { LusionExperience } from "@/components/site/LusionExperience";
import { WhaleRadar } from "@/components/site/WhaleRadar";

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
    tag: "PRIORITY_DISPATCH",
    title: "Sub-340ms Telegram Pipeline",
    desc: "Direct QuickNode WSS stream fires instant encrypted alerts straight to your Telegram before copy-trade bots flood the mempool. Catch Pump.fun insider moves at block zero.",
  },
  {
    num: "02",
    tag: "NOISE_QUARANTINE",
    title: "MEV & Noise Quarantining",
    desc: "Multi-pass deterministic filtering purges circular sandwich arbitrage, bot wash pings, and dust liquidations. Alert only on high-conviction clean capital moves ($500+).",
  },
  {
    num: "03",
    tag: "ADDRESS_FORENSICS",
    title: "On-Chain Reconnaissance",
    desc: "Trace wallet fund genealogy back to CEX withdrawal origins, unmask coordinated insider dev clusters, and analyze net win-rates after Jito MEV tips.",
  },
  {
    num: "04",
    tag: "SPL_ACCOUNTING",
    title: "True Net Balance Deltas",
    desc: "Exact lamport-level token math across Raydium, Pump.fun, and Orca CPMM pools. Never get deceived by multi-hop inner instruction volume spoofing.",
  },
  {
    num: "05",
    tag: "SMART_MONEY_RADAR",
    title: "Insider Accumulation Radar",
    desc: "Real-time detection of high-conviction pre-launch buys and smart money rotations across Solana with zero retroactive fee distortion.",
  },
  {
    num: "06",
    tag: "CRYPTOGRAPHIC_PROOF",
    title: "Zero-Knowledge Non-Custodial",
    desc: "Surveillance requires zero private keys, zero signature permissions, and zero tracking cookies. Pure verifiable on-chain telemetry.",
  },
];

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
      <LusionExperience />
      {/* Editorial Header Status Strip */}
      <div className="border-b border-white/[0.08] bg-black/85 backdrop-blur-xl relative z-10">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-8 py-2.5 text-xs font-sans text-zinc-300 md:px-12">
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-2 text-white font-medium">
              <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
              CADELYT // SOLANA TELEMETRY
            </span>
            <span className="hidden sm:inline text-zinc-600">·</span>
            <span className="hidden sm:inline text-zinc-300">Network: Solana Mainnet</span>
          </div>
          <div className="flex items-center gap-4 text-zinc-300">
            <span className="hidden md:inline text-zinc-300 font-medium">Dispatch: &lt;340ms</span>
            <span className="text-white font-semibold">Slot Synced</span>
          </div>
        </div>
      </div>

      {/* Dulcedo-Inspired Full-Screen Editorial Hero */}
      <section className="relative mx-auto max-w-7xl px-8 pt-24 pb-20 md:px-12 md:pt-36 md:pb-32">
        {/* Protective deep dark gradient backing behind typography for 100% razor-sharp contrast */}
        <div className="pointer-events-none absolute -inset-y-12 -left-12 w-full md:w-[65%] bg-gradient-to-r from-black via-black/90 to-transparent z-0 blur-2xl opacity-95" />

        <div className="relative z-10 mx-auto max-w-5xl text-center md:text-left">
          {/* Eyebrow badge */}
          <div className="rise mb-8 inline-flex items-center gap-3 rounded-full border border-white/[0.14] bg-white/[0.04] px-5 py-2 backdrop-blur-2xl shadow-[0_4px_20px_rgba(0,0,0,0.5)]">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_10px_rgba(52,211,153,0.8)]" />
            <span className="font-sans text-xs uppercase tracking-[0.18em] text-white/95 font-semibold drop-shadow-sm">
              SOLANA CAPITAL INTELLIGENCE
            </span>
          </div>

          {/* Canonical Slogan in Monumental Dulcedo Editorial Typography */}
          <h1 className="display rise tracking-[-0.055em] font-normal leading-[0.92]">
            <span className="bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-[0_2px_18px_rgba(255,255,255,0.2)]">See Wallets</span> <br className="hidden md:block" />
            <span className="editorial-serif italic font-light bg-gradient-to-b from-white via-zinc-200 to-zinc-400 bg-clip-text text-transparent drop-shadow-sm">Moving</span>{" "}
            <span className="bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-[0_2px_18px_rgba(255,255,255,0.2)]">Solana.</span>
          </h1>

          <p
            className="rise mt-10 max-w-2xl text-lg md:text-xl font-normal leading-relaxed text-zinc-200 drop-shadow-[0_1px_4px_rgba(0,0,0,0.8)]"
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
              <Link to="/wallet-intelligence" className="flex items-center gap-2">
                Explore Intelligence <ArrowUpRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>

          {/* Quick Wallet Search Bar */}
          <div className="rise mt-16" style={{ animationDelay: "320ms" }}>
            <HeroWalletSearch onStartTracking={() => setWalletModalOpen(true)} />
          </div>

          <div className="rise mt-14" style={{ animationDelay: "360ms" }}>
            <WhaleRadar />
          </div>
        </div>

        {/* Live Interface Preview */}
        <div className="rise mt-24 md:mt-32" style={{ animationDelay: "400ms" }}>
          <ProductPreview />
        </div>
      </section>

      {/* Infinite Horizontal Telemetry Ticker */}
      <section className="relative overflow-hidden border-y border-white/[0.08] bg-black py-4">
        <div className="animate-marquee whitespace-nowrap">
          <div className="flex items-center gap-12 font-sans text-xs tracking-wide text-zinc-300 uppercase font-light">
            {tickerEvents.map((evt, idx) => (
              <span key={`ticker-1-${idx}`} className="flex items-center gap-4">
                <span className="text-white font-medium">{evt}</span>
                <span className="text-zinc-700">///</span>
              </span>
            ))}
          </div>
          <div className="flex items-center gap-12 font-sans text-xs tracking-wide text-zinc-300 uppercase font-light ml-12">
            {tickerEvents.map((evt, idx) => (
              <span key={`ticker-2-${idx}`} className="flex items-center gap-4">
                <span className="text-white font-medium">{evt}</span>
                <span className="text-zinc-700">///</span>
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Editorial Capabilities Comp-Card Grid */}
      <section className="border-b border-white/[0.08] bg-black/80 backdrop-blur-xl relative z-10">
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
                className="group bg-black p-10 md:p-12 transition-all duration-500 hover:bg-[#070709] flex flex-col justify-between min-h-[320px]"
              >
                <div>
                  <div className="flex items-center justify-between text-xs font-sans text-zinc-400">
                    <span className="text-white font-medium">{c.num}</span>
                    <span className="tracking-wide uppercase font-medium">{c.tag}</span>
                  </div>
                  <h3 className="mt-8 text-2xl font-medium tracking-tight text-white group-hover:text-zinc-200 transition-colors">
                    {c.title}
                  </h3>
                  <p className="mt-4 text-sm font-light leading-relaxed text-zinc-400">
                    {c.desc}
                  </p>
                </div>
                <div className="pt-8">
                  <span className="h-0.5 w-8 bg-zinc-800 group-hover:w-16 group-hover:bg-white transition-all duration-500 block" />
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Editorial Execution Pipeline */}
      <section className="border-b border-white/[0.08] bg-black/80 backdrop-blur-xl relative z-10">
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
                className="group border-t border-white/[0.12] pt-8 transition-all duration-500 hover:border-white space-y-4"
              >
                <div className="flex items-center justify-between text-xs font-sans tracking-wide text-zinc-400 font-medium">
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
      <section className="border-b border-white/[0.08] bg-black/85 backdrop-blur-xl relative z-10 px-8 py-32 md:px-12 md:py-44">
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
      <section className="border-b border-white/[0.08] bg-[#050507]">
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
      <section className="relative z-10 bg-black/90 backdrop-blur-2xl border-t border-white/[0.08] px-8 py-36 md:py-52 text-center">
        <Reveal>
          <div className="editorial-eyebrow mb-6">GET STARTED</div>
          <h2 className="display tracking-[-0.055em] font-normal">
            <span className="bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-[0_2px_18px_rgba(255,255,255,0.2)]">See Wallets</span>{" "}
            <span className="editorial-serif italic font-light bg-gradient-to-b from-white via-zinc-200 to-zinc-400 bg-clip-text text-transparent drop-shadow-sm">Moving</span>{" "}
            <span className="bg-gradient-to-b from-white via-white/95 to-white/70 bg-clip-text text-transparent drop-shadow-[0_2px_18px_rgba(255,255,255,0.2)]">Solana.</span>
          </h2>
          <p className="mx-auto mt-8 max-w-xl text-lg font-normal text-zinc-200 drop-shadow-[0_1px_4px_rgba(0,0,0,0.8)]">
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
