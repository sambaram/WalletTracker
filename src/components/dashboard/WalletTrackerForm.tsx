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
    <div className="rounded-xl border border-zinc-800/80 bg-[#09090b] shadow-2xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800/80 px-6 py-4 bg-zinc-950/40">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/80">
            <Wallet className="h-4 w-4 text-zinc-300" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-white">Track New Solana Wallet</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Live transaction indexing begins immediately upon registration.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-mono text-zinc-400">Capacity:</span>
          <Badge
            variant="outline"
            className={
              isAtCapacity
                ? "border-amber-500/30 bg-amber-500/10 text-amber-400 font-mono text-[10px]"
                : "border-zinc-800 bg-zinc-900 text-zinc-300 font-mono text-[10px]"
            }
          >
            {walletCount} / {walletLimit} Wallets
          </Badge>
        </div>
      </div>

      <div className="p-6">
        {isAtCapacity && (
          <div className="mb-5 flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-400">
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
                className="h-7 text-xs border-amber-500/40 bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 shrink-0 font-medium"
              >
                <Sparkles className="mr-1 h-3 w-3" /> Upgrade to Pro (25 Wallets)
              </Button>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="md:col-span-2 space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-mono text-zinc-300 font-medium">
                  PUBLIC SOLANA ADDRESS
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
                className="font-mono text-xs h-10 bg-black/60 border-zinc-800 text-zinc-200 placeholder-zinc-600 focus:border-zinc-700"
                autoComplete="off"
                spellCheck="false"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-mono text-zinc-300 font-medium">
                DISPLAY LABEL (OPTIONAL)
              </label>
              <Input
                placeholder="e.g. Founder Treasury"
                maxLength={60}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                disabled={submitting || isAtCapacity}
                className="text-xs h-10 bg-black/60 border-zinc-800 text-zinc-200 placeholder-zinc-600 focus:border-zinc-700"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="flex-1 max-w-md space-y-1.5">
              <label className="text-xs font-mono text-zinc-300 font-medium">
                TAGS (COMMA SEPARATED)
              </label>
              <Input
                placeholder="e.g. vault, mev-bot, trading"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                disabled={submitting || isAtCapacity}
                className="text-xs h-9 bg-black/60 border-zinc-800 text-zinc-200 placeholder-zinc-600 focus:border-zinc-700"
              />
            </div>

            <Button
              type="submit"
              disabled={submitting || isAtCapacity || !hasInput || !isValid}
              className="h-9 px-5 bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-medium self-end press shrink-0"
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {submitting ? "Adding Wallet…" : "Track Wallet"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
