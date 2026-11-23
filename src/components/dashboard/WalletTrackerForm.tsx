import React, { useState } from "react";
import { Plus, ShieldAlert, Sparkles, Check, AlertCircle, Wallet } from "lucide-react";
import { toast } from "sonner";
import { isValidSolanaAddress } from "@/lib/solana";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

interface WalletTrackerFormProps {
  onAddWallet: (data: { address: string; label: string; tags: string[] }) => Promise<{ ok: boolean; error?: string }>;
  walletCount: number;
  walletLimit: number;
  isPro?: boolean | undefined;
  onUpgradeClick?: (() => void) | undefined;
}

export function WalletTrackerForm({
  onAddWallet,
  walletCount,
  walletLimit,
  isPro,
  onUpgradeClick,
}: WalletTrackerFormProps) {
  const effectiveLimit = isPro ? 25 : walletLimit;
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [tags, setTags] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const trimmedAddress = address.trim();
  const hasInput = trimmedAddress.length > 0;
  const isValid = hasInput ? isValidSolanaAddress(trimmedAddress) : true;
  const isAtCapacity = walletCount >= effectiveLimit;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!trimmedAddress) {
      toast.error("Please enter a Solana public address");
      return;
    }
    if (!isValidSolanaAddress(trimmedAddress)) {
      toast.error("Not a valid Solana public address (must be valid base58 32-44 characters)");
      return;
    }
    if (isAtCapacity) {
      toast.error(`Wallet limit reached (${walletCount}/${effectiveLimit}). Upgrade to Pro to track up to 25 wallets.`);
      return;
    }

    setSubmitting(true);
    try {
      const parsedTags = tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

      const res = await onAddWallet({
        address: trimmedAddress,
        label: label.trim(),
        tags: parsedTags,
      });

      if (res.ok) {
        toast.success("Wallet added. Monitoring starts from now.");
        setAddress("");
        setLabel("");
        setTags("");
      } else {
        toast.error(res.error || "Failed to add wallet");
      }
    } catch {
      toast.error("Could not register wallet with tracking service");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="rounded-2xl border border-zinc-900 bg-zinc-950 p-6 sm:p-8 relative overflow-hidden transition-colors">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-zinc-900">
        <div className="flex items-center gap-3.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900/50">
            <Wallet className="h-4 w-4 text-white" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-white font-display">
              Track New Solana Wallet
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5 font-light">
              Live transaction indexing begins immediately upon registration.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[10px] luxury-eyebrow text-zinc-500">Capacity</span>
          <Badge
            variant="outline"
            className={
              isAtCapacity
                ? "rounded-full border-zinc-700 bg-zinc-900 text-zinc-300 font-sans text-[10px] px-3 py-0.5 tabular-nums"
                : "rounded-full border-zinc-800 bg-zinc-900/40 text-zinc-300 font-sans text-[10px] px-3 py-0.5 tabular-nums"
            }
          >
            {walletCount} / {effectiveLimit} Wallets
          </Badge>
        </div>
      </div>

      <div className="pt-6">
        {isAtCapacity && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/20 bg-zinc-900 p-4 text-xs text-zinc-200">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="h-4 w-4 shrink-0 text-white" />
              <span>
                You have reached your {effectiveLimit}-wallet limit on the current tier.
              </span>
            </div>
            {onUpgradeClick && (
              <Button
                size="sm"
                variant="outline"
                onClick={onUpgradeClick}
                className="h-8 rounded-full text-xs border-white/20 bg-white/10 text-white hover:bg-white/20 shrink-0 font-medium cursor-pointer"
              >
                <Sparkles className="mr-1.5 h-3 w-3" /> Upgrade to Pro (25 Wallets)
              </Button>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="md:col-span-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[10px] font-sans uppercase tracking-[0.14em] text-zinc-300 font-medium">
                  Public Solana Address
                </label>
                {hasInput && (
                  <span
                    className={`text-[10px] font-sans flex items-center gap-1 ${
                      isValid ? "text-white" : "text-zinc-400"
                    }`}
                  >
                    {isValid ? (
                      <>
                        <Check className="h-3 w-3 text-white" /> Valid Base58
                      </>
                    ) : (
                      <>
                        <AlertCircle className="h-3 w-3" /> Invalid Solana Address
                      </>
                    )}
                  </span>
                )}
              </div>
              <Input
                placeholder="e.g. 4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                disabled={submitting || isAtCapacity}
                aria-invalid={!isValid}
                className="font-sans text-xs h-11 rounded-2xl bg-black/60 border-white/[0.08] text-white placeholder-zinc-600 focus:border-white/30 focus:ring-1 focus:ring-white/20 transition-all px-4"
                autoComplete="off"
                spellCheck="false"
              />
              {!hasInput && !isAtCapacity && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-zinc-400">
                  <span className="text-zinc-500 font-sans text-[10px] uppercase tracking-wider">Try sample:</span>
                  <button
                    type="button"
                    onClick={() => {
                      setAddress("vines1vzrYbzLMRdu58sy5XTSEPbEK7mg3R69gkKzk7");
                      setLabel("Foundation Treasury");
                      setTags("treasury, solana");
                    }}
                    className="rounded-md border border-white/[0.12] bg-[rgba(255,255,255,0.04)] px-2 py-0.5 font-sans text-[10px] text-zinc-300 hover:text-white hover:border-white/25 hover:bg-[rgba(255,255,255,0.08)] transition-colors cursor-pointer"
                  >
                    Foundation Treasury
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddress("675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8");
                      setLabel("Raydium AMM V4");
                      setTags("dex, amm");
                    }}
                    className="rounded-md border border-white/[0.12] bg-[rgba(255,255,255,0.04)] px-2 py-0.5 font-sans text-[10px] text-zinc-300 hover:text-white hover:border-white/25 hover:bg-[rgba(255,255,255,0.08)] transition-colors cursor-pointer"
                  >
                    Raydium AMM V4
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-[10px] font-sans uppercase tracking-[0.14em] text-zinc-300 font-medium">
                Display Label (Optional)
              </label>
              <Input
                placeholder="e.g. Founder Treasury"
                maxLength={60}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                disabled={submitting || isAtCapacity}
                className="text-xs h-11 rounded-2xl bg-black/60 border-white/[0.08] text-white placeholder-zinc-600 focus:border-white/30 focus:ring-1 focus:ring-white/20 transition-all px-4"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-1">
            <div className="flex-1 sm:max-w-md space-y-1.5">
              <label className="text-[10px] font-sans uppercase tracking-[0.14em] text-zinc-300 font-medium">
                Tags (Comma Separated)
              </label>
              <Input
                placeholder="e.g. vault, mev-bot, trading"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                disabled={submitting || isAtCapacity}
                className="text-xs h-11 rounded-2xl bg-black/60 border-white/[0.08] text-white placeholder-zinc-600 focus:border-white/30 focus:ring-1 focus:ring-white/20 transition-all px-4"
              />
            </div>

            <Button
              type="submit"
              disabled={submitting || isAtCapacity || !hasInput || !isValid}
              className="h-11 px-7 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold press shrink-0 w-full sm:w-auto transition-all cursor-pointer"
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {submitting ? "Adding Wallet..." : "Track Wallet"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
