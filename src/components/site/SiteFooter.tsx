import { Link } from "@tanstack/react-router";

export function SiteFooter() {
  return (
    <footer className="border-t border-white/[0.08] bg-black text-white">
      <div className="mx-auto max-w-7xl px-8 py-24 md:px-12 md:py-32">
        <div className="grid gap-16 md:grid-cols-12">
          {/* Main Editorial Brand Statement */}
          <div className="space-y-6 md:col-span-5">
            <span className="text-xl font-medium tracking-[0.24em] font-sans">
              CADELYT
            </span>
            <p className="max-w-md text-sm font-light leading-relaxed text-zinc-400">
              The culture-defining Solana surveillance terminal. Built for capital allocators, on-chain investigators, and high-conviction traders observing real-time ledger velocity.
            </p>
            <div className="pt-2 flex items-center gap-2 text-xs font-sans text-zinc-500">
              <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
              <span>SOLANA MAINNET · REAL-TIME TELEMETRY</span>
            </div>
          </div>

          {/* Directory Navigation Columns */}
          <div className="md:col-span-2 space-y-4">
            <span className="text-[11px] font-sans uppercase tracking-[0.2em] text-zinc-500 block">
              PLATFORM
            </span>
            <ul className="space-y-3 text-sm font-light text-zinc-400">
              <li><Link to="/wallet-intelligence" className="hover:text-white transition-colors">Wallet Intelligence</Link></li>
              <li><Link to="/smart-money" className="hover:text-white transition-colors">Smart Money Q1 2027</Link></li>
              <li><Link to="/pricing" className="hover:text-white transition-colors">Membership</Link></li>
              <li><Link to="/docs" className="hover:text-white transition-colors">API Docs</Link></li>
            </ul>
          </div>

          <div className="md:col-span-2 space-y-4">
            <span className="text-[11px] font-sans uppercase tracking-[0.2em] text-zinc-500 block">
              RESEARCH
            </span>
            <ul className="space-y-3 text-sm font-light text-zinc-400">
              <li><Link to="/docs" className="hover:text-white transition-colors">Methodology</Link></li>
              <li><Link to="/wallet-intelligence" className="hover:text-white transition-colors">Whale Forensics</Link></li>
              <li><Link to="/wallet-intelligence" className="hover:text-white transition-colors">MEV Isolation</Link></li>
              <li><Link to="/terms" className="hover:text-white transition-colors">Audit Integrity</Link></li>
            </ul>
          </div>

          <div className="md:col-span-3 space-y-4">
            <span className="text-[11px] font-sans uppercase tracking-[0.2em] text-zinc-500 block">
              HEADQUARTERS
            </span>
            <div className="text-xs font-sans text-zinc-400 space-y-1.5 leading-relaxed">
              <div>SINGAPORE // TOKYO // REMOTE</div>
              <div className="text-zinc-500">Decentralized Solana Validator Nodes</div>
              <div className="pt-4 text-zinc-400 font-sans text-xs">
                Inquiries: <span className="text-white">intel@cadelyt.com</span>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Editorial Bar */}
        <div className="mt-24 pt-8 border-t border-white/[0.06] flex flex-col md:flex-row items-start md:items-center justify-between gap-4 text-xs font-sans text-zinc-500">
          <div>© {new Date().getFullYear()} CADELYT MANAGEMENT. ALL RIGHTS RESERVED.</div>
          <div className="flex items-center gap-6">
            <Link to="/privacy" className="hover:text-zinc-300 transition-colors">PRIVACY POLICY</Link>
            <Link to="/terms" className="hover:text-zinc-300 transition-colors">TERMS OF SERVICE</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
