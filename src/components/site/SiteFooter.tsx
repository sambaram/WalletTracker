import { Link } from "@tanstack/react-router";

export function SiteFooter() {
  return (
    <footer className="bg-ink text-ink-foreground">
      <div className="mx-auto grid max-w-7xl gap-12 px-6 py-16 md:grid-cols-[2fr_1fr_1fr_1fr]">
        <div>
          <div className="text-[15px] font-semibold tracking-[0.18em]">CADELYT</div>
          <p className="mt-4 max-w-xs text-sm text-ink-muted">
            Solana wallet intelligence built on verifiable on-chain evidence. Information only — not financial advice.
          </p>
        </div>
        <FooterCol title="Product" links={[["/wallet-intelligence", "Wallet Intelligence"], ["/smart-money", "Smart Money (Q1 2027 Roadmap)"], ["/pricing", "Pricing"]]} />
        <FooterCol title="Resources" links={[["/docs", "Documentation"], ["/docs", "Methodology"]]} />
        <FooterCol title="Legal" links={[["/terms", "Terms"], ["/privacy", "Privacy"]]} />
      </div>
      <div className="border-t border-ink-border">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-2 px-6 py-6 text-xs text-ink-muted md:flex-row">
          <span>© {new Date().getFullYear()} CADELYT</span>
          <span>Historical performance does not guarantee future results.</span>
        </div>
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <div className="text-sm font-medium">{title}</div>
      <ul className="mt-4 space-y-2.5 text-sm text-ink-muted">
        {links.map(([to, label]) => (
          <li key={label}><Link to={to} className="transition-colors hover:text-ink-foreground">{label}</Link></li>
        ))}
      </ul>
    </div>
  );
}
