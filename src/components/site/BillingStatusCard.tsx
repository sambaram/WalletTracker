import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Check, Copy, ExternalLink, HelpCircle, Loader2, ShieldCheck, Sparkles } from "lucide-react";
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
import { explorerAccountUrl, shortAddress } from "@/lib/solana";

export function BillingStatusCard() {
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
    <div className="surface mt-8 rounded-xl border bg-background p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight">Subscription & Billing</h2>
            <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-500 text-xs">
              Test mode
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Server-verified Solana on-chain entitlement. No third-party recurring charges.
          </p>
        </div>

        {/* Current Entitlement Badge */}
        <div>
          {isLoading ? (
            <Skeleton className="h-6 w-24" />
          ) : error || !entitlementData?.ok ? (
            <Badge variant="destructive">Status unavailable</Badge>
          ) : entitlement?.isActivePro ? (
            <Badge className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1 py-1 px-3">
              <ShieldCheck className="h-3.5 w-3.5" />
              Pro Pilot Active
            </Badge>
          ) : (
            <Badge variant="secondary" className="gap-1 py-1 px-3">
              Free Plan (3 wallets)
            </Badge>
          )}
        </div>
      </div>

      <div className="mt-5 grid gap-6 md:grid-cols-2">
        {/* Plan Overview */}
        <div className="space-y-4 text-sm">
          <h3 className="font-medium text-foreground">Current Plan Details</h3>
          {isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-4 w-36" />
            </div>
          ) : entitlement?.isActivePro ? (
            <div className="rounded-lg border bg-secondary/50 p-4 space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground">Plan Tier</span>
                <span className="font-semibold text-foreground">Pro Pilot</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground">Monitored Wallets Allowed</span>
                <span className="font-medium text-foreground">Up to {entitlement.walletLimit} wallets</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground">Active Expiry</span>
                <span className="font-mono text-xs text-foreground">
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
            <div className="rounded-lg border bg-secondary/30 p-4 space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground">Current Tier</span>
                <span className="font-medium text-foreground">Free Tier</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground">Wallet Capacity</span>
                <span className="font-medium text-foreground">3 tracked wallets</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground">Telegram Alerts</span>
                <span className="font-medium text-foreground">Standard notifications</span>
              </div>
            </div>
          )}

          <div className="flex items-start gap-2 rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">
            <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <span>
              CADELYT uses atomic Solana payment settlement. Entitlements automatically drop back to the Free plan if
              a period ends without a renewed pilot invoice settlement.
            </span>
          </div>
        </div>

        {/* Pro Pilot Activation / Extension Box */}
        <div className="rounded-xl border bg-secondary/20 p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="font-medium text-foreground flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 text-amber-500" />
                {entitlement?.isActivePro ? "Extend Pro Pilot" : "Activate Pro Pilot"}
              </h3>
              <span className="text-xs font-semibold text-muted-foreground">30 Days</span>
            </div>

            <p className="mt-2 text-xs text-muted-foreground">
              Upgrade to 25 monitored wallets and priority Telegram alert fanout. Fixed rate pilot:{" "}
              <strong className="text-foreground">0.05 SOL</strong> for 30 days.
            </p>

            {/* Active Invoice Details */}
            {activeInvoice ? (
              <div className="mt-4 rounded-lg border bg-background p-4 space-y-3">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-muted-foreground">Amount Required:</span>
                  <span className="font-mono font-semibold text-foreground">
                    {(Number(activeInvoice.amount_lamports) / 1e9).toFixed(3)} SOL
                  </span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-muted-foreground">Network:</span>
                  <Badge variant="outline" className="text-[10px] uppercase font-mono py-0">
                    {activeInvoice.network}
                  </Badge>
                </div>
                <div className="space-y-1">
                  <span className="text-[11px] text-muted-foreground block">Send to Treasury Address:</span>
                  <div className="flex items-center gap-1">
                    <code className="text-[11px] font-mono bg-secondary px-2 py-1 rounded truncate flex-1">
                      {shortAddress(activeInvoice.recipient_address, 10)}
                    </code>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7"
                      onClick={() => copyToClipboard(activeInvoice.recipient_address)}
                      title="Copy Address"
                      aria-label="Copy Address"
                    >
                      {copiedAddress ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    </Button>
                    <a
                      href={explorerAccountUrl(activeInvoice.recipient_address)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
                      title="View in Solana Explorer"
                      aria-label="View in Solana Explorer"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>

                {/* Signature submission form */}
                <form onSubmit={handleSubmitPayment} className="pt-2 space-y-2">
                  <label htmlFor="tx-sig-input" className="text-[11px] font-medium text-foreground block">
                    Paste Transaction Signature:
                  </label>
                  <div className="flex gap-2">
                    <Input
                      id="tx-sig-input"
                      placeholder="Solana transaction signature (base58)"
                      value={signature}
                      onChange={(e) => setSignature(e.target.value)}
                      disabled={isSettling}
                      className="text-xs font-mono h-8"
                      autoComplete="off"
                      spellCheck="false"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={isSettling || !signature.trim()}
                      className="h-8 px-3 shrink-0"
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
              </div>
            ) : null}
          </div>

          {!activeInvoice && (
            <div className="pt-4">
              <Button
                onClick={handleCreateInvoice}
                disabled={isGeneratingInvoice}
                className="w-full text-xs"
                variant="default"
              >
                {isGeneratingInvoice ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin mr-2" />
                    Generating Invoice...
                  </>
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
  );
}
