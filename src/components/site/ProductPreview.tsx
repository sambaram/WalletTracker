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
  {
    name: "Alpha Accumulator",
    addr: "7xKX…gAsU",
    dex: "Jupiter v6",
    action: "SWAP SOL → JUP",
    delta: "+184,200 JUP",
    isPositive: true,
    time: "42s ago",
    slot: 302194840,
  },
  {
    name: "Pump.fun Insider",
    addr: "3mNp…Lw2d",
    dex: "Raydium CPMM",
    action: "SWAP SOL → DEZ",
    delta: "+14.5M DEZ",
    isPositive: true,
    time: "2m ago",
    slot: 302194512,
  },
  {
    name: "100x Smart Money",
    addr: "JUP6…TaV4",
    dex: "Orca Whirlpool",
    action: "LP INJECTION",
    delta: "+450.0 SOL",
    isPositive: true,
    time: "6m ago",
    slot: 302193890,
  },
  {
    name: "Block 0 Accumulator",
    addr: "675k…Mp8",
    dex: "Pump Bonding",
    action: "BUY 82M TOKENS",
    delta: "-18.2 SOL",
    isPositive: false,
    time: "14m ago",
    slot: 302192100,
  },
  {
    name: "Treasury Rotation",
    addr: "Gq8v…tR4e",
    dex: "Direct System",
    action: "COLD TRANSFER",
    delta: "-2,400 SOL",
    isPositive: false,
    time: "28m ago",
    slot: 302189400,
  },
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
            <span className="font-sans text-xs uppercase tracking-[0.12em] text-white font-medium">
              CADELYT // HIGH-FREQUENCY TELEMETRY
            </span>
          </div>
          <div className="hidden sm:flex items-center gap-2 text-xs font-sans text-zinc-400">
            <span>Network: Solana Mainnet</span>
            <span>·</span>
            <span>Slot: 302,194,840</span>
          </div>
        </div>

        <div className="flex items-center gap-2 mt-2 sm:mt-0">
          <button
            type="button"
            onClick={() => setActiveTab("telemetry")}
            className={`px-3.5 py-1.5 rounded-full font-sans text-xs transition-all cursor-pointer ${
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
            className={`px-3.5 py-1.5 rounded-full font-sans text-xs transition-all cursor-pointer ${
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
            <thead className="text-[11px] font-sans font-medium uppercase tracking-[0.08em] text-zinc-400 border-b border-white/[0.06] bg-black/60">
              <tr>
                <th className="px-6 py-3.5 text-left font-medium">Identified Wallet</th>
                <th className="px-4 py-3.5 text-left font-medium">Protocol / Action</th>
                <th className="px-4 py-3.5 text-right font-medium">Net Delta</th>
                <th className="px-6 py-3.5 text-right font-medium">Slot & Recency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.03]">
              {telemetries.map((r) => (
                <tr
                  key={r.addr}
                  className="group transition-colors duration-300 hover:bg-white/[0.03]"
                >
                  <td className="px-6 py-4.5">
                    <div className="font-medium text-white group-hover:text-zinc-200 flex items-center gap-2">
                      <span>{r.name}</span>
                      <ArrowUpRight className="w-3 h-3 text-zinc-600 opacity-0 group-hover:opacity-100 transition-opacity" />
                    </div>
                    <div className="font-sans text-xs text-zinc-500 mt-0.5">{r.addr}</div>
                  </td>
                  <td className="px-4 py-4.5">
                    <div className="font-sans text-xs text-zinc-200 font-medium">{r.action}</div>
                    <div className="font-sans text-xs text-zinc-500">{r.dex}</div>
                  </td>
                  <td className="px-4 py-4.5 text-right font-sans text-xs">
                    <span className={r.isPositive ? "text-white font-medium" : "text-zinc-400"}>
                      {r.delta}
                    </span>
                  </td>
                  <td className="tabular px-6 py-4.5 text-right font-sans text-xs text-zinc-400">
                    <div>{r.time}</div>
                    <div className="text-[11px] text-zinc-500 font-sans">#{r.slot}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Live Dispatch Sidebar */}
        <div className="border-t lg:border-t-0 lg:border-l border-white/[0.06] bg-black/40 p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between font-sans text-xs text-zinc-300 mb-5">
              <span className="flex items-center gap-2 text-white font-medium">
                <Bell className="h-3.5 w-3.5" />
                <span>Instant Telegram Dispatch</span>
              </span>
              <span className="text-[11px] px-2.5 py-0.5 rounded-full border border-white/10 text-zinc-400 font-sans">
                &lt; 340ms
              </span>
            </div>

            <div className="space-y-3">
              <div className="rounded-2xl border border-white/[0.08] bg-zinc-950/80 p-4 font-sans text-xs space-y-2 transition-all duration-300 hover:border-white/20">
                <div className="flex items-center justify-between text-zinc-500 text-[11px] tracking-wide uppercase">
                  <span>Bot Dispatch #1904</span>
                  <span className="text-white font-medium">Live</span>
                </div>
                <div className="text-white font-semibold">⚡ Whale Buy Detected</div>
                <div className="text-zinc-300 text-xs leading-relaxed">
                  Wallet <span className="text-white font-medium">7xKX…gAsU</span> bought{" "}
                  <span className="text-white font-medium">184,200 JUP</span> for{" "}
                  <span className="text-white font-medium">25.4 SOL</span> on Jupiter v6.
                </div>
                <div className="pt-1.5 flex items-center justify-between text-[11px] text-zinc-500 border-t border-white/[0.04]">
                  <span>AML: CLEAN · Conf HIGH (100%)</span>
                  <span>MEV Tip: 0.005 SOL</span>
                </div>
              </div>

              <div className="rounded-2xl border border-white/[0.08] bg-zinc-950/80 p-4 font-sans text-xs space-y-2 transition-all duration-300 hover:border-white/20">
                <div className="flex items-center justify-between text-zinc-500 text-[11px] tracking-wide uppercase">
                  <span>Bot Dispatch #1903</span>
                  <span>1m ago</span>
                </div>
                <div className="text-white font-semibold">⚡ Insider Accumulation Detected</div>
                <div className="text-zinc-300 text-xs leading-relaxed">
                  Wallet <span className="text-white font-medium">3mNp…Lw2d</span> minted{" "}
                  <span className="text-white font-medium">14.5M DEZ</span> before public pool
                  launch.
                </div>
                <div className="pt-1.5 flex items-center justify-between text-[11px] text-zinc-500 border-t border-white/[0.04]">
                  <span>Poison screen: PASS</span>
                  <span>Isolated: Slot Checkpoint</span>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-white/[0.06] mt-6 flex items-center justify-between text-xs text-zinc-400 font-sans">
            <span className="flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-white" />
              Zero-Noise MEV Filtering
            </span>
            <span className="text-white font-medium">Address poisoning: 0</span>
          </div>
        </div>
      </div>
    </div>
  );
}
