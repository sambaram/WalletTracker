import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ChevronDown, Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSession } from "@/hooks/use-session";
import { cn } from "@/lib/utils";
import { WalletConnectModal } from "@/components/wallet/WalletConnectModal";

export function Wordmark({ className }: { className?: string }) {
  return (
    <Link to="/" className={cn("text-[17px] font-medium tracking-[0.22em] font-sans transition-opacity hover:opacity-80", className)}>
      CADELYT
    </Link>
  );
}

const product = [
  { to: "/wallet-intelligence", title: "Wallet Intelligence", desc: "Track wallets and inspect every move." },
  { to: "/smart-money", title: "Smart Money (Q1 2027 Roadmap)", desc: "Research methodology & Q1 2027 roadmap." },
] as const;

export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const { session } = useSession();
  const navigate = useNavigate();

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  return (
    <header
      className={cn(
        "sticky top-0 z-50 transition-all duration-700",
        scrolled
          ? "border-b border-white/[0.06] bg-black/70 backdrop-blur-2xl"
          : "border-b border-transparent bg-transparent",
      )}
    >
      <div className="mx-auto flex h-20 max-w-7xl items-center justify-between px-8 md:px-12">
        <div className="flex items-center gap-10">
          <div className="flex items-center gap-3">
            <Wordmark />
            <span className="hidden sm:inline-flex items-center gap-1.5 font-mono text-[10px] tracking-widest text-zinc-400 uppercase px-2.5 py-0.5 rounded-full border border-white/[0.10] bg-white/[0.03]">
              <span className="h-1 w-1 rounded-full bg-white animate-pulse" />
              SOLANA RADAR
            </span>
          </div>
          <nav className="hidden items-center gap-8 text-[13px] tracking-wide text-zinc-400 md:flex">
            <Link to="/wallet-intelligence" className="transition-colors hover:text-white">Wallet Intelligence</Link>
            <Link to="/smart-money" className="transition-colors hover:text-white">Smart Money (Q1 2027)</Link>
            <Link to="/pricing" className="transition-colors hover:text-white">Pricing</Link>
            <Link to="/docs" className="transition-colors hover:text-white">Documentation</Link>
          </nav>
        </div>
        <div className="hidden items-center gap-3 md:flex">
          {session ? (
            <Button asChild size="sm" className="h-10 px-6 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold press">
              <Link to="/dashboard">Dashboard</Link>
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              className="h-10 px-6 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold press cursor-pointer"
              onClick={() => setWalletModalOpen(true)}
            >
              Connect Wallet
            </Button>
          )}
        </div>
        <button className="md:hidden text-white" aria-label="Toggle menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>
      <div className={cn("overflow-hidden border-t transition-[max-height] duration-300 md:hidden", open ? "max-h-96" : "max-h-0 border-transparent")}>
        <nav className="flex flex-col gap-1 px-6 py-4 text-sm" onClick={() => setOpen(false)}>
          <Link to="/wallet-intelligence" className="py-2">Wallet Intelligence</Link>
          <Link to="/smart-money" className="py-2">Smart Money (Q1 2027 Roadmap)</Link>
          <Link to="/pricing" className="py-2">Pricing</Link>
          <Link to="/docs" className="py-2">Documentation</Link>
          <div className="mt-3">
            {session ? (
              <Button asChild className="w-full press"><Link to="/dashboard">Open dashboard</Link></Button>
            ) : (
              <Button
                type="button"
                className="w-full press"
                onClick={() => {
                  setOpen(false);
                  setWalletModalOpen(true);
                }}
              >
                Connect Wallet
              </Button>
            )}
          </div>
        </nav>
      </div>

      <WalletConnectModal
        open={walletModalOpen}
        onOpenChange={setWalletModalOpen}
        isSignInFlow={true}
        onSuccess={() => {
          navigate({ to: "/dashboard" });
          if (typeof window !== "undefined" && !window.location.pathname.startsWith("/dashboard")) {
            window.location.assign("/dashboard");
          }
        }}
      />
    </header>
  );
}
