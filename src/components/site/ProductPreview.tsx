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
    <div className="surface overflow-hidden text-left">
      <div className="flex items-center justify-between border-b px-5 py-3">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="h-2 w-2 rounded-full bg-foreground" /> Watchlist · 4 wallets
        </div>
        <span className="rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">Sample data</span>
      </div>
      <div className="grid md:grid-cols-[1.6fr_1fr]">
        <table className="w-full text-sm">
          <thead className="text-xs text-subtle">
            <tr className="border-b">
              <th className="px-5 py-2.5 text-left font-normal">Wallet</th>
              <th className="px-3 py-2.5 text-left font-normal">Event</th>
              <th className="hidden px-3 py-2.5 text-left font-normal sm:table-cell">Token</th>
              <th className="px-5 py-2.5 text-right font-normal">Time</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.addr} className="border-b transition-colors last:border-0 hover:bg-secondary">
                <td className="px-5 py-3">
                  <div className="font-medium">{r.name}</div>
                  <div className="font-mono text-xs text-subtle">{r.addr}</div>
                </td>
                <td className="px-3 py-3">{r.type}</td>
                <td className="hidden px-3 py-3 font-mono text-xs sm:table-cell">{r.token}</td>
                <td className="tabular px-5 py-3 text-right text-muted-foreground">{r.time}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="hidden border-l bg-secondary p-5 md:block">
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><Bell className="h-3.5 w-3.5" /> Notifications</div>
          {rows.slice(0, 3).map((r, i) => (
            <div key={r.addr} className="rise mt-3 rounded-md border bg-background p-3" style={{ animationDelay: `${300 + i * 140}ms` }}>
              <div className="text-xs font-medium">{r.name} · {r.type}</div>
              <div className="mt-1 text-xs text-muted-foreground">{r.token} · confidence {r.conf.toLowerCase()} · {r.time}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
