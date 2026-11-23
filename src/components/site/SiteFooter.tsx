import { Link } from "@tanstack/react-router";

export function SiteFooter() {
  return (
    <footer className="border-t border-zinc-900 bg-black text-white">
      <div className="mx-auto max-w-7xl px-6 py-16 md:px-12 md:py-20">
        <div className="grid gap-12 md:grid-cols-12">
          {/* Brand & Description */}
          <div className="space-y-4 md:col-span-5">
            <span className="text-lg font-semibold tracking-wider font-sans text-white">
              CADELYT
            </span>
            <p className="max-w-sm text-xs leading-relaxed text-zinc-400 font-light">
              Real-time Solana wallet tracking and smart money telemetry. Inspect transactions, follow high-conviction wallets, and receive instant Telegram alerts.
            </p>
            <div className="flex items-center gap-2 text-xs font-sans text-zinc-500 pt-1">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span>Solana Mainnet Telemetry</span>
            </div>
          </div>

          {/* Navigation Columns */}
          <div className="md:col-span-2 space-y-3">
            <span className="text-[11px] font-sans uppercase tracking-wider text-zinc-400 font-medium block">
              Product
            </span>
            <ul className="space-y-2.5 text-xs text-zinc-400">
              <li><Link to="/wallet-intelligence" className="hover:text-white transition-colors">Wallet Intelligence</Link></li>
              <li><Link to="/pricing" className="hover:text-white transition-colors">Pricing</Link></li>
              <li><Link to="/dashboard" className="hover:text-white transition-colors">Terminal</Link></li>
              <li><Link to="/docs" className="hover:text-white transition-colors">Documentation</Link></li>
            </ul>
          </div>

          <div className="md:col-span-2 space-y-3">
            <span className="text-[11px] font-sans uppercase tracking-wider text-zinc-400 font-medium block">
              Resources
            </span>
            <ul className="space-y-2.5 text-xs text-zinc-400">
              <li><Link to="/docs" className="hover:text-white transition-colors">Quick Start</Link></li>
              <li><Link to="/terms" className="hover:text-white transition-colors">Security &amp; Privacy</Link></li>
              <li><Link to="/terms" className="hover:text-white transition-colors">Terms of Service</Link></li>
            </ul>
          </div>

          <div className="md:col-span-3 space-y-3">
            <span className="text-[11px] font-sans uppercase tracking-wider text-zinc-400 font-medium block">
              Contact
            </span>
            <div className="text-xs text-zinc-400 space-y-2 leading-relaxed font-light">
              <p>For questions or feedback, reach out to our team:</p>
              <a
                href="mailto:cadelyt.dev@gmail.com"
                className="text-white hover:underline block font-sans"
              >
                cadelyt.dev@gmail.com
              </a>
            </div>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="mt-16 pt-8 border-t border-zinc-900 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs font-sans text-zinc-500">
          <div>© {new Date().getFullYear()} CADELYT. All rights reserved.</div>
          <div className="flex items-center gap-6">
            <Link to="/privacy" className="hover:text-zinc-300 transition-colors">Privacy Policy</Link>
            <Link to="/terms" className="hover:text-zinc-300 transition-colors">Terms of Service</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
