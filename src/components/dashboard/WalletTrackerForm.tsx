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
  onUpgradeClick?: (() => void) | undefined;
}

export function WalletTrackerForm({
  onAddWallet,
  walletCount,
  walletLimit,
  onUpgradeClick,
}: WalletTrackerFormProps) {
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [tags, setTags] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const trimmedAddress = address.trim();
  const hasInput = trimmedAddress.length > 0;
  const isValid = hasInput ? isValidSolanaAddress(trimmedAddress) : true;
  const isAtCapacity = walletCount >= walletLimit;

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
      toast.error(`Wallet limit reached (${walletCount}/${walletLimit}). Upgrade to Pro to track up to 25 wallets.`);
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
    <div className="cadelyt-prism-violet cadelyt-enter rounded-[20px] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.10] px-5 sm:px-6 py-4 bg-[rgba(255,255,255,0.03)]">
        <div className="flex items-center gap-3.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.18] bg-[rgba(255,255,255,0.08)] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]">
            <Wallet className="h-4 w-4 text-zinc-100" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-white">
              Track New Solana Wallet
            </h2>
            <p className="text-xs text-zinc-300/75 mt-0.5">
              Live transaction indexing begins immediately upon registration.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-zinc-400 uppercase tracking-wider">Capacity</span>
          <Badge
            variant="outline"
            className={
              isAtCapacity
                ? "rounded-full border-amber-400/35 bg-amber-500/15 text-amber-200 font-mono text-[10px] px-2.5 py-0.5 tabular-nums"
                : "rounded-full border-white/[0.24] bg-[rgba(255,255,255,0.09)] text-zinc-100 font-mono text-[10px] px-2.5 py-0.5 tabular-nums"
            }
          >
            {walletCount} / {walletLimit} Wallets
          </Badge>
        </div>
      </div>

      <div className="p-5 sm:p-6">
        {isAtCapacity && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 text-xs text-amber-200">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-300" />
              <span>
                You have reached your {walletLimit}-wallet limit on the current tier.
              </span>
            </div>
            {onUpgradeClick && (
              <Button
                size="sm"
                variant="outline"
                onClick={onUpgradeClick}
                className="h-8 rounded-full text-xs border-amber-400/40 bg-amber-500/15 text-amber-100 hover:bg-amber-500/25 shrink-0 font-medium cursor-pointer"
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
                <label className="text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-300 font-medium">
                  Public Solana Address
                </label>
                {hasInput && (
                  <span
                    className={`text-[10px] font-mono flex items-center gap-1 ${
                      isValid ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    {isValid ? (
                      <>
                        <Check className="h-3 w-3" /> Valid Base58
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
                className="font-mono text-xs h-10 rounded-xl bg-black/35 border-white/[0.11] text-white placeholder-zinc-500 focus:border-white/45 focus:ring-1 focus:ring-white/25 transition-all"
                autoComplete="off"
                spellCheck="false"
              />
              {!hasInput && !isAtCapacity && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-zinc-400">
                  <span className="text-zinc-500 font-mono text-[10px] uppercase tracking-wider">Try sample:</span>
                  <button
                    type="button"
                    onClick={() => {
                      setAddress("vines1vzrYbzLMRdu58sy5XTSEPbEK7mg3R69gkKzk7");
                      setLabel("Foundation Treasury");
                      setTags("treasury, solana");
                    }}
                    className="rounded-md border border-white/[0.12] bg-[rgba(255,255,255,0.04)] px-2 py-0.5 font-mono text-[10px] text-zinc-300 hover:text-white hover:border-white/25 hover:bg-[rgba(255,255,255,0.08)] transition-colors cursor-pointer"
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
                    className="rounded-md border border-white/[0.12] bg-[rgba(255,255,255,0.04)] px-2 py-0.5 font-mono text-[10px] text-zinc-300 hover:text-white hover:border-white/25 hover:bg-[rgba(255,255,255,0.08)] transition-colors cursor-pointer"
                  >
                    Raydium AMM V4
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-300 font-medium">
                Display Label (Optional)
              </label>
              <Input
                placeholder="e.g. Founder Treasury"
                maxLength={60}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                disabled={submitting || isAtCapacity}
                className="text-xs h-10 rounded-xl bg-black/35 border-white/[0.11] text-white placeholder-zinc-500 focus:border-white/45 focus:ring-1 focus:ring-white/25 transition-all"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-1">
            <div className="flex-1 sm:max-w-md space-y-1.5">
              <label className="text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-300 font-medium">
                Tags (Comma Separated)
              </label>
              <Input
                placeholder="e.g. vault, mev-bot, trading"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                disabled={submitting || isAtCapacity}
                className="text-xs h-9 rounded-xl bg-black/35 border-white/[0.11] text-white placeholder-zinc-500 focus:border-white/45 focus:ring-1 focus:ring-white/25 transition-all"
              />
            </div>

            <Button
              type="submit"
              disabled={submitting || isAtCapacity || !hasInput || !isValid}
              className="h-9 px-5 rounded-full bg-primary text-primary-foreground hover:opacity-95 shadow-[0_10px_28px_-6px_rgba(255,255,255,0.45)] text-xs font-semibold press shrink-0 w-full sm:w-auto transition-all active:scale-[0.98] cursor-pointer"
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
