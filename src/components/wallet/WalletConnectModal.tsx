import { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Loader2, Wallet, ExternalLink, ShieldCheck, Check } from "lucide-react";
import { toast } from "sonner";
import {
  getAvailableWallets,
  type DiscoveredWallet,
} from "@/lib/wallet/standard";
import { base58Encode } from "@/lib/wallet/crypto";
import {
  getWalletChallengeFn,
  verifyWalletSignatureFn,
} from "@/lib/wallet/auth.functions";

export interface WalletConnectModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** If true, completes full SIWS cryptographic sign-in and session establishment */
  isSignInFlow?: boolean;
  onSuccess?: (walletAddress: string) => void;
}

export function WalletConnectModal({
  open,
  onOpenChange,
  isSignInFlow = false,
  onSuccess,
}: WalletConnectModalProps) {
  const [wallets, setWallets] = useState<DiscoveredWallet[]>([]);
  const [busyWallet, setBusyWallet] = useState<string | null>(null);
  const [stepMessage, setStepMessage] = useState<string>("");

  useEffect(() => {
    if (open) {
      setWallets(getAvailableWallets());
    }
  }, [open]);

  async function handleConnect(wallet: DiscoveredWallet) {
    setBusyWallet(wallet.name);
    setStepMessage("Connecting to wallet...");

    try {
      // 1. Connect Account
      const account = await wallet.adapter.connect();
      if (!account?.address) {
        throw new Error("No address received from wallet.");
      }

      toast.success(`Connected: ${account.address.slice(0, 4)}…${account.address.slice(-4)}`);

      // 2. If Sign-In flow requested, initiate Sign In With Solana (SIWS)
      if (isSignInFlow) {
        setStepMessage("Requesting SIWS challenge...");
        const domain = typeof window !== "undefined" ? window.location.hostname : "cadelyt.com";
        const uri = typeof window !== "undefined" ? window.location.origin : "https://cadelyt.com";

        const challenge = await getWalletChallengeFn({
          data: {
            address: account.address,
            domain,
            uri,
          },
        });

        setStepMessage("Please approve signature request in your wallet...");
        const messageBytes = new TextEncoder().encode(challenge.message);
        const signatureBytes = await wallet.adapter.signMessage(messageBytes);
        const signatureBase58 = base58Encode(signatureBytes);

        setStepMessage("Verifying signature on server...");
        const result = await verifyWalletSignatureFn({
          data: {
            address: account.address,
            signatureBase58,
            message: challenge.message,
            nonce: challenge.nonce,
          },
        });

        if (!result.success) {
          throw new Error(result.error || "Authentication verification failed.");
        }

        toast.success("Wallet authenticated successfully! Session established.");
      }

      onSuccess?.(account.address);
      onOpenChange(false);
    } catch (err: unknown) {
      console.error("[WalletConnectModal] Error:", err);
      toast.error((err as Error)?.message || "Failed to connect wallet.");
    } finally {
      setBusyWallet(null);
      setStepMessage("");
    }
  }

  const hasPhantom = wallets.some((w) => w.name.toLowerCase().includes("phantom"));
  const hasSolflare = wallets.some((w) => w.name.toLowerCase().includes("solflare"));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md bg-zinc-950 border-white/[0.12] text-zinc-100 p-6 rounded-[24px]">
        <DialogHeader className="space-y-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[rgba(255,255,255,)] border border-white/[0.12]">
              <Wallet className="h-4 w-4 text-white" />
            </div>
            <DialogTitle className="text-lg font-semibold tracking-tight text-white">
              {isSignInFlow ? "Sign in with Solana" : "Connect Solana Wallet"}
            </DialogTitle>
          </div>
          <DialogDescription className="text-xs text-zinc-400 leading-relaxed">
            {isSignInFlow
              ? "Select your wallet to sign a secure cryptographic challenge (SIWS). No password or email required."
              : "Connect your wallet for 1-click Pro Pilot subscription and automated address monitoring."}
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 space-y-3">
          {busyWallet ? (
            <div className="rounded-2xl border border-white/[0.1] bg-[rgba(255,255,255,)] p-6 text-center space-y-3">
              <Loader2 className="h-6 w-6 animate-spin mx-auto text-primary" />
              <p className="text-xs font-medium text-white">{stepMessage}</p>
              <p className="text-[11px] text-zinc-400 font-mono">
                Verify details in your wallet extension prompt.
              </p>
            </div>
          ) : (
            <>
              {/* Detected Wallets */}
              {wallets.map((wallet) => (
                <button
                  key={wallet.name}
                  onClick={() => handleConnect(wallet)}
                  className="w-full flex items-center justify-between p-3.5 rounded-xl border border-white/[0.1] bg-[rgba(255,255,255,)] hover:bg-[rgba(255,255,255,)] hover:border-white/[0.2] transition-all cursor-pointer text-left"
                >
                  <div className="flex items-center gap-3">
                    <div className="h-8 w-8 rounded-lg bg-black/40 border border-white/[0.1] flex items-center justify-center font-bold text-xs text-white">
                      {wallet.name.slice(0, 1)}
                    </div>
                    <div>
                      <span className="font-semibold text-sm text-white block">
                        {wallet.name}
                      </span>
                      <span className="text-[11px] text-emerald-400 flex items-center gap-1">
                        <Check className="h-3 w-3" /> Detected in browser
                      </span>
                    </div>
                  </div>
                  <Badge variant="outline" className="border-white/[0.15] text-[10px] font-mono text-zinc-300">
                    Connect
                  </Badge>
                </button>
              ))}

              {/* Install options if missing */}
              {!hasPhantom && (
                <a
                  href="https://phantom.app/download"
                  target="_blank"
                  rel="noreferrer"
                  className="w-full flex items-center justify-between p-3.5 rounded-xl border border-white/[0.06] bg-[rgba(255,255,255,)] hover:bg-[rgba(255,255,255,)] transition-all text-left text-zinc-400 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <div className="h-8 w-8 rounded-lg bg-zinc-900 border border-white/[0.08] flex items-center justify-center font-bold text-xs">
                      P
                    </div>
                    <div>
                      <span className="font-medium text-sm text-zinc-300 block">Phantom</span>
                      <span className="text-[11px] text-zinc-500">Not detected — click to install</span>
                    </div>
                  </div>
                  <ExternalLink className="h-4 w-4 text-zinc-500" />
                </a>
              )}

              {!hasSolflare && (
                <a
                  href="https://solflare.com/download"
                  target="_blank"
                  rel="noreferrer"
                  className="w-full flex items-center justify-between p-3.5 rounded-xl border border-white/[0.06] bg-[rgba(255,255,255,)] hover:bg-[rgba(255,255,255,)] transition-all text-left text-zinc-400 hover:text-white"
                >
                  <div className="flex items-center gap-3">
                    <div className="h-8 w-8 rounded-lg bg-zinc-900 border border-white/[0.08] flex items-center justify-center font-bold text-xs">
                      S
                    </div>
                    <div>
                      <span className="font-medium text-sm text-zinc-300 block">Solflare</span>
                      <span className="text-[11px] text-zinc-500">Not detected — click to install</span>
                    </div>
                  </div>
                  <ExternalLink className="h-4 w-4 text-zinc-500" />
                </a>
              )}
            </>
          )}

          <div className="pt-2 flex items-center gap-2 text-[11px] text-zinc-500">
            <ShieldCheck className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
            <span>Non-custodial. CADELYT never accesses your private keys or seed phrase.</span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
