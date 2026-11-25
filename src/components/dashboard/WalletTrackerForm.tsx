import React, { useState } from "react";
import { Plus, ShieldAlert, Sparkles, Check, AlertCircle, Wallet } from "lucide-react";
import { toast } from "sonner";
import { isValidSolanaAddress } from "@/lib/solana";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { WALLET_GROUP_OPTIONS, type WalletGroup } from "@/components/dashboard/TrackedWalletsList";

interface WalletTrackerFormProps {
  onAddWallet: (data: {
    address: string;
    label: string;
    tags: string[];
  }) => Promise<{ ok: boolean; error?: string }>;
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
  const [group, setGroup] = useState<WalletGroup | null>(null);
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
      toast.error(
        `Wallet limit reached (${walletCount}/${effectiveLimit}). Upgrade to Pro to track up to 25 wallets.`,
      );
      return;
    }

    setSubmitting(true);
    try {
      const parsedTags = tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

      const selectedGroup = group
        ? WALLET_GROUP_OPTIONS.find((option) => option.key === group)
        : null;
      if (
        selectedGroup &&
        !parsedTags.some((tag) => tag.toLowerCase().replaceAll("_", "-") === selectedGroup.tag)
      ) {
        parsedTags.push(selectedGroup.tag);
      }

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
        setGroup(null);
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
    <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-2xl p-5 sm:p-6 relative overflow-hidden shadow-[0_10px_35px_rgba(0,0,0,0.5)] transition-all">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-5 border-b border-white/[0.08]">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.12] bg-white/[0.04] text-white shadow-[0_2px_10px_rgba(0,0,0,0.5)]">
            <Wallet className="h-4 w-4 text-white" />
          </div>
          <div>
            <h2 className="text-sm font-bold tracking-tight font-sans text-white">
              Track New Solana Wallet
            </h2>
            <p className="text-xs text-zinc-300 mt-0.5 font-normal drop-shadow-sm">
              Live transaction indexing begins immediately upon registration.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Badge
            variant="outline"
            className="rounded-full border border-white/[0.12] bg-white/[0.04] text-zinc-200 font-mono text-[10px] px-3 py-1 backdrop-blur-md"
          >
            {walletCount} / {effectiveLimit} Wallets
          </Badge>
        </div>
      </div>

      <div className="pt-5">
        {isAtCapacity && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/20 bg-zinc-900 p-4 text-xs text-zinc-200">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="h-4 w-4 shrink-0 text-white" />
              <span>You have reached your {effectiveLimit}-wallet limit on the current tier.</span>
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
                  <span className="text-zinc-500 font-sans text-[10px] uppercase tracking-wider">
                    Try sample:
                  </span>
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

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10px] font-sans uppercase tracking-[0.14em] text-zinc-300 font-medium">
                Wallet Group (Optional)
              </label>
              <span className="text-[10px] font-sans text-zinc-500">Adds a classification tag</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {WALLET_GROUP_OPTIONS.map((option) => {
                const Icon = option.icon;
                const isActive = group === option.key;
                return (
                  <button
                    key={option.key}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setGroup(isActive ? null : option.key)}
                    disabled={submitting || isAtCapacity}
                    className={cn(
                      "rounded-xl border px-3 py-2.5 text-left transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-50",
                      isActive
                        ? "border-white/[0.3] bg-white/[0.10] shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
                        : "border-white/[0.08] bg-white/[0.02] hover:border-white/[0.18] hover:bg-white/[0.05]",
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <Icon
                        className={cn(
                          "h-3.5 w-3.5 shrink-0",
                          isActive ? "text-white" : "text-zinc-400",
                        )}
                      />
                      <span
                        className={cn(
                          "text-xs font-medium",
                          isActive ? "text-white" : "text-zinc-200",
                        )}
                      >
                        {option.label}
                      </span>
                    </span>
                    <span className="mt-1 block text-[10px] leading-snug text-zinc-400">
                      {option.description}
                    </span>
                  </button>
                );
              })}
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
