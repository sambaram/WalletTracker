import { Link } from "@tanstack/react-router";

export function SiteFooter() {
  return (
    <footer className="relative z-20 border-t border-white/[0.12] bg-black/95 backdrop-blur-3xl text-white shadow-[0_-20px_50px_rgba(0,0,0,0.8)]">
      <div className="mx-auto max-w-7xl px-6 py-16 md:px-12 md:py-20">
        <div className="grid gap-12 md:grid-cols-12">
          {/* Brand & Description */}
          <div className="space-y-4 md:col-span-5">
            <span className="text-xl font-bold tracking-[0.2em] font-sans inline-block bg-gradient-to-b from-white via-white/95 to-white/55 bg-clip-text text-transparent drop-shadow-[0_2px_14px_rgba(255,255,255,0.25)]">
              CADELYT
            </span>
            <p className="max-w-sm text-xs leading-relaxed text-zinc-200/90 font-normal drop-shadow-[0_1px_4px_rgba(0,0,0,0.8)]">
              Real-time Solana wallet tracking and smart money telemetry. Inspect transactions, follow high-conviction wallets, and receive instant Telegram alerts.
            </p>
            <div className="pt-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-white/[0.14] bg-white/[0.04] px-3.5 py-1.5 text-xs font-sans text-zinc-200 backdrop-blur-xl shadow-[0_4px_16px_rgba(0,0,0,0.6)]">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                <span className="font-medium tracking-wide">Solana Mainnet Telemetry</span>
              </div>
            </div>
          </div>

          {/* Navigation Columns */}
          <div className="md:col-span-2 space-y-3">
            <span className="text-[11px] font-sans uppercase tracking-[0.18em] font-semibold block bg-gradient-to-b from-white via-white/90 to-white/60 bg-clip-text text-transparent drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)]">
              Product
            </span>
            <ul className="space-y-2.5 text-xs text-zinc-300">
              <li>
                <Link to="/wallet-intelligence" className="text-zinc-300 hover:text-white transition-colors duration-200 inline-block drop-shadow-sm hover:translate-x-0.5">
                  Wallet Intelligence
                </Link>
              </li>
              <li>
                <Link to="/pricing" className="text-zinc-300 hover:text-white transition-colors duration-200 inline-block drop-shadow-sm hover:translate-x-0.5">
                  Pricing
                </Link>
              </li>
              <li>
                <Link to="/dashboard" className="text-zinc-300 hover:text-white transition-colors duration-200 inline-block drop-shadow-sm hover:translate-x-0.5">
                  Terminal
                </Link>
              </li>
              <li>
                <Link to="/docs" className="text-zinc-300 hover:text-white transition-colors duration-200 inline-block drop-shadow-sm hover:translate-x-0.5">
                  Documentation
                </Link>
              </li>
            </ul>
          </div>

          <div className="md:col-span-2 space-y-3">
            <span className="text-[11px] font-sans uppercase tracking-[0.18em] font-semibold block bg-gradient-to-b from-white via-white/90 to-white/60 bg-clip-text text-transparent drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)]">
              Resources
            </span>
            <ul className="space-y-2.5 text-xs text-zinc-300">
              <li>
                <Link to="/docs" className="text-zinc-300 hover:text-white transition-colors duration-200 inline-block drop-shadow-sm hover:translate-x-0.5">
                  Quick Start
                </Link>
              </li>
              <li>
                <Link to="/terms" className="text-zinc-300 hover:text-white transition-colors duration-200 inline-block drop-shadow-sm hover:translate-x-0.5">
                  Security &amp; Privacy
                </Link>
              </li>
              <li>
                <Link to="/terms" className="text-zinc-300 hover:text-white transition-colors duration-200 inline-block drop-shadow-sm hover:translate-x-0.5">
                  Terms of Service
                </Link>
              </li>
            </ul>
          </div>

          <div className="md:col-span-3 space-y-3">
            <span className="text-[11px] font-sans uppercase tracking-[0.18em] font-semibold block bg-gradient-to-b from-white via-white/90 to-white/60 bg-clip-text text-transparent drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)]">
              Contact
            </span>
            <div className="text-xs text-zinc-300 space-y-2.5 leading-relaxed font-normal">
              <p className="drop-shadow-sm">For questions or feedback, reach out to our team:</p>
              <a
                href="mailto:cadelyt.dev@gmail.com"
                className="inline-block rounded-xl border border-white/[0.14] bg-white/[0.04] px-3.5 py-1.5 text-xs font-sans text-white hover:text-white hover:bg-white/[0.09] hover:border-white/30 transition-all backdrop-blur-xl shadow-[0_4px_16px_rgba(0,0,0,0.5)] font-medium"
              >
                cadelyt.dev@gmail.com
              </a>
            </div>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="mt-16 pt-8 border-t border-white/[0.08] flex flex-col sm:flex-row items-center justify-between gap-4 text-xs font-sans text-zinc-400">
          <div className="drop-shadow-sm">© {new Date().getFullYear()} CADELYT. All rights reserved.</div>
          <div className="flex items-center gap-6">
            <Link to="/privacy" className="hover:text-white transition-colors duration-200 drop-shadow-sm">Privacy Policy</Link>
            <Link to="/terms" className="hover:text-white transition-colors duration-200 drop-shadow-sm">Terms of Service</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
