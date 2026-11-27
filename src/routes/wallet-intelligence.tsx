import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { MarketingLayout, PageIntro } from "@/components/site/MarketingLayout";
import { ProductPreview } from "@/components/site/ProductPreview";
import { Reveal } from "@/components/site/Reveal";
import { HeroWalletSearch } from "@/components/site/HeroWalletSearch";
import { WalletConnectModal } from "@/components/wallet/WalletConnectModal";

export const walletIntelligenceSearchSchema = z.object({
  wallet: z.string().optional(),
  scan: z.string().optional(),
});

export const Route = createFileRoute("/wallet-intelligence")({
  validateSearch: walletIntelligenceSearchSchema,
  head: () => ({
    meta: [
      { title: "Wallet Intelligence — CADELYT" },
      {
        name: "description",
        content:
          "Track public Solana wallets, inspect activity and get alerts on new transactions.",
      },
      { property: "og:title", content: "Wallet Intelligence — CADELYT" },
      { property: "og:description", content: "Track and investigate public Solana wallets." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Page,
});

const items = [
  ["Validated addresses", "Every address is checked on your device and again on our servers."],
  ["Labels, tags, notes", "Organize your watchlist your way, then search and filter it."],
  ["Pause and resume", "Stop monitoring a wallet without losing its history."],
  ["Monitoring checkpoints", "Adding a wallet never floods you with alerts for old activity."],
  ["Classified activity", "Swaps, token transfers, SOL transfers, or Unknown — with confidence."],
  [
    "Noise & threat filters",
    "Hide observed-only noise and micro-SOL dust, or jump straight to AML-flagged rows.",
  ],
  [
    "AML source-of-funds screen",
    "OFAC counterparties, privacy mixers and bridge hops are attached to every transaction dossier.",
  ],
  [
    "Market & contract explorers",
    "Jump to DexScreener, Photon or Solscan for any token, transaction or account.",
  ],
];

function Page() {
  const search = Route.useSearch();
  const targetWallet = (search?.wallet || search?.scan)?.trim();
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (typeof window === "undefined" || !targetWallet) return;
    const isAuthed =
      Boolean(localStorage.getItem("cadelyt_wallet_address")) ||
      Boolean(localStorage.getItem("sb-zafbemoqtnhtbccubfgu-auth-token"));

    if (isAuthed) {
      void navigate({
        to: "/dashboard",
        search: { tab: "intelligence", scan: targetWallet },
      });
    }
  }, [targetWallet, navigate]);

  return (
    <MarketingLayout>
      <PageIntro eyebrow="Wallet Intelligence" title="Every move, on the record.">
        Follow any public Solana wallet and see exactly what it does — classified from on-chain
        evidence.
      </PageIntro>

      {/* Address Reconnaissance & Interactive Forensics Drawer */}
      <div className="mx-auto max-w-4xl px-6 mb-12">
        <HeroWalletSearch
          initialAddress={targetWallet}
          autoOpen={Boolean(targetWallet)}
          onStartTracking={() => setWalletModalOpen(true)}
        />
      </div>

      <div className="mx-auto max-w-5xl px-6">
        <ProductPreview />
      </div>
      <section className="mx-auto grid max-w-7xl gap-x-12 gap-y-14 px-6 py-24 md:grid-cols-3">
        {items.map(([t, d], i) => (
          <Reveal key={t} delay={i * 50} className="border-t pt-6">
            <h3 className="text-lg font-medium">{t}</h3>
            <p className="mt-2 text-sm text-muted-foreground">{d}</p>
          </Reveal>
        ))}
      </section>
      <div className="pb-28 text-center">
        <Button asChild size="lg" className="press">
          <Link to="/auth" search={{ mode: "signup" }}>
            Start Tracking
          </Link>
        </Button>
      </div>

      <WalletConnectModal open={walletModalOpen} onOpenChange={setWalletModalOpen} />
    </MarketingLayout>
  );
}
