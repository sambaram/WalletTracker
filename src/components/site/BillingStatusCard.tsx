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
import { Wallet } from "lucide-react";
import { getAvailableWallets } from "@/lib/wallet/standard";
import { signAndSubmitSolPayment } from "@/lib/wallet/payment";

export interface BillingStatusCardProps {
  isProduction?: boolean;
}

export function BillingStatusCard({ isProduction }: BillingStatusCardProps) {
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
  const [renewalMode, setRenewalMode] = useState<"manual" | "auto_renew">("manual");
  const [walletCheckoutBusy, setWalletCheckoutBusy] = useState(false);

  async function handle1ClickWalletPay() {
    if (!activeInvoice) return;
    const wallets = getAvailableWallets();
    const wallet = wallets[0]?.adapter;
    if (!wallet) {
      toast.error("No Solana wallet (Phantom or Solflare) detected in your browser.");
      return;
    }

    setWalletCheckoutBusy(true);
    try {
      if (!wallet.account) {
        await wallet.connect();
      }
      const recentBlockhash = "11111111111111111111111111111111";
      const txid = await signAndSubmitSolPayment({
        wallet,
        invoiceId: activeInvoice.id,
        recipientAddress: activeInvoice.recipient_address,
        amountLamports: activeInvoice.amount_lamports,
        recentBlockhash,
      });
      setSignature(txid);
      toast.success("Transaction submitted! Verifying settlement...");
      setIsSettling(true);
      const res = await submitPayment({
        data: {
          invoiceId: activeInvoice.id,
          signature: txid,
        },
      });
      if (res.ok) {
        toast.success(res.message);
        setActiveInvoice(null);
        setSignature("");
        await qc.invalidateQueries({ queryKey: ["user-entitlement"] });
        await qc.invalidateQueries({ queryKey: ["limit"] });
      } else {
        toast.error(res.error || "Verification pending or failed.");
      }
    } catch (err: unknown) {
      toast.error((err as Error)?.message || "Wallet transaction rejected.");
    } finally {
      setWalletCheckoutBusy(false);
      setIsSettling(false);
    }
  }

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
  const showModeSkeleton = isProduction === undefined && isLoading;
  const resolvedIsProduction = isProduction ?? entitlement?.isProduction ?? false;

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
    <section className="cadelyt-linear-panel cadelyt-enter rounded-[20px] overflow-hidden mt-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] px-5 sm:px-6 py-4 bg-[rgba(255,255,255,0.02)]">
        <div className="flex items-center gap-3.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.15] bg-[rgba(255,255,255,0.06)] shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]">
            <CreditCard className="h-4 w-4 text-zinc-100" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold tracking-tight text-white">Subscription &amp; Billing</h2>
              {showModeSkeleton ? (
                <Skeleton className="h-5 w-16 rounded-full bg-[rgba(255,255,255,0.06)]" />
              ) : resolvedIsProduction ? (
                <Badge variant="outline" className="rounded-full border-emerald-400/30 bg-emerald-500/12 text-emerald-300 font-mono text-[10px] tracking-wide px-2.5 py-0.5">
                  Live mode
                </Badge>
              ) : (
                <Badge variant="outline" className="rounded-full border-amber-400/35 bg-amber-500/12 text-amber-300 font-mono text-[10px] tracking-wide px-2.5 py-0.5">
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
            <Skeleton className="h-6 w-24 bg-[rgba(255,255,255,0.06)]" />
          ) : error || !entitlementData?.ok ? (
            <Badge variant="destructive" className="rounded-full bg-rose-500/12 text-rose-300 border border-rose-400/30 font-mono text-xs px-3 py-1">
              Status unavailable
            </Badge>
          ) : entitlement?.isActivePro ? (
            <Badge className="rounded-full bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 font-mono text-xs gap-1.5 py-1 px-3">
              <ShieldCheck className="h-3.5 w-3.5" />
              Pro Pilot Active
            </Badge>
          ) : (
            <Badge variant="secondary" className="rounded-full bg-[rgba(255,255,255,0.06)] text-zinc-200 border border-white/[0.12] font-mono text-xs gap-1 py-1 px-3">
              Free Plan (3 wallets)
            </Badge>
          )}
        </div>
      </div>

      <div className="p-5 sm:p-6">
        <div className="grid gap-6 md:grid-cols-2">
          {/* Plan Overview */}
          <div className="space-y-4 text-sm">
            <h3 className="font-medium text-zinc-300 text-[11px] uppercase font-mono tracking-[0.14em]">
              Current Plan Details
            </h3>
            {isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-4 w-48 bg-[rgba(255,255,255,0.06)]" />
                <Skeleton className="h-4 w-36 bg-[rgba(255,255,255,0.06)]" />
              </div>
            ) : entitlement?.isActivePro ? (
              <div className="cadelyt-prism rounded-2xl p-4 sm:p-5 space-y-3 text-xs">
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Plan Tier</span>
                  <span className="font-semibold text-white font-mono">Pro Pilot</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Monitored Wallets Allowed</span>
                  <span className="font-medium text-zinc-100 font-mono">Up to {entitlement.walletLimit} wallets</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Sync Cadence</span>
                  <span className="font-medium text-zinc-100">5-minute cadence</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Alerting</span>
                  <span className="font-medium text-zinc-100">Real-time notifications</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Active Expiry</span>
                  <span className="font-mono text-xs text-zinc-200">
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
              <div className="cadelyt-prism rounded-2xl p-4 sm:p-5 space-y-3 text-xs">
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Current Tier</span>
                  <span className="font-semibold text-white font-mono">Free Tier</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Wallet Capacity</span>
                  <span className="font-medium text-zinc-100 font-mono">3 tracked wallets</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Activity Monitoring</span>
                  <span className="font-medium text-zinc-100">Core activity</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400">Sync Cadence</span>
                  <span className="font-medium text-zinc-100">Daily sync sweep</span>
                </div>
              </div>
            )}

            <div className="flex items-start gap-2.5 rounded-xl border border-white/[0.09] bg-[rgba(255,255,255,0.03)] p-3.5 text-xs text-zinc-300/85 leading-relaxed">
              <HelpCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-200" />
              <span>
                CADELYT uses atomic Solana payment settlement. Entitlements automatically drop back to the Free plan if
                a period ends without a renewed pilot invoice settlement.
              </span>
            </div>
          </div>

          {/* Pro Pilot Activation / Extension Box — Phantom Spotlight Card */}
          <div className="rounded-[20px] border border-white/[0.12] bg-[linear-gradient(180deg,rgba(255,255,255,0.05),rgba(255,255,255,0.015))] p-5 sm:p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-white flex items-center gap-1.5 text-xs uppercase font-mono tracking-[0.14em]">
                  <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                  {entitlement?.isActivePro ? "Extend Pro Pilot" : "Activate Pro Pilot"}
                </h3>
                <span className="rounded-full bg-[rgba(255,255,255,0.12)] border border-white/[0.22] px-2.5 py-0.5 text-[11px] font-mono text-white">
                  30 Days
                </span>
              </div>

              <p className="mt-2.5 text-xs text-zinc-200/85 leading-relaxed">
                Upgrade to 25 monitored wallets, a 5-minute sync cadence, and real-time alert notifications. Fixed-rate pilot:{" "}
                <strong className="text-white font-mono">0.05 SOL</strong> for 30 days.
              </p>

              {/* Renewal Permissions & Model */}
              <div className="mt-3 pt-3 border-t border-white/[0.08] space-y-2">
                <span className="text-[11px] font-mono text-zinc-400 block uppercase tracking-wider">
                  Renewal Model:
                </span>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setRenewalMode("manual")}
                    className="p-2.5 rounded-xl border text-left transition-all cursor-pointer border-emerald-400/40 bg-emerald-500/10 text-white font-medium"
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                      <Check className="h-3.5 w-3.5" />
                      Manual Renewal
                    </div>
                    <p className="text-[10px] text-zinc-400 mt-1">
                      Per-period wallet approval. No auto-debits. (Active)
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      toast.info("Auto-Renew requires an On-Chain Escrow Program (in roadmap). Manual renewal is currently active.");
                    }}
                    className="p-2.5 rounded-xl border border-white/[0.06] bg-[rgba(255,255,255,)] text-zinc-500 text-left transition-all opacity-70 cursor-not-allowed"
                    title="Roadmap feature — requires on-chain program"
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-zinc-400">
                      <span>Auto-Renew</span>
                      <Badge variant="outline" className="text-[9px] py-0 px-1 border-white/10 text-zinc-500">
                        Roadmap
                      </Badge>
                    </div>
                    <p className="text-[10px] text-zinc-500 mt-1">
                      Requires On-Chain Escrow. In audit.
                    </p>
                  </button>
                </div>
              </div>

              {/* Active Invoice Details */}
              {activeInvoice ? (
                <div className="mt-4 cadelyt-linear-panel rounded-xl p-4 space-y-3">
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-zinc-400">Amount Required:</span>
                    <span className="font-mono font-semibold text-white">
                      {formatLamportsToSol(activeInvoice.amount_lamports)} SOL
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-zinc-400">Network:</span>
                    <Badge variant="outline" className="rounded-full text-[10px] uppercase font-mono py-0 border-white/[0.15] text-zinc-200">
                      {activeInvoice.network}
                    </Badge>
                  </div>
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-zinc-400">Invoice Expiry:</span>
                    {remainingSeconds !== null && remainingSeconds <= 0 ? (
                      <Badge variant="destructive" className="rounded-full text-[10px] uppercase font-mono py-0 bg-rose-500/15 text-rose-300 border-rose-400/30">
                        Expired
                      </Badge>
                    ) : (
                      <div className="flex items-center gap-1.5 font-mono text-zinc-200">
                        <Clock className="h-3 w-3 text-amber-300" />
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
                      <code className="text-[11px] font-mono bg-black/50 border border-white/[0.1] px-2.5 py-1 rounded-lg truncate flex-1 text-zinc-100">
                        {shortAddress(activeInvoice.recipient_address, 10)}
                      </code>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-zinc-400 hover:text-white cursor-pointer"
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
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-[rgba(255,255,255,0.08)] hover:text-white"
                        title="View in Solana Explorer"
                        aria-label="View in Solana Explorer"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  </div>

                  {/* Signature submission form or Expired message */}
                  {remainingSeconds !== null && remainingSeconds <= 0 ? (
                    <div className="pt-2 rounded-xl border border-rose-400/30 bg-rose-500/12 p-3 text-xs text-rose-200 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 text-rose-300 shrink-0" />
                        <span>Invoice expired. Please generate a new invoice.</span>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 rounded-full text-xs border-rose-400/40 text-rose-100 hover:bg-rose-500/20 cursor-pointer"
                        onClick={() => {
                          setActiveInvoice(null);
                          setSignature("");
                        }}
                      >
                        New Invoice
                      </Button>
                    </div>
                  ) : (
                    <>
                  {/* 1-Click Pay with Wallet */}
                  <Button
                    type="button"
                    onClick={handle1ClickWalletPay}
                    disabled={isSettling || walletCheckoutBusy}
                    className="w-full h-9 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                  >
                    {walletCheckoutBusy ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                        Awaiting Wallet Signature...
                      </>
                    ) : (
                      <>
                        <Wallet className="h-3.5 w-3.5" />
                        <span>1-Click Pay 0.05 SOL with Connected Wallet</span>
                      </>
                    )}
                  </Button>

                  <div className="relative my-2">
                    <div className="absolute inset-0 flex items-center">
                      <div className="w-full border-t border-white/[0.08]" />
                    </div>
                    <div className="relative flex justify-center text-[10px] uppercase font-mono">
                      <span className="bg-zinc-950 px-2 text-zinc-400">or submit signature manually</span>
                    </div>
                  </div>

                  <form onSubmit={handleSubmitPayment} className="pt-2 space-y-2">
                      <label htmlFor="tx-sig-input" className="text-[11px] font-medium text-zinc-200 block font-mono">
                        Paste Transaction Signature:
                      </label>
                      <div className="flex gap-2">
                        <Input
                          id="tx-sig-input"
                          placeholder="Solana transaction signature (base58)"
                          value={signature}
                          onChange={(e) => setSignature(e.target.value)}
                          disabled={isSettling}
                          className="text-xs font-mono h-8 rounded-xl bg-black/45 border-white/[0.14] text-zinc-100 placeholder-zinc-500 focus:border-white/45"
                          autoComplete="off"
                          spellCheck="false"
                        />
                        <Button
                          type="submit"
                          size="sm"
                          disabled={isSettling || !signature.trim()}
                          className="h-8 px-4 shrink-0 rounded-full bg-primary text-primary-foreground hover:opacity-95 text-xs font-semibold transition-all cursor-pointer"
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
                </>
                  )}
                </div>
              ) : null}
            </div>

            {entitlement?.billingEnabled === false && (
              <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-500/12 p-3 text-xs text-amber-200 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
                <span>On-chain pilot payments are temporarily paused while treasury configuration is updated.</span>
              </div>
            )}

            {!activeInvoice && (
              <div className="pt-4">
                <Button
                  onClick={handleCreateInvoice}
                  disabled={isGeneratingInvoice || entitlement?.billingEnabled === false}
                  className="w-full text-xs h-10 rounded-full bg-primary text-primary-foreground hover:opacity-90 font-semibold disabled:opacity-55 transition-all active:scale-[0.98] cursor-pointer"
                >
                  {isGeneratingInvoice ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin mr-2" />
                      Generating Invoice...
                    </>
                  ) : entitlement?.billingEnabled === false ? (
                    "Payments Paused"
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
