import { useState, useEffect } from "react";
import { X, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export const BETA_ONBOARDING_STORAGE_KEY = "cadelyt_beta_onboarding_dismissed";

interface BetaOnboardingCardProps {
  forceShow?: boolean | undefined;
  onDismiss?: (() => void) | undefined;
}

export function BetaOnboardingCard({ forceShow, onDismiss }: BetaOnboardingCardProps) {
  const [isDismissed, setIsDismissed] = useState<boolean>(true); // default true for SSR
  const [mounted, setMounted] = useState<boolean>(false);

  useEffect(() => {
    setMounted(true);
    if (forceShow !== undefined) {
      setIsDismissed(!forceShow);
    } else {
      const dismissed = localStorage.getItem(BETA_ONBOARDING_STORAGE_KEY) === "true";
      setIsDismissed(dismissed);
    }
  }, [forceShow]);

  if (!mounted || isDismissed) {
    return null;
  }

  const handleDismiss = () => {
    localStorage.setItem(BETA_ONBOARDING_STORAGE_KEY, "true");
    setIsDismissed(true);
    onDismiss?.();
  };

  return (
    <div className="surface relative mt-6 border p-6">
      <button
        onClick={handleDismiss}
        className="absolute right-4 top-4 rounded-sm p-1 text-muted-foreground transition-colors hover:text-foreground"
        aria-label="Dismiss guide"
      >
        <X className="h-4 w-4" />
      </button>

      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="text-xs uppercase tracking-wider">
          Closed Beta Guide
        </Badge>
        <span className="text-xs text-muted-foreground">Solana Wallet Intelligence</span>
      </div>

      <h2 className="mt-2 text-lg font-semibold tracking-tight">
        Track wallets. Decode the chain.
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Welcome to the CADELYT Closed Beta. Here is how to get started in 3 simple steps:
      </p>

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <div className="rounded-lg border bg-secondary/30 p-3.5">
          <div className="flex items-center gap-2 text-xs font-medium text-foreground">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[10px] text-primary-foreground font-semibold">
              1
            </span>
            <span>Add a Public Wallet</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Paste any public Solana address above (traders, pools, or your own). Never enter private keys or seed phrases — CADELYT strictly monitors public on-chain activity.
          </p>
        </div>

        <div className="rounded-lg border bg-secondary/30 p-3.5">
          <div className="flex items-center gap-2 text-xs font-medium text-foreground">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[10px] text-primary-foreground font-semibold">
              2
            </span>
            <span>Inspect Token Deltas</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Click <strong>Activity</strong> on any tracked wallet to open the transaction drawer. View decoded swaps, transfers, and exact net token balance changes.
          </p>
        </div>

        <div className="rounded-lg border bg-secondary/30 p-3.5">
          <div className="flex items-center gap-2 text-xs font-medium text-foreground">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[10px] text-primary-foreground font-semibold">
              3
            </span>
            <span>Refresh On Demand</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Use the <strong>Refresh</strong> button in the activity panel to pull the latest on-chain transactions via Helius RPC. Your Free plan includes up to 3 tracked wallets.
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1.5 font-medium text-foreground">
            <Shield className="h-3.5 w-3.5 text-foreground" />
            Live Features:
          </span>
          <span>Wallet Watchlist</span>
          <span>•</span>
          <span>On-Chain Ingestion</span>
          <span>•</span>
          <span>Token Balance Deltas</span>
          <span>•</span>
          <span className="text-muted-foreground/70">Smart Money & Bot Alerts (In Development)</span>
        </div>
        <Button size="sm" variant="ghost" onClick={handleDismiss} className="text-xs">
          Dismiss Guide
        </Button>
      </div>
    </div>
  );
}
