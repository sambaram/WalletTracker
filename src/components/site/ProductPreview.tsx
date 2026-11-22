import { Bell } from "lucide-react";

const rows = [
  { name: "Alpha desk", addr: "7xKX…9fQa", type: "Swap", token: "JUP", time: "2m ago", conf: "High" },
  { name: "Early LP", addr: "3mNp…Lw2d", type: "Token transfer", token: "BONK", time: "11m ago", conf: "High" },
  { name: "Rotation", addr: "Gq8v…tR4e", type: "SOL transfer", token: "SOL", time: "24m ago", conf: "High" },
  { name: "Unlabeled", addr: "9WzD…AWWM", type: "Unknown", token: "—", time: "41m ago", conf: "Low" },
];

/** Illustrative interface preview. All values are sample data. */
export function ProductPreview() {
  return (
    <div className="overflow-hidden rounded-3xl border border-white/[0.08] bg-zinc-950/70 backdrop-blur-2xl shadow-2xl text-left transition-all duration-700 hover:border-white/20">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-8 py-5 bg-white/[0.02]">
        <div className="flex items-center gap-3 text-xs font-mono tracking-widest text-zinc-400">
          <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
          <span>LIVE WATCHLIST TELEMETRY</span>
        </div>
        <span className="rounded-full border border-white/10 px-4 py-1.5 font-mono text-[11px] text-zinc-300 bg-black/60">
          Solana Mainnet Active
        </span>
      </div>
      <div className="grid md:grid-cols-[1.75fr_1fr]">
        <table className="w-full text-sm">
          <thead className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500 border-b border-white/[0.06] bg-black/40">
            <tr>
              <th className="px-8 py-4 text-left font-normal">Wallet Identity</th>
              <th className="px-4 py-4 text-left font-normal">Action</th>
              <th className="hidden px-4 py-4 text-left font-normal sm:table-cell">Asset</th>
              <th className="px-8 py-4 text-right font-normal">Recency</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.03]">
            {rows.map((r) => (
              <tr key={r.addr} className="group transition-colors duration-300 hover:bg-white/[0.03]">
                <td className="px-8 py-5">
                  <div className="font-medium text-white group-hover:text-zinc-200">{r.name}</div>
                  <div className="font-mono text-xs text-zinc-500 mt-0.5">{r.addr}</div>
                </td>
                <td className="px-4 py-5 font-mono text-xs text-zinc-300">{r.type}</td>
                <td className="hidden px-4 py-5 font-mono text-xs font-medium text-white sm:table-cell">{r.token}</td>
                <td className="tabular px-8 py-5 text-right font-mono text-xs text-zinc-400">{r.time}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="hidden border-l border-white/[0.06] bg-black/50 p-8 md:block">
          <div className="flex items-center gap-2 font-mono text-xs tracking-wider text-zinc-400 mb-6">
            <Bell className="h-3.5 w-3.5 text-white" />
            <span>DISPATCH FEED</span>
          </div>
          <div className="space-y-4">
            {rows.slice(0, 3).map((r, i) => (
              <div key={r.addr} className="rise rounded-2xl border border-white/[0.06] bg-zinc-900/40 p-5 transition-all duration-300 hover:border-white/20 hover:bg-zinc-900/70" style={{ animationDelay: `${300 + i * 140}ms` }}>
                <div className="text-xs font-semibold text-white">{r.name} · {r.type}</div>
                <div className="mt-1.5 text-xs font-mono text-zinc-400">{r.token} · confidence {r.conf.toLowerCase()} · {r.time}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
