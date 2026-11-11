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
    <div className="cadelyt-glass-indigo rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-indigo-400/20 px-5 sm:px-6 py-4 bg-gradient-to-r from-indigo-500/[0.16] via-violet-500/[0.1] to-cyan-500/[0.06]">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-indigo-400/30 bg-gradient-to-br from-indigo-500/25 via-violet-500/15 to-cyan-500/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]">
            <Wallet className="h-4 w-4 text-cyan-300" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-white">
              Track New Solana Wallet
            </h2>
            <p className="text-xs text-zinc-300/80 mt-0.5">
              Live transaction indexing begins immediately upon registration.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-mono text-indigo-200/75">Capacity:</span>
          <Badge
            variant="outline"
            className={
              isAtCapacity
                ? "border-amber-500/35 bg-amber-500/15 text-amber-300 font-mono text-[10px] tabular-nums"
                : "border-cyan-400/30 bg-gradient-to-r from-indigo-500/20 to-cyan-500/20 text-cyan-200 font-mono text-[10px] tabular-nums"
            }
          >
            {walletCount} / {walletLimit} Wallets
          </Badge>
        </div>
      </div>

      <div className="p-5 sm:p-6">
        {isAtCapacity && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-300">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" />
              <span>
                You have reached your {walletLimit}-wallet limit on the current tier.
              </span>
            </div>
            {onUpgradeClick && (
              <Button
                size="sm"
                variant="outline"
                onClick={onUpgradeClick}
                className="h-7 text-xs border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 shrink-0 font-medium"
              >
                <Sparkles className="mr-1 h-3 w-3" /> Upgrade to Pro (25 Wallets)
              </Button>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="md:col-span-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-mono uppercase tracking-[0.12em] text-zinc-300 font-medium">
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
                className="font-mono text-xs h-10 bg-[#060919]/75 border-indigo-400/25 text-white placeholder-slate-500 focus:border-cyan-400/60 focus:ring-1 focus:ring-cyan-400/35"
                autoComplete="off"
                spellCheck="false"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-mono uppercase tracking-[0.12em] text-zinc-300 font-medium">
                Display Label (Optional)
              </label>
              <Input
                placeholder="e.g. Founder Treasury"
                maxLength={60}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                disabled={submitting || isAtCapacity}
                className="text-xs h-10 bg-[#060919]/75 border-indigo-400/25 text-white placeholder-slate-500 focus:border-cyan-400/60 focus:ring-1 focus:ring-cyan-400/35"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-1">
            <div className="flex-1 sm:max-w-md space-y-1.5">
              <label className="text-[11px] font-mono uppercase tracking-[0.12em] text-zinc-300 font-medium">
                Tags (Comma Separated)
              </label>
              <Input
                placeholder="e.g. vault, mev-bot, trading"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                disabled={submitting || isAtCapacity}
                className="text-xs h-9 bg-[#060919]/75 border-indigo-400/25 text-white placeholder-slate-500 focus:border-cyan-400/60 focus:ring-1 focus:ring-cyan-400/35"
              />
            </div>

            <Button
              type="submit"
              disabled={submitting || isAtCapacity || !hasInput || !isValid}
              className="h-9 px-5 bg-gradient-to-r from-indigo-500 via-violet-500 to-cyan-500 text-white hover:brightness-110 border border-white/15 shadow-[0_8px_22px_-6px_rgba(99,102,241,0.65)] text-xs font-medium press shrink-0 w-full sm:w-auto transition-all"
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
