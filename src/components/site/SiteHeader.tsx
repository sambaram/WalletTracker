import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ChevronDown, Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSession } from "@/hooks/use-session";
import { cn } from "@/lib/utils";
import { WalletConnectModal } from "@/components/wallet/WalletConnectModal";

export function Wordmark({ className }: { className?: string }) {
  return (
    <Link to="/" className={cn("text-[15px] font-semibold tracking-[0.18em]", className)}>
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
        "sticky top-0 z-50 transition-all duration-500",
        scrolled
          ? "border-b border-white/[0.08] bg-black/85 backdrop-blur-xl"
          : "border-b border-transparent bg-transparent",
      )}
    >
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6">
        <div className="flex items-center gap-10">
          <Wordmark />
          <nav className="hidden items-center gap-7 text-sm text-muted-foreground md:flex">
            <div className="relative" onMouseEnter={() => setMenu(true)} onMouseLeave={() => setMenu(false)}>
              <button
                className="flex items-center gap-1 transition-colors hover:text-foreground"
                aria-expanded={menu}
                onClick={() => setMenu((m) => !m)}
              >
                Product <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", menu && "rotate-180")} />
              </button>
              <div
                className={cn(
                  "absolute left-0 top-full pt-3 transition-all duration-200",
                  menu ? "pointer-events-auto translate-y-0 opacity-100" : "pointer-events-none -translate-y-1 opacity-0",
                )}
              >
                <div className="surface w-80 p-2">
                  {product.map((p) => (
                    <Link key={p.to} to={p.to} className="block rounded-md p-3 transition-colors hover:bg-secondary">
                      <div className="text-sm font-medium text-foreground">{p.title}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">{p.desc}</div>
                    </Link>
                  ))}
                </div>
              </div>
            </div>
            <Link to="/wallet-intelligence" className="transition-colors hover:text-foreground">Wallet Intelligence</Link>
            <Link to="/smart-money" className="transition-colors hover:text-foreground">Smart Money (Q1 2027 Roadmap)</Link>
            <Link to="/pricing" className="transition-colors hover:text-foreground">Pricing</Link>
            <Link to="/docs" className="transition-colors hover:text-foreground">Documentation</Link>
          </nav>
        </div>
        <div className="hidden items-center gap-2 md:flex">
          {session ? (
            <Button asChild size="sm" className="press"><Link to="/dashboard">Open dashboard</Link></Button>
          ) : (
            <Button
              type="button"
              size="sm"
              className="press"
              onClick={() => setWalletModalOpen(true)}
            >
              Connect Wallet
            </Button>
          )}
        </div>
        <button className="md:hidden" aria-label="Toggle menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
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
