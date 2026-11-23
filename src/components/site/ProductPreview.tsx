import { useState, useEffect } from "react";
import { ArrowUpRight, Bell, Shield, Sparkles, Terminal, Activity, Zap, CheckCircle2, ChevronRight, ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";

interface TelemetryRow {
  id: string;
  name: string;
  addr: string;
  dex: string;
  action: string;
  delta: string;
  isPositive: boolean;
  time: string;
  slot: number;
  tip: string;
  conviction: string;
  genealogy: string;
  tokenMint: string;
}

const telemetries: TelemetryRow[] = [
  {
    id: "tx-1",
    name: "Alpha Accumulator",
    addr: "7xKX…gAsU",
    dex: "Jupiter v6 (0% Fee)",
    action: "SWAP 250 SOL → JUP",
    delta: "+184,200 JUP",
    isPositive: true,
    time: "42s ago",
    slot: 302194840,
    tip: "0.005 SOL (Jito Tip)",
    conviction: "99.8% HIGH CONVICTION",
    genealogy: "CEX Kraken → Whale Anchor → Jupiter DCA",
    tokenMint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  },
  {
    id: "tx-2",
    name: "Pump.fun Insider",
    addr: "3mNp…Lw2d",
    dex: "Raydium CPMM",
    action: "SWAP 120 SOL → DEZ",
    delta: "+14.5M DEZ",
    isPositive: true,
    time: "2m ago",
    slot: 302194512,
    tip: "0.008 SOL (Priority Tip)",
    conviction: "100% BLOCK 0 ACCUMULATION",
    genealogy: "Binance Hot #4 → Dev Anchor → 8 Sub-Snipers",
    tokenMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  },
  {
    id: "tx-3",
    name: "100x Smart Money",
    addr: "JUP6…TaV4",
    dex: "Orca Whirlpool",
    action: "LP LIQUIDITY INJECTION",
    delta: "+450.0 SOL",
    isPositive: true,
    time: "6m ago",
    slot: 302193890,
    tip: "0.002 SOL (Standard)",
    conviction: "96.4% INSTITUTIONAL LP",
    genealogy: "Direct Treasury → Multi-Sig Vault",
    tokenMint: "orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE",
  },
  {
    id: "tx-4",
    name: "Block 0 Sniper",
    addr: "675k…Mp8",
    dex: "Pump Bonding",
    action: "SNIPE 82M TOKENS",
    delta: "-18.2 SOL",
    isPositive: false,
    time: "14m ago",
    slot: 302192100,
    tip: "0.012 SOL (Anti-Sandwich)",
    conviction: "98.1% PRE-MINT DETECTED",
    genealogy: "OKX Withdrawal → Dispersal Contract",
    tokenMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  },
  {
    id: "tx-5",
    name: "Whale Treasury Rotation",
    addr: "Gq8v…tR4e",
    dex: "Direct System",
    action: "COLD STORAGE REALLOCATION",
    delta: "-2,400 SOL",
    isPositive: false,
    time: "28m ago",
    slot: 302189400,
    tip: "0.000005 SOL (Base)",
    conviction: "100% VERIFIED MOVEMENT",
    genealogy: "Genesis Custody → Ledger Hardware Stash",
    tokenMint: "So11111111111111111111111111111111111111112",
  },
];

export function ProductPreview() {
  const [activeTab, setActiveTab] = useState<"stream" | "quarantine" | "telegram">("stream");
  const [selectedTx, setSelectedTx] = useState<TelemetryRow>(telemetries[0]!);
  const [liveSlot, setLiveSlot] = useState(302194840);

  // Live Slot Ticker Simulation
  useEffect(() => {
    const timer = setInterval(() => {
      setLiveSlot((prev) => prev + 1);
    }, 450);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="overflow-hidden rounded-3xl border border-white/[0.12] bg-[#060608]/95 backdrop-blur-3xl shadow-[0_35px_100px_-25px_rgba(0,0,0,0.98)] text-left transition-all duration-700 hover:border-white/30 relative">
      
      {/* Scale AI Top Laser Accent & Technical Ruler */}
      <div className="h-[2px] w-full bg-gradient-to-r from-transparent via-white/40 to-transparent" />

      {/* Terminal Title Bar */}
      <div className="flex flex-wrap items-center justify-between border-b border-white/[0.08] px-6 py-4 bg-white/[0.02]">
        <div className="flex flex-wrap items-center gap-4 sm:gap-6">
          <div className="flex items-center gap-2.5">
            <span className="h-2 w-2 rounded-full bg-emerald-400 scale-live-pulse" />
            <span className="font-mono text-xs uppercase tracking-[0.14em] text-white font-semibold">
              CADELYT // FRONTIER ALPHA ENGINE
            </span>
          </div>
          <div className="hidden md:flex items-center gap-3 text-xs font-mono text-zinc-400">
            <span className="text-zinc-600">|</span>
            <span>NETWORK: SOLANA MAINNET</span>
            <span className="text-zinc-600">|</span>
            <span className="text-white font-medium">SLOT: {liveSlot.toLocaleString()}</span>
            <span className="text-zinc-600">|</span>
            <span className="text-emerald-400">DISPATCH: &lt;340MS</span>
          </div>
        </div>

        {/* Tab Controls */}
        <div className="flex items-center gap-1.5 mt-2 sm:mt-0 font-mono text-xs">
          <button
            type="button"
            onClick={() => setActiveTab("stream")}
            className={cn(
              "px-3.5 py-1.5 rounded-full transition-all cursor-pointer",
              activeTab === "stream"
                ? "bg-white text-black font-semibold shadow-sm"
                : "text-zinc-400 hover:text-white hover:bg-white/[0.04]"
            )}
          >
            Live Ingestion
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("quarantine")}
            className={cn(
              "px-3.5 py-1.5 rounded-full transition-all cursor-pointer",
              activeTab === "quarantine"
                ? "bg-white text-black font-semibold shadow-sm"
                : "text-zinc-400 hover:text-white hover:bg-white/[0.04]"
            )}
          >
            MEV Quarantine
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("telegram")}
            className={cn(
              "px-3.5 py-1.5 rounded-full transition-all cursor-pointer",
              activeTab === "telegram"
                ? "bg-white text-black font-semibold shadow-sm"
                : "text-zinc-400 hover:text-white hover:bg-white/[0.04]"
            )}
          >
            Telegram Outbox
          </button>
        </div>
      </div>

      {/* Main Terminal Body (Asymmetric 2-Column Cockpit) */}
      <div className="grid lg:grid-cols-[1.9fr_1.1fr] divide-y lg:divide-y-0 lg:divide-x divide-white/[0.06]">
        
        {/* Left Console: Telemetry Grid */}
        <div className="overflow-x-auto">
          {activeTab === "stream" && (
            <table className="w-full text-sm">
              <thead className="text-[11px] font-mono font-medium uppercase tracking-[0.08em] text-zinc-400 border-b border-white/[0.06] bg-black/60">
                <tr>
                  <th className="px-6 py-3.5 text-left font-medium">Target Entity / Address</th>
                  <th className="px-4 py-3.5 text-left font-medium">Protocol / Routing</th>
                  <th className="px-4 py-3.5 text-right font-medium">Net SPL Delta</th>
                  <th className="px-6 py-3.5 text-right font-medium">Slot & Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.03]">
                {telemetries.map((r) => {
                  const isSelected = selectedTx.id === r.id;
                  return (
                    <tr
                      key={r.id}
                      onClick={() => setSelectedTx(r)}
                      className={cn(
                        "group transition-all duration-200 cursor-pointer",
                        isSelected
                          ? "bg-white/[0.06] border-l-2 border-white"
                          : "hover:bg-white/[0.02]"
                      )}
                    >
                      <td className="px-6 py-4.5">
                        <div className="font-medium text-white group-hover:text-zinc-200 flex items-center gap-2">
                          <span>{r.name}</span>
                          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.08] text-zinc-400">
                            {r.conviction.split(" ")[0]}
                          </span>
                        </div>
                        <div className="font-mono text-xs text-zinc-500 mt-0.5">{r.addr}</div>
                      </td>
                      <td className="px-4 py-4.5">
                        <div className="font-mono text-xs text-zinc-200 font-medium">{r.action}</div>
                        <div className="font-sans text-xs text-zinc-500">{r.dex}</div>
                      </td>
                      <td className="px-4 py-4.5 text-right font-mono text-xs">
                        <span className={r.isPositive ? "text-white font-medium" : "text-zinc-400"}>
                          {r.delta}
                        </span>
                        <div className="text-[10px] text-zinc-500 font-mono">{r.tip}</div>
                      </td>
                      <td className="px-6 py-4.5 text-right font-mono text-xs">
                        <div className="text-zinc-300 font-medium">{r.time}</div>
                        <div className="text-zinc-500 text-[10px]">{r.slot.toLocaleString()}</div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {activeTab === "quarantine" && (
            <div className="p-8 space-y-4 font-mono text-xs">
              <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
                <span className="text-white font-semibold">DETERMINISTIC MEMPOOL QUARANTINE GATEWAY</span>
                <span className="text-emerald-400">ACTIVE // 99.98% FILTER EFFICIENCY</span>
              </div>
              <div className="space-y-2.5">
                <div className="p-3.5 rounded-xl border border-red-500/20 bg-red-950/20 text-zinc-300 flex items-center justify-between">
                  <div>
                    <div className="text-red-400 font-semibold">[QUARANTINED] Jito Sandwich Arbitrage Attack</div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">Hash: 4JLV…9UYz · Back-run instruction spoofing (3 txs bundle)</div>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] bg-red-500/20 text-red-300 font-bold">PURGED</span>
                </div>
                <div className="p-3.5 rounded-xl border border-red-500/20 bg-red-950/20 text-zinc-300 flex items-center justify-between">
                  <div>
                    <div className="text-red-400 font-semibold">[QUARANTINED] Pump.fun Micro-Dust Volume Wash</div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">Wallet: 8yTR…1kLn · 14 rapid 0.00001 SOL buy/sells to forge fake volume</div>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] bg-red-500/20 text-red-300 font-bold">PURGED</span>
                </div>
                <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-950/20 text-zinc-300 flex items-center justify-between">
                  <div>
                    <div className="text-emerald-400 font-semibold">[PASSED] Genuine Insider Accumulation ($82.4k)</div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">Wallet: 3mNp…Lw2d · 14.5M DEZ mint before public liquidity pool</div>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] bg-emerald-500/30 text-emerald-300 font-bold">SIGNAL</span>
                </div>
              </div>
            </div>
          )}

          {activeTab === "telegram" && (
            <div className="p-8 space-y-4 font-sans text-xs">
              <div className="flex items-center justify-between pb-3 border-b border-white/[0.08] font-mono">
                <span className="text-white font-semibold">TELEGRAM PRIORITY ENCRYPTED OUTBOX</span>
                <span className="text-white">ENCRYPTION: AES-256</span>
              </div>
              <div className="p-5 rounded-2xl border border-white/[0.12] bg-zinc-950/90 space-y-3 font-mono">
                <div className="flex items-center justify-between text-zinc-400 text-xs">
                  <span className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    DISPATCH TO @cadelyt_alerts_bot
                  </span>
                  <span>LATENCY: 312MS</span>
                </div>
                <div className="text-sm font-semibold text-white font-sans">
                  🚨 Solana On-Chain Alpha: Pump.fun Insider Accumulation
                </div>
                <div className="text-xs text-zinc-300 space-y-1 font-mono">
                  <div>🎯 Target: <code>3mNp…Lw2d</code></div>
                  <div>💵 Action: Bought 14.5M DEZ (120 SOL)</div>
                  <div>🛡 Jito Tip: 0.008 SOL (Anti-Sandwich)</div>
                  <div>👑 VIP Fee Tier: PRO (0% Platform Fee)</div>
                </div>
                <div className="pt-2 flex gap-2">
                  <a
                    href={`https://jup.ag/swap/SOL-${selectedTx.tokenMint}`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 rounded-lg bg-white text-black font-semibold text-xs flex items-center gap-1 hover:bg-zinc-200 transition-colors"
                  >
                    1-Click Swap (0% Fee) <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right Console: Live Forensics Inspector */}
        <div className="p-6 md:p-8 flex flex-col justify-between bg-black/40">
          <div>
            <div className="flex items-center justify-between pb-4 border-b border-white/[0.08] font-mono text-xs">
              <span className="text-zinc-400 uppercase tracking-widest flex items-center gap-2">
                <Activity className="h-3.5 w-3.5 text-white" />
                <span>FORENSICS INSPECTOR</span>
              </span>
              <span className="px-2 py-0.5 rounded text-[10px] bg-white/[0.06] border border-white/[0.12] text-white">
                {selectedTx.id.toUpperCase()}
              </span>
            </div>

            <div className="mt-5 space-y-4">
              <div>
                <div className="text-[11px] font-mono text-zinc-500 uppercase">IDENTIFIED WALLET</div>
                <div className="text-base font-semibold text-white mt-0.5">{selectedTx.name}</div>
                <div className="text-xs font-mono text-zinc-400 mt-0.5">{selectedTx.addr}</div>
              </div>

              <div>
                <div className="text-[11px] font-mono text-zinc-500 uppercase">FUND GENEALOGY & ORIGIN</div>
                <div className="text-xs font-mono text-zinc-300 bg-zinc-950/80 p-2.5 rounded-xl border border-white/[0.06] mt-1">
                  {selectedTx.genealogy}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="p-3 rounded-xl border border-white/[0.06] bg-zinc-950/60 font-mono">
                  <div className="text-[10px] text-zinc-500">CONVICTION</div>
                  <div className="text-xs font-bold text-white mt-0.5">HIGH (100%)</div>
                </div>
                <div className="p-3 rounded-xl border border-white/[0.06] bg-zinc-950/60 font-mono">
                  <div className="text-[10px] text-zinc-500">MEV QUARANTINE</div>
                  <div className="text-xs font-bold text-emerald-400 mt-0.5">PASSED</div>
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-white/[0.10] bg-zinc-900/40 space-y-2">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-zinc-400">JUPITER VIP ROUTING:</span>
                  <span className="text-emerald-400 font-semibold">0% FEE (PRO)</span>
                </div>
                <a
                  href={`https://jup.ag/swap/SOL-${selectedTx.tokenMint}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full h-8 rounded-lg bg-white hover:bg-zinc-200 text-black font-semibold text-xs transition-colors flex items-center justify-center gap-1.5"
                >
                  <span>1-Click Snipe 0.5 SOL</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-white/[0.06] mt-6 flex items-center justify-between text-xs text-zinc-400 font-mono">
            <span className="flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-white" />
              NON-CUSTODIAL STREAM
            </span>
            <span className="text-white font-medium">SLOT SYNCED</span>
          </div>
        </div>

      </div>

      {/* High-Density Scale AI Bottom KPI Ticker */}
      <div className="grid grid-cols-2 md:grid-cols-4 border-t border-white/[0.08] bg-black/80 divide-x divide-white/[0.06] text-center font-mono">
        <div className="p-4">
          <div className="text-xl md:text-2xl font-bold text-white">312M+</div>
          <div className="text-[11px] text-zinc-400 mt-0.5">Data Points Indexed</div>
        </div>
        <div className="p-4">
          <div className="text-xl md:text-2xl font-bold text-white">&lt; 340ms</div>
          <div className="text-[11px] text-zinc-400 mt-0.5">Alert Dispatch Latency</div>
        </div>
        <div className="p-4">
          <div className="text-xl md:text-2xl font-bold text-white">99.98%</div>
          <div className="text-[11px] text-zinc-400 mt-0.5">MEV Noise Quarantined</div>
        </div>
        <div className="p-4">
          <div className="text-xl md:text-2xl font-bold text-emerald-400">0%</div>
          <div className="text-[11px] text-zinc-400 mt-0.5">Pro VIP Platform Fee</div>
        </div>
      </div>

    </div>
  );
}
