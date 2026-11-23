import * as React from "react";
import { useState, useRef, useCallback } from "react";
import { ArrowUpRight, Zap, Shield, Activity, Terminal, Send, Filter, CheckCircle2, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";

interface SpotlightCardProps {
  children: React.ReactNode;
  className?: string;
  badge?: string;
  tag?: string;
}

export function SpotlightBentoCard({ children, className = "", badge, tag }: SpotlightCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState({ x: 0, y: 0, opacity: 0 });

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (!cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    setCoords({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      opacity: 1,
    });
  }, []);

  const handleMouseLeave = useCallback(() => {
    setCoords((prev) => ({ ...prev, opacity: 0 }));
  }, []);

  return (
    <div
      ref={cardRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={cn(
        "group relative rounded-3xl p-[1px] overflow-hidden transition-all duration-500 hover:-translate-y-1 text-left",
        className
      )}
      style={{
        boxShadow: "0 24px 52px -16px rgba(0,0,0,0.92)",
      }}
    >
      {/* Scale AI Dynamic Mouse-Follow Spotlight Border */}
      <div
        className="absolute inset-0 pointer-events-none transition-opacity duration-500 ease-out z-0"
        style={{
          opacity: coords.opacity,
          background: `radial-gradient(380px circle at ${coords.x}px ${coords.y}px, rgba(255,255,255,0.28), rgba(255,255,255,0.06) 45%, transparent 75%)`,
        }}
      />

      {/* Default Static Hairline Border */}
      <div className="absolute inset-0 border border-white/[0.08] rounded-3xl pointer-events-none z-0 group-hover:border-white/20 transition-colors" />

      {/* Corner Crosshair Accents */}
      <div className="absolute top-2 left-2 text-[10px] font-mono text-zinc-700 pointer-events-none z-10 select-none">+</div>
      <div className="absolute top-2 right-2 text-[10px] font-mono text-zinc-700 pointer-events-none z-10 select-none">+</div>
      <div className="absolute bottom-2 left-2 text-[10px] font-mono text-zinc-700 pointer-events-none z-10 select-none">+</div>
      <div className="absolute bottom-2 right-2 text-[10px] font-mono text-zinc-700 pointer-events-none z-10 select-none">+</div>

      {/* Inner Card Content Chassis */}
      <div className="relative h-full w-full rounded-[calc(1.5rem-1px)] bg-[#070709]/95 backdrop-blur-2xl p-7 md:p-8 z-10 flex flex-col justify-between">
        {/* Header Tag Strip */}
        {(badge || tag) && (
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-4 mb-6 text-[11px] font-mono tracking-wider">
            {tag && <span className="text-zinc-500 uppercase">{tag}</span>}
            {badge && (
              <span className="px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.12] text-zinc-200 font-medium tracking-wide">
                {badge}
              </span>
            )}
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

export function ScaleBentoGrid() {
  const [mempoolMode, setMempoolMode] = useState<"purified" | "raw">("purified");
  const [activeClusterNode, setActiveClusterNode] = useState<number>(1);
  const [snipeSimulated, setSnipeSimulated] = useState(false);

  const clusterNodes = [
    { id: 0, title: "Binance Hot Wallet #4", sub: "CEX Withdrawal Origin", amount: "120.0 SOL", time: "18m ago" },
    { id: 1, title: "Dev Anchor (3mNp…Lw2d)", sub: "Funding Distributor", amount: "8x 15.0 SOL", time: "12m ago" },
    { id: 2, title: "8 Dispersal Snipers", sub: "Coordinated Block 0 Buys", amount: "14.5M DEZ", time: "2m ago" },
  ];

  return (
    <div className="mx-auto max-w-7xl px-8 py-24 md:px-12 md:py-32">
      {/* Section Eyebrow & Title */}
      <div className="mb-16 md:mb-20 text-center md:text-left">
        <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full border border-white/[0.12] bg-white/[0.03] text-xs font-mono text-zinc-400 mb-4 tracking-wider">
          <span className="h-1.5 w-1.5 rounded-full bg-white scale-live-pulse" />
          <span>SYS.ARCHITECTURE // CORE INTELLIGENCE GRID</span>
        </div>
        <h2 className="text-3xl md:text-6xl font-normal tracking-[-0.04em] text-white leading-tight">
          Enterprise Infrastructure. <br className="hidden md:block" />
          <span className="editorial-serif italic font-light text-zinc-300">Frontier</span> Solana Reconnaissance.
        </h2>
        <p className="mt-5 text-base md:text-lg font-light text-zinc-400 max-w-2xl leading-relaxed">
          High-frequency on-chain telemetry synthesized into deterministic alpha signals. Four asymmetric intelligence modules running at native Solana slot speeds.
        </p>
      </div>

      {/* 4-Box Asymmetrical Scale AI Bento Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        
        {/* BENTO 1: Wide Card (2 cols) - Frontier Address Genealogy & Dev Cluster Recon */}
        <SpotlightBentoCard
          className="lg:col-span-2 min-h-[380px]"
          tag="// MODULE_01 · ADDRESS_RECON"
          badge="UNMASKED: 100% CONFIDENCE"
        >
          <div>
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs font-mono uppercase tracking-widest text-zinc-400">Genealogy & Cluster Mapping</span>
                <h3 className="text-2xl font-medium text-white tracking-tight mt-1">
                  Coordinated Dev Cluster Forensics
                </h3>
              </div>
              <Activity className="h-5 w-5 text-zinc-400" />
            </div>
            <p className="mt-3 text-sm font-light text-zinc-400 leading-relaxed max-w-xl">
              Trace fund ancestry from exchange hot-wallet withdrawals through intermediary co-funding nodes down to coordinated sub-wallets before liquidity is added.
            </p>

            {/* Interactive Cluster Node Flow Diagram */}
            <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-3">
              {clusterNodes.map((node) => (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => setActiveClusterNode(node.id)}
                  className={cn(
                    "text-left p-4 rounded-2xl border transition-all cursor-pointer relative",
                    activeClusterNode === node.id
                      ? "bg-white/[0.08] border-white/30 shadow-[0_0_20px_rgba(255,255,255,0.06)]"
                      : "bg-zinc-950/60 border-white/[0.06] hover:border-white/15 hover:bg-zinc-900/40"
                  )}
                >
                  <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500">
                    <span>STEP 0{node.id + 1}</span>
                    <span className="text-white font-medium">{node.time}</span>
                  </div>
                  <div className="mt-2 text-xs font-semibold text-white truncate">{node.title}</div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">{node.sub}</div>
                  <div className="mt-3 pt-2 border-t border-white/[0.06] flex items-center justify-between text-xs">
                    <span className="text-zinc-500 font-mono text-[10px]">VALUE:</span>
                    <span className="font-mono text-white font-medium">{node.amount}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-white/[0.06] flex flex-wrap items-center justify-between text-xs font-mono text-zinc-500">
            <span className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span>CLUSTER CO-FUNDING CONFIRMED VIA JUPITER DCA</span>
            </span>
            <span className="text-zinc-400">SLOT: 302,194,512</span>
          </div>
        </SpotlightBentoCard>

        {/* BENTO 2: 1 Col - Sub-340ms Telegram Stream Latency Benchmark */}
        <SpotlightBentoCard
          className="lg:col-span-1 min-h-[380px]"
          tag="// MODULE_02 · DISPATCH_BENCHMARK"
          badge="8.5X FASTER"
        >
          <div>
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs font-mono uppercase tracking-widest text-zinc-400">Pipeline Speed</span>
                <h3 className="text-xl font-medium text-white tracking-tight mt-1">
                  Sub-340ms Dispatch
                </h3>
              </div>
              <Zap className="h-5 w-5 text-white" />
            </div>
            <p className="mt-3 text-xs font-light text-zinc-400 leading-relaxed">
              Encrypted Telegram alerts pushed directly from QuickNode WSS block ingestion before DEX bots update UI charts.
            </p>

            {/* Scale AI Latency Comparison Meters */}
            <div className="mt-6 space-y-3 font-mono text-xs">
              <div>
                <div className="flex justify-between text-[11px] mb-1">
                  <span className="text-white font-semibold flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-white scale-live-pulse" />
                    CADELYT PRIORITY WSS
                  </span>
                  <span className="text-white font-bold">312ms</span>
                </div>
                <div className="w-full bg-zinc-900 rounded-full h-2.5 p-0.5 border border-white/10">
                  <div className="bg-white h-full rounded-full w-[14%] shadow-[0_0_10px_rgba(255,255,255,0.7)]" />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[11px] mb-1 text-zinc-500">
                  <span>PUBLIC SOLANA RPC</span>
                  <span>2,450ms</span>
                </div>
                <div className="w-full bg-zinc-900 rounded-full h-2 overflow-hidden">
                  <div className="bg-zinc-700 h-full rounded-full w-[88%]" />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[11px] mb-1 text-zinc-500">
                  <span>STANDARD DEX WEBHOOKS</span>
                  <span>1,820ms</span>
                </div>
                <div className="w-full bg-zinc-900 rounded-full h-2 overflow-hidden">
                  <div className="bg-zinc-700 h-full rounded-full w-[65%]" />
                </div>
              </div>
            </div>

            {/* Simulated Live Telegram Alert Pill */}
            <div className="mt-6 rounded-xl border border-white/[0.12] bg-zinc-950/80 p-3 font-sans">
              <div className="flex items-center gap-2 text-[10px] text-zinc-400 font-mono">
                <Send className="h-3 w-3 text-white" />
                <span>TELEGRAM ALERT #8812</span>
                <span className="ml-auto text-zinc-500">JUST NOW</span>
              </div>
              <div className="mt-1 text-xs text-white font-medium">⚡ Insider minted 14.5M DEZ ($82.4k)</div>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-white/[0.06] flex items-center justify-between text-xs font-mono text-zinc-500">
            <span>DISPATCH STATUS: ACTIVE</span>
            <span className="text-emerald-400">ONLINE</span>
          </div>
        </SpotlightBentoCard>

        {/* BENTO 3: 1 Col - VIP 0% Platform Fee Execution Engine */}
        <SpotlightBentoCard
          className="lg:col-span-1 min-h-[380px]"
          tag="// MODULE_03 · JUPITER_VIP"
          badge="0% PLATFORM FEE"
        >
          <div>
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs font-mono uppercase tracking-widest text-zinc-400">Execution Terminal</span>
                <h3 className="text-xl font-medium text-white tracking-tight mt-1">
                  1-Click VIP Routing
                </h3>
              </div>
              <Terminal className="h-5 w-5 text-zinc-400" />
            </div>
            <p className="mt-3 text-xs font-light text-zinc-400 leading-relaxed">
              Execute target swaps instantaneously via Jupiter V6 direct routes with anti-sandwich MEV protection and zero platform fee for Pro members.
            </p>

            {/* Interactive Mini Execution Terminal */}
            <div className="mt-6 rounded-2xl border border-white/[0.10] bg-zinc-950/80 p-4 space-y-3 font-mono text-xs">
              <div className="flex items-center justify-between text-[11px] pb-2 border-b border-white/[0.06]">
                <span className="text-zinc-400">TARGET: DEZ</span>
                <span className="text-emerald-400 font-semibold">PRO VIP (0% FEE)</span>
              </div>
              <div className="flex items-center justify-between text-white font-medium text-xs">
                <span>IN: 1.00 SOL</span>
                <span className="text-zinc-400">OUT: ~8,450 DEZ</span>
              </div>
              <div className="text-[10px] text-zinc-500">
                MEV Protection: Anti-Sandwich enabled
              </div>
              <button
                type="button"
                onClick={() => {
                  setSnipeSimulated(true);
                  setTimeout(() => setSnipeSimulated(false), 2400);
                }}
                className={cn(
                  "w-full h-9 rounded-xl font-sans text-xs font-semibold tracking-wide transition-all cursor-pointer flex items-center justify-center gap-1.5",
                  snipeSimulated
                    ? "bg-emerald-500 text-black shadow-[0_0_16px_rgba(16,185,129,0.5)]"
                    : "bg-white text-black hover:bg-zinc-200"
                )}
              >
                {snipeSimulated ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Transaction Confirmed (0% Fee)</span>
                  </>
                ) : (
                  <span>Simulate 1-Click Snipe</span>
                )}
              </button>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-white/[0.06] flex items-center justify-between text-xs font-mono text-zinc-500">
            <span>STANDARD BOTS: 1% FEE</span>
            <span className="text-white font-semibold">CADELYT PRO: 0%</span>
          </div>
        </SpotlightBentoCard>

        {/* BENTO 4: Wide Card (2 cols) - Deterministic MEV & Noise Quarantine Matrix */}
        <SpotlightBentoCard
          className="lg:col-span-2 min-h-[380px]"
          tag="// MODULE_04 · MEV_QUARANTINE"
          badge="99.98% NOISE PURGED"
        >
          <div>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <span className="text-xs font-mono uppercase tracking-widest text-zinc-400">Deterministic Isolation</span>
                <h3 className="text-2xl font-medium text-white tracking-tight mt-1">
                  Mempool Noise Quarantine Engine
                </h3>
              </div>
              {/* Interactive Toggle Switch */}
              <div className="flex items-center rounded-full border border-white/[0.12] bg-zinc-950 p-1">
                <button
                  type="button"
                  onClick={() => setMempoolMode("purified")}
                  className={cn(
                    "px-3.5 py-1 rounded-full text-xs font-mono transition-all cursor-pointer",
                    mempoolMode === "purified" ? "bg-white text-black font-semibold shadow-sm" : "text-zinc-400 hover:text-white"
                  )}
                >
                  Purified Signal
                </button>
                <button
                  type="button"
                  onClick={() => setMempoolMode("raw")}
                  className={cn(
                    "px-3.5 py-1 rounded-full text-xs font-mono transition-all cursor-pointer",
                    mempoolMode === "raw" ? "bg-white text-black font-semibold shadow-sm" : "text-zinc-400 hover:text-white"
                  )}
                >
                  Raw Mempool
                </button>
              </div>
            </div>

            <p className="mt-3 text-sm font-light text-zinc-400 leading-relaxed max-w-xl">
              Real-time multi-pass filtration isolates circular arbitrage bots, sandwich wash volume, and dust liquidations, allowing only high-conviction transactions ($500+) into alert feeds.
            </p>

            {/* Dynamic Comparison Matrix Display */}
            <div className="mt-6 rounded-2xl border border-white/[0.08] bg-zinc-950/70 p-4 font-mono text-xs overflow-x-auto">
              {mempoolMode === "purified" ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-zinc-500 text-[11px] pb-2 border-b border-white/[0.04]">
                    <span>STATUS: 99.98% NOISE PURGED</span>
                    <span className="text-emerald-400">2 HIGH-CONVICTION SIGNALS FOUND</span>
                  </div>
                  <div className="flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-white/[0.03] text-white">
                    <span className="flex items-center gap-2">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      <span>7xKX…gAsU · Jupiter v6 · SWAP 250 SOL → 184k JUP</span>
                    </span>
                    <span className="text-emerald-400 font-semibold">+184,200 JUP</span>
                  </div>
                  <div className="flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-white/[0.03] text-white">
                    <span className="flex items-center gap-2">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      <span>3mNp…Lw2d · Raydium · ACCUMULATE 14.5M DEZ ($82.4k)</span>
                    </span>
                    <span className="text-emerald-400 font-semibold">+14.5M DEZ</span>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5 opacity-75">
                  <div className="flex items-center justify-between text-zinc-500 text-[11px] pb-2 border-b border-white/[0.04]">
                    <span className="text-amber-400 flex items-center gap-1.5">
                      <AlertTriangle className="h-3 w-3" />
                      RAW STREAM: 8,420 TOXIC BOT TXS / SEC
                    </span>
                    <span className="text-zinc-500">UNFILTERED SPAM</span>
                  </div>
                  <div className="py-1 px-2 text-[11px] text-zinc-500 flex justify-between">
                    <span>[SANDWICH_BOT] 0.0001 SOL tip · backrun hash: 4JLV…9UYz</span>
                    <span className="text-red-400">QUARANTINED</span>
                  </div>
                  <div className="py-1 px-2 text-[11px] text-zinc-500 flex justify-between">
                    <span>[CIRCULAR_ARB] Raydium/Orca loop · 0.002 SOL delta</span>
                    <span className="text-red-400">QUARANTINED</span>
                  </div>
                  <div className="py-1 px-2 text-[11px] text-zinc-500 flex justify-between">
                    <span>[DUST_SPAM] Pump.fun 0.00001 SOL wash test</span>
                    <span className="text-red-400">QUARANTINED</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-white/[0.06] flex items-center justify-between text-xs font-mono text-zinc-500">
            <span>FILTER METHOD: DETERMINISTIC MULTI-PASS</span>
            <span className="text-white font-medium">ZERO RETROACTIVE DEDUCTION</span>
          </div>
        </SpotlightBentoCard>

      </div>
    </div>
  );
}
