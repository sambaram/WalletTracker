import { useState } from "react";
import { ArrowUpRight, Bell, Shield, Sparkles } from "lucide-react";

interface TelemetryRow {
  name: string;
  addr: string;
  dex: string;
  action: string;
  delta: string;
  isPositive: boolean;
  time: string;
  slot: number;
}

const telemetries: TelemetryRow[] = [
  { name: "Alpha Accumulator", addr: "7xKX…gAsU", dex: "Jupiter v6", action: "SWAP SOL → JUP", delta: "+184,200 JUP", isPositive: true, time: "42s ago", slot: 302194840 },
  { name: "Pump.fun Insider", addr: "3mNp…Lw2d", dex: "Raydium CPMM", action: "SWAP SOL → DEZ", delta: "+14.5M DEZ", isPositive: true, time: "2m ago", slot: 302194512 },
  { name: "100x Smart Money", addr: "JUP6…TaV4", dex: "Orca Whirlpool", action: "LP INJECTION", delta: "+450.0 SOL", isPositive: true, time: "6m ago", slot: 302193890 },
  { name: "Block 0 Sniper", addr: "675k…Mp8", dex: "Pump Bonding", action: "BUY 82M TOKENS", delta: "-18.2 SOL", isPositive: false, time: "14m ago", slot: 302192100 },
  { name: "Treasury Rotation", addr: "Gq8v…tR4e", dex: "Direct System", action: "COLD TRANSFER", delta: "-2,400 SOL", isPositive: false, time: "28m ago", slot: 302189400 },
];

export function ProductPreview() {
  const [activeTab, setActiveTab] = useState<"telemetry" | "forensics" | "alerts">("telemetry");

  return (
    <div className="overflow-hidden rounded-3xl border border-white/[0.12] bg-[#060608]/90 backdrop-blur-3xl shadow-[0_30px_90px_-20px_rgba(0,0,0,0.95)] text-left transition-all duration-700 hover:border-white/25">
      {/* Terminal Title Bar */}
      <div className="flex flex-wrap items-center justify-between border-b border-white/[0.08] px-6 py-4 bg-white/[0.02]">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2.5">
            <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
            <span className="font-mono text-xs uppercase tracking-[0.22em] text-white font-medium">
              CADELYT // HIGH-FREQUENCY TELEMETRY
            </span>
          </div>
          <div className="hidden sm:flex items-center gap-2 text-[11px] font-mono text-zinc-500">
            <span>NETWORK: SOLANA-MAINNET</span>
            <span>·</span>
            <span>SLOT: 302,194,840</span>
          </div>
        </div>

        <div className="flex items-center gap-2 mt-2 sm:mt-0">
          <button
            type="button"
            onClick={() => setActiveTab("telemetry")}
            className={`px-3 py-1 rounded-full font-mono text-[11px] transition-all cursor-pointer ${
              activeTab === "telemetry"
                ? "bg-white text-black font-semibold shadow-sm"
                : "text-zinc-400 hover:text-white"
            }`}
          >
            Live Stream
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("alerts")}
            className={`px-3 py-1 rounded-full font-mono text-[11px] transition-all cursor-pointer ${
              activeTab === "alerts"
                ? "bg-white text-black font-semibold shadow-sm"
                : "text-zinc-400 hover:text-white"
            }`}
          >
            Telegram Outbox
          </button>
        </div>
      </div>

      {/* Grid Content */}
      <div className="grid lg:grid-cols-[1.8fr_1fr]">
        {/* Table View */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-500 border-b border-white/[0.06] bg-black/60">
              <tr>
                <th className="px-6 py-3.5 text-left font-normal">Identified Wallet</th>
                <th className="px-4 py-3.5 text-left font-normal">Protocol / Action</th>
                <th className="px-4 py-3.5 text-right font-normal">Net Delta</th>
                <th className="px-6 py-3.5 text-right font-normal">Slot & Recency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.03]">
              {telemetries.map((r) => (
                <tr key={r.addr} className="group transition-colors duration-300 hover:bg-white/[0.03]">
                  <td className="px-6 py-4.5">
                    <div className="font-medium text-white group-hover:text-zinc-200 flex items-center gap-2">
                      <span>{r.name}</span>
                      <ArrowUpRight className="w-3 h-3 text-zinc-600 opacity-0 group-hover:opacity-100 transition-opacity" />
                    </div>
                    <div className="font-mono text-xs text-zinc-500 mt-0.5 tracking-wider">{r.addr}</div>
                  </td>
                  <td className="px-4 py-4.5">
                    <div className="font-mono text-xs text-zinc-200">{r.action}</div>
                    <div className="font-mono text-[10px] text-zinc-500">{r.dex}</div>
                  </td>
                  <td className="px-4 py-4.5 text-right font-mono text-xs">
                    <span className={r.isPositive ? "text-white font-medium" : "text-zinc-400"}>
                      {r.delta}
                    </span>
                  </td>
                  <td className="tabular px-6 py-4.5 text-right font-mono text-xs text-zinc-400">
                    <div>{r.time}</div>
                    <div className="text-[10px] text-zinc-600">#{r.slot}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Live Dispatch Sidebar */}
        <div className="border-t lg:border-t-0 lg:border-l border-white/[0.06] bg-black/40 p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between font-mono text-xs tracking-wider text-zinc-400 mb-5">
              <span className="flex items-center gap-2 text-white">
                <Bell className="h-3.5 w-3.5" />
                <span>INSTANT TELEGRAM DISPATCH</span>
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-full border border-white/10 text-zinc-400">
                &lt; 340ms
              </span>
            </div>

            <div className="space-y-3">
              <div className="rounded-2xl border border-white/[0.08] bg-zinc-950/80 p-4 font-mono text-xs space-y-2 transition-all duration-300 hover:border-white/20">
                <div className="flex items-center justify-between text-zinc-500 text-[10px] tracking-widest uppercase">
                  <span>BOT DISPATCH #1904</span>
                  <span className="text-white">LIVE</span>
                </div>
                <div className="text-white font-semibold">⚡ WHALE BUY DETECTED</div>
                <div className="text-zinc-400 text-[11px] leading-relaxed">
                  Wallet <span className="text-white font-mono">7xKX…gAsU</span> bought <span className="text-white">184,200 JUP</span> for <span className="text-white">25.4 SOL</span> on Jupiter v6.
                </div>
                <div className="pt-1 flex items-center justify-between text-[10px] text-zinc-500 border-t border-white/[0.04]">
                  <span>Conf: HIGH (100%)</span>
                  <span>MEV Tip: 0.005 SOL</span>
                </div>
              </div>

              <div className="rounded-2xl border border-white/[0.08] bg-zinc-950/80 p-4 font-mono text-xs space-y-2 transition-all duration-300 hover:border-white/20">
                <div className="flex items-center justify-between text-zinc-500 text-[10px] tracking-widest uppercase">
                  <span>BOT DISPATCH #1903</span>
                  <span>1m ago</span>
                </div>
                <div className="text-white font-semibold">⚡ BLOCK 0 INSIDER ACCUMULATION</div>
                <div className="text-zinc-400 text-[11px] leading-relaxed">
                  Wallet <span className="text-white font-mono">3mNp…Lw2d</span> minted <span className="text-white">14.5M DEZ</span> before public pool launch.
                </div>
                <div className="pt-1 flex items-center justify-between text-[10px] text-zinc-500 border-t border-white/[0.04]">
                  <span>Isolated: Slot Checkpoint</span>
                  <span>0 Retroactive SOL</span>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-white/[0.06] mt-6 flex items-center justify-between text-xs text-zinc-500 font-mono">
            <span className="flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-white" />
              End-to-End Cryptographic Verifiability
            </span>
            <span className="text-white">0% Noise</span>
          </div>
        </div>
      </div>
    </div>
  );
}
