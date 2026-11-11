import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, useEffect } from "react";
import { Check, Copy, ExternalLink, HelpCircle, Loader2, ShieldCheck, Sparkles, CreditCard, Clock, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import {
  getUserEntitlement,
  createBillingInvoice,
  submitPaymentSignature,
  type CreateInvoiceResult,
} from "@/lib/billing.functions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { explorerAccountUrl, shortAddress, formatLamportsToSol } from "@/lib/solana";

export interface BillingStatusCardProps {
  isProduction?: boolean;
}

export function BillingStatusCard({ isProduction = false }: BillingStatusCardProps) {
  const qc = useQueryClient();
  const getEntitlement = useServerFn(getUserEntitlement);
  const createInvoice = useServerFn(createBillingInvoice);
  const submitPayment = useServerFn(submitPaymentSignature);

  const [activeInvoice, setActiveInvoice] = useState<
    Extract<CreateInvoiceResult, { ok: true }>["invoice"] | null
  >(null);
  const [signature, setSignature] = useState("");
  const [isGeneratingInvoice, setIsGeneratingInvoice] = useState(false);
  const [isSettling, setIsSettling] = useState(false);
  const [copiedAddress, setCopiedAddress] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);

  useEffect(() => {
    if (!activeInvoice?.expires_at) {
      setRemainingSeconds(null);
      return;
    }

    const calc = () => {
      const diff = Math.floor((new Date(activeInvoice.expires_at).getTime() - Date.now()) / 1000);
      return Math.max(0, diff);
    };

    setRemainingSeconds(calc());

    const interval = setInterval(() => {
      const rem = calc();
      setRemainingSeconds(rem);
      if (rem <= 0) {
        clearInterval(interval);
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [activeInvoice?.expires_at]);

  const {
    data: entitlementData,
    isLoading,
    error,
  } = useQuery({
    queryKey: ["user-entitlement"],
    queryFn: async () => {
      return await getEntitlement();
    },
  });

  const entitlement = entitlementData?.ok ? entitlementData.entitlement : null;

  async function handleCreateInvoice() {
    setIsGeneratingInvoice(true);
    try {
      const res = await createInvoice({ data: { planId: "pro" } });
      if (res.ok) {
        setActiveInvoice(res.invoice);
        toast.success("Pilot Pro invoice issued. Complete payment within 1 hour.");
      } else {
        toast.error(res.error || "Failed to create invoice.");
      }
    } catch {
      toast.error("Could not reach billing service. Please try again.");
    } finally {
      setIsGeneratingInvoice(false);
    }
  }

  async function handleSubmitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!activeInvoice) return;

    const trimmedSig = signature.trim();
    if (!trimmedSig) {
      toast.error("Please enter your Solana transaction signature.");
      return;
    }

    setIsSettling(true);
    try {
      const res = await submitPayment({
        data: {
          invoiceId: activeInvoice.id,
          signature: trimmedSig,
        },
      });

      if (res.ok) {
        toast.success(res.message);
        setSignature("");
        setActiveInvoice(null);
        // Refresh server-derived entitlement and wallet limits
        await qc.invalidateQueries({ queryKey: ["user-entitlement"] });
        await qc.invalidateQueries({ queryKey: ["limit"] });
      } else {
        toast.error(res.error || "Payment verification failed.");
      }
    } catch {
      toast.error("An unexpected error occurred during verification.");
    } finally {
      setIsSettling(false);
    }
  }

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedAddress(true);
    setTimeout(() => setCopiedAddress(false), 2000);
  };

  return (
    <section className="cadelyt-glass-indigo rounded-xl overflow-hidden mt-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-indigo-400/20 px-5 sm:px-6 py-4 bg-gradient-to-r from-indigo-500/[0.14] via-violet-500/[0.08] to-cyan-500/[0.06]">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-indigo-400/30 bg-gradient-to-br from-indigo-500/25 via-violet-500/15 to-cyan-500/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]">
            <CreditCard className="h-4 w-4 text-zinc-300" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold tracking-tight text-white">Subscription & Billing</h2>
              {isProduction ? (
                <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-400 font-mono text-[10px] tracking-wide py-0.5">
                  Live mode
                </Badge>
              ) : (
                <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-400 font-mono text-[10px] tracking-wide py-0.5">
                  Test mode
                </Badge>
              )}
            </div>
            <p className="text-xs text-zinc-400 mt-0.5">
              Server-verified Solana on-chain entitlement. No third-party recurring charges.
            </p>
          </div>
        </div>

        {/* Current Entitlement Badge */}
        <div>
          {isLoading ? (
            <Skeleton className="h-6 w-24 bg-zinc-900" />
          ) : error || !entitlementData?.ok ? (
            <Badge variant="destructive" className="bg-rose-500/10 text-rose-400 border border-rose-500/30 font-mono text-xs">
              Status unavailable
            </Badge>
          ) : entitlement?.isActivePro ? (
            <Badge className="bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/25 font-mono text-xs gap-1.5 py-1 px-3">
              <ShieldCheck className="h-3.5 w-3.5" />
              Pro Pilot Active
            </Badge>
          ) : (
            <Badge variant="secondary" className="bg-zinc-900 text-zinc-300 border border-zinc-800 font-mono text-xs gap-1 py-1 px-3">
              Free Plan (3 wallets)
            </Badge>
          )}
        </div>
      </div>

      <div className="p-6">
        <div className="grid gap-6 md:grid-cols-2">
          {/* Plan Overview */}
          <div className="space-y-4 text-sm">
            <h3 className="font-medium text-zinc-200 text-xs uppercase font-mono tracking-wider">
              Current Plan Details
            </h3>
            {isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-4 w-48 bg-zinc-900" />
                <Skeleton className="h-4 w-36 bg-zinc-900" />
              </div>
            ) : entitlement?.isActivePro ? (
              <div className="cadelyt-glass-subtle rounded-lg p-4 space-y-2.5 text-xs">
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Plan Tier</span>
                  <span className="font-semibold text-white font-mono">Pro Pilot</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Monitored Wallets Allowed</span>
                  <span className="font-medium text-zinc-200 font-mono">Up to {entitlement.walletLimit} wallets</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Active Expiry</span>
                  <span className="font-mono text-xs text-zinc-300">
                    {entitlement.currentPeriodEnd
                      ? new Date(entitlement.currentPeriodEnd).toLocaleDateString(undefined, {
                          year: "numeric",
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "Active"}
                  </span>
                </div>
              </div>
            ) : (
              <div className="cadelyt-glass-subtle rounded-lg p-4 space-y-2.5 text-xs">
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Current Tier</span>
                  <span className="font-medium text-zinc-200 font-mono">Free Tier</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Wallet Capacity</span>
                  <span className="font-medium text-zinc-200 font-mono">3 tracked wallets</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Live Stream</span>
                  <span className="font-medium text-zinc-200">Real-time dashboard</span>
                </div>
              </div>
            )}

            <div className="flex items-start gap-2.5 rounded-lg border border-indigo-400/20 bg-indigo-500/[0.07] p-3.5 text-xs text-zinc-300/85 leading-relaxed">
              <HelpCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-300" />
              <span>
                CADELYT uses atomic Solana payment settlement. Entitlements automatically drop back to the Free plan if
                a period ends without a renewed pilot invoice settlement.
              </span>
            </div>
          </div>

          {/* Pro Pilot Activation / Extension Box */}
          <div className="cadelyt-glass-violet rounded-xl p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <h3 className="font-medium text-white flex items-center gap-1.5 text-xs uppercase font-mono tracking-wider">
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                  {entitlement?.isActivePro ? "Extend Pro Pilot" : "Activate Pro Pilot"}
                </h3>
                <span className="text-[11px] font-mono text-zinc-400">30 Days</span>
              </div>

              <p className="mt-2 text-xs text-zinc-400 leading-relaxed">
                Upgrade to 25 monitored wallets and extended live activity throughput. Fixed rate pilot:{" "}
                <strong className="text-white font-mono">0.05 SOL</strong> for 30 days.
              </p>

              {/* Active Invoice Details */}
              {activeInvoice ? (
                <div className="mt-4 cadelyt-glass-subtle rounded-lg p-4 space-y-3">
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-zinc-400">Amount Required:</span>
                    <span className="font-mono font-semibold text-white">
                      {formatLamportsToSol(activeInvoice.amount_lamports)} SOL
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-zinc-400">Network:</span>
                    <Badge variant="outline" className="text-[10px] uppercase font-mono py-0 border-zinc-700 text-zinc-300">
                      {activeInvoice.network}
                    </Badge>
                  </div>
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-zinc-400">Invoice Expiry:</span>
                    {remainingSeconds !== null && remainingSeconds <= 0 ? (
                      <Badge variant="destructive" className="text-[10px] uppercase font-mono py-0 bg-rose-500/10 text-rose-400 border-rose-500/30">
                        Expired
                      </Badge>
                    ) : (
                      <div className="flex items-center gap-1.5 font-mono text-zinc-300">
                        <Clock className="h-3 w-3 text-amber-400" />
                        <span>
                          {remainingSeconds !== null
                            ? `Expires in ${Math.floor(remainingSeconds / 60).toString().padStart(2, "0")}:${(remainingSeconds % 60).toString().padStart(2, "0")}`
                            : "Active (60m)"}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="space-y-1">
                    <span className="text-[11px] text-zinc-400 block font-mono">Send to Treasury Address:</span>
                    <div className="flex items-center gap-1">
                      <code className="text-[11px] font-mono bg-black/60 border border-zinc-800 px-2 py-1 rounded truncate flex-1 text-zinc-200">
                        {shortAddress(activeInvoice.recipient_address, 10)}
                      </code>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-zinc-400 hover:text-white"
                        onClick={() => copyToClipboard(activeInvoice.recipient_address)}
                        title="Copy Address"
                        aria-label="Copy Address"
                      >
                        {copiedAddress ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                      </Button>
                      <a
                        href={explorerAccountUrl(activeInvoice.recipient_address)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-white"
                        title="View in Solana Explorer"
                        aria-label="View in Solana Explorer"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  </div>

                  {/* Signature submission form or Expired message */}
                  {remainingSeconds !== null && remainingSeconds <= 0 ? (
                    <div className="pt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
                        <span>Invoice expired. Please generate a new invoice.</span>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs border-rose-500/40 text-rose-200 hover:bg-rose-500/20"
                        onClick={() => {
                          setActiveInvoice(null);
                          setSignature("");
                        }}
                      >
                        New Invoice
                      </Button>
                    </div>
                  ) : (
                    <form onSubmit={handleSubmitPayment} className="pt-2 space-y-2">
                      <label htmlFor="tx-sig-input" className="text-[11px] font-medium text-zinc-300 block font-mono">
                        Paste Transaction Signature:
                      </label>
                      <div className="flex gap-2">
                        <Input
                          id="tx-sig-input"
                          placeholder="Solana transaction signature (base58)"
                          value={signature}
                          onChange={(e) => setSignature(e.target.value)}
                          disabled={isSettling}
                          className="text-xs font-mono h-8 bg-[#060919]/75 border-indigo-400/25 text-zinc-100 placeholder-slate-500 focus:border-cyan-400/60"
                          autoComplete="off"
                          spellCheck="false"
                        />
                        <Button
                          type="submit"
                          size="sm"
                          disabled={isSettling || !signature.trim()}
                          className="h-8 px-3.5 shrink-0 bg-gradient-to-r from-indigo-500 via-violet-500 to-cyan-500 text-white hover:brightness-110 border border-white/15 text-xs font-medium transition-all"
                        >
                          {isSettling ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                              Verifying...
                            </>
                          ) : (
                            "Verify & Settle"
                          )}
                        </Button>
                      </div>
                    </form>
                  )}
                </div>
              ) : null}
            </div>

            {entitlement?.billingEnabled === false && (
              <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                <span>On-chain pilot payments are temporarily paused while treasury configuration is updated.</span>
              </div>
            )}

            {!activeInvoice && (
              <div className="pt-4">
                <Button
                  onClick={handleCreateInvoice}
                  disabled={isGeneratingInvoice || entitlement?.billingEnabled === false}
                  className="w-full text-xs h-9 bg-gradient-to-r from-violet-500 via-indigo-500 to-cyan-500 text-white hover:brightness-110 border border-white/15 shadow-[0_8px_22px_-6px_rgba(124,58,237,0.6)] font-medium disabled:opacity-50 transition-all"
                >
                  {isGeneratingInvoice ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin mr-2" />
                      Generating Invoice...
                    </>
                  ) : entitlement?.billingEnabled === false ? (
                    "Payments Paused (Treasury Unconfigured)"
                  ) : entitlement?.isActivePro ? (
                    "Generate Extension Invoice (0.05 SOL)"
                  ) : (
                    "Get Pro Pilot Invoice (0.05 SOL)"
                  )}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
