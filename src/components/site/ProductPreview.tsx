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
    <div className="overflow-hidden rounded-2xl border border-white/[0.12] bg-zinc-950/80 backdrop-blur-xl shadow-2xl text-left transition-all duration-500 hover:border-white/20">
      <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4 bg-white/[0.02]">
        <div className="flex items-center gap-2.5 text-xs font-mono tracking-wider text-zinc-400">
          <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
          <span>LIVE WATCHLIST TELEMETRY</span>
        </div>
        <span className="rounded-full border border-white/10 px-3 py-1 font-mono text-[11px] text-zinc-400 bg-black/40">
          Mainnet-Beta Verified
        </span>
      </div>
      <div className="grid md:grid-cols-[1.65fr_1fr]">
        <table className="w-full text-sm">
          <thead className="text-[11px] uppercase tracking-widest text-zinc-500 border-b border-white/[0.06] bg-black/30">
            <tr>
              <th className="px-6 py-3.5 text-left font-medium">Wallet Identity</th>
              <th className="px-4 py-3.5 text-left font-medium">Action</th>
              <th className="hidden px-4 py-3.5 text-left font-medium sm:table-cell">Asset</th>
              <th className="px-6 py-3.5 text-right font-medium">Recency</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.04]">
            {rows.map((r) => (
              <tr key={r.addr} className="group transition-colors duration-300 hover:bg-white/[0.04]">
                <td className="px-6 py-4">
                  <div className="font-medium text-white group-hover:text-zinc-200">{r.name}</div>
                  <div className="font-mono text-xs text-zinc-500">{r.addr}</div>
                </td>
                <td className="px-4 py-4 font-mono text-xs text-zinc-300">{r.type}</td>
                <td className="hidden px-4 py-4 font-mono text-xs font-medium text-white sm:table-cell">{r.token}</td>
                <td className="tabular px-6 py-4 text-right font-mono text-xs text-zinc-400">{r.time}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="hidden border-l border-white/[0.08] bg-black/40 p-6 md:block">
          <div className="flex items-center gap-2 font-mono text-xs tracking-wider text-zinc-400">
            <Bell className="h-3.5 w-3.5 text-white" />
            <span>DISPATCH FEED</span>
          </div>
          {rows.slice(0, 3).map((r, i) => (
            <div key={r.addr} className="rise mt-3.5 rounded-xl border border-white/[0.08] bg-zinc-900/50 p-4 transition-all duration-300 hover:border-white/20 hover:bg-zinc-900/80" style={{ animationDelay: `${300 + i * 140}ms` }}>
              <div className="text-xs font-medium text-white">{r.name} · {r.type}</div>
              <div className="mt-1.5 text-xs font-mono text-zinc-400">{r.token} · confidence {r.conf.toLowerCase()} · {r.time}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
