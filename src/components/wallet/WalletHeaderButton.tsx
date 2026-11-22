import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Wallet, LogOut, Check, ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { shortAddress, explorerAccountUrl } from "@/lib/solana";
import { WalletConnectModal } from "./WalletConnectModal";
import { getAvailableWallets, onWalletAccountChange } from "@/lib/wallet/standard";

export function WalletHeaderButton() {
  const [modalOpen, setModalOpen] = useState(false);
  const [activeAddress, setActiveAddress] = useState<string | null>(null);

  useEffect(() => {
    // Check if any wallet is already connected or stored in local session
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem("cadelyt_wallet_address");
      if (stored) {
        setActiveAddress(stored);
      }
    }

    const wallets = getAvailableWallets();
    for (const w of wallets) {
      if (w.adapter.isConnected() && w.adapter.account) {
        setActiveAddress(w.adapter.account.address);
        break;
      }
    }

    // Listen to account changes on Phantom / Solflare
    const cleanup = onWalletAccountChange("Phantom", (newAddr) => {
      setActiveAddress(newAddr);
      if (newAddr && typeof window !== "undefined") {
        localStorage.setItem("cadelyt_wallet_address", newAddr);
      } else if (!newAddr && typeof window !== "undefined") {
        localStorage.removeItem("cadelyt_wallet_address");
      }
      window.dispatchEvent(new Event("storage"));
    });

    return cleanup;
  }, []);

  function handleDisconnect() {
    const wallets = getAvailableWallets();
    for (const w of wallets) {
      w.adapter.disconnect().catch(() => {});
    }
    if (typeof window !== "undefined") {
      localStorage.removeItem("cadelyt_wallet_address");
      window.dispatchEvent(new Event("storage"));
    }
    setActiveAddress(null);
  }

  if (activeAddress) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className="h-8 rounded-full border-emerald-400/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 font-mono text-xs gap-1.5 px-3"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span>{shortAddress(activeAddress, 4)}</span>
            <ChevronDown className="h-3 w-3 opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="bg-zinc-950 border-white/[0.12] text-xs text-zinc-200">
          <DropdownMenuItem asChild>
            <a
              href={explorerAccountUrl(activeAddress)}
              target="_blank"
              rel="noreferrer"
              className="cursor-pointer font-mono"
            >
              View on Solscan
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={handleDisconnect}
            className="cursor-pointer text-rose-400 focus:text-rose-300 focus:bg-rose-500/10 gap-1.5"
          >
            <LogOut className="h-3 w-3" />
            <span>Disconnect</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setModalOpen(true)}
        className="h-8 rounded-full border-white/[0.15] bg-[rgba(255,255,255,)] hover:bg-[rgba(255,255,255,)] text-zinc-100 font-mono text-xs gap-1.5 px-3 cursor-pointer"
      >
        <Wallet className="h-3.5 w-3.5 text-zinc-400" />
        <span>Connect Wallet</span>
      </Button>

      <WalletConnectModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        onSuccess={(addr) => setActiveAddress(addr)}
      />
    </>
  );
}
