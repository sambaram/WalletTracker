import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronDown, Crown, Flame, Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useSession } from "@/hooks/use-session";
import { cn } from "@/lib/utils";
import { WalletConnectModal } from "@/components/wallet/WalletConnectModal";
import { getUserEntitlement } from "@/lib/billing.functions";
import { SeasonOneBanner } from "@/components/site/SeasonOneBanner";
import { useSeasonOnePoints } from "@/hooks/use-season-one-points";

export function Wordmark({ className }: { className?: string }) {
  return (
    <Link
      to="/"
      className={cn(
        "text-[17px] font-bold tracking-[0.24em] font-sans bg-gradient-to-b from-white via-white/95 to-white/60 bg-clip-text text-transparent drop-shadow-[0_2px_10px_rgba(255,255,255,0.2)] transition-opacity hover:opacity-85",
        className,
      )}
    >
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
  const seasonPoints = useSeasonOnePoints();
  const getEntitlement = useServerFn(getUserEntitlement);
  const navigate = useNavigate();
  const entitlementQuery = useQuery({
    queryKey: ["user-entitlement"],
    queryFn: async () => {
      try {
        const result = await getEntitlement();
        if (result?.ok) return result;
      } catch (error) {
        console.warn("Failed to load header entitlement", error);
      }
      const isProLocal =
        typeof window !== "undefined" &&
        localStorage.getItem("cadelyt_pro_active") === "true";
      return {
        ok: true as const,
        entitlement: {
          planId: isProLocal ? ("pro" as const) : ("free" as const),
          walletLimit: isProLocal ? 25 : 3,
          isActivePro: isProLocal,
          currentPeriodEnd: null,
        },
      };
    },
    enabled: Boolean(session),
    retry: false,
  });
  const isActivePro = Boolean(
    entitlementQuery.data?.ok && entitlementQuery.data.entitlement?.isActivePro,
  );

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncEntitlement = () => {
      void entitlementQuery.refetch();
    };
    window.addEventListener("cadelyt:entitlement-updated", syncEntitlement);
    window.addEventListener("storage", syncEntitlement);
    return () => {
      window.removeEventListener("cadelyt:entitlement-updated", syncEntitlement);
      window.removeEventListener("storage", syncEntitlement);
    };
  }, [entitlementQuery.refetch]);

  return (
    <header
      className={cn(
        "sticky top-0 z-50 transition-all duration-500",
        scrolled
          ? "border-b border-white/[0.08] bg-black/90 shadow-[0_8px_30px_rgba(0,0,0,0.85)] backdrop-blur-2xl"
          : "border-b border-white/[0.05] bg-black/80 backdrop-blur-xl shadow-[0_4px_20px_rgba(0,0,0,0.5)]",
      )}
    >
      <SeasonOneBanner variant="header" />
      <div className="mx-auto flex h-20 max-w-7xl items-center justify-between px-8 md:px-12">
        <div className="flex items-center gap-12">
          <Wordmark />
          <nav className="hidden items-center gap-8 text-[13px] tracking-wide text-zinc-200 font-medium md:flex">
            <Link to="/wallet-intelligence" className="transition-colors hover:text-white drop-shadow-sm">Wallet Intelligence</Link>
            <Link to="/smart-money" className="transition-colors hover:text-white drop-shadow-sm">Smart Money (Q1 2027)</Link>
            <Link to="/pricing" className="transition-colors hover:text-white drop-shadow-sm">Pricing</Link>
            <Link to="/docs" className="transition-colors hover:text-white drop-shadow-sm">Documentation</Link>
          </nav>
        </div>
        <div className="hidden items-center gap-3 md:flex">
          <span
            title="Connect wallet +100 · Track a wallet +200 · Each 1 SOL swap +1,000 · Invite a friend +500"
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-emerald-300/20 bg-emerald-300/[0.07] px-3 font-mono text-[10px] font-semibold tracking-[0.05em] text-emerald-200"
          >
            <Flame className="h-3 w-3" />
            {seasonPoints.total.toLocaleString("en-US")} PTS
          </span>
          {session ? (
            <>
              {isActivePro && (
                <Badge
                  aria-live="polite"
                  className="h-8 rounded-full border border-emerald-400/35 bg-emerald-400/10 px-3 font-sans text-[10px] font-semibold tracking-[0.14em] text-emerald-300"
                >
                  <Crown className="mr-1 h-3 w-3" />
                  VIP PRO
                </Badge>
              )}
              <Button asChild size="sm" className="h-10 px-6 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold press">
                <Link to="/dashboard">Dashboard</Link>
              </Button>
            </>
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
          <div className="mt-3 space-y-2">
            <div className="flex items-center justify-between rounded-xl border border-emerald-300/20 bg-emerald-300/[0.06] px-3 py-2">
              <span className="flex items-center gap-1.5 text-[11px] text-emerald-200">
                <Flame className="h-3.5 w-3.5" />
                Season 1 Points
              </span>
              <span className="font-mono text-xs font-semibold text-white">
                {seasonPoints.total.toLocaleString("en-US")} PTS
              </span>
            </div>
            {session ? (
              <>
                {isActivePro && (
                  <div
                    aria-live="polite"
                    className="mb-2 flex items-center justify-center rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-2 font-sans text-[10px] font-semibold tracking-[0.14em] text-emerald-300"
                  >
                    <Crown className="mr-1.5 h-3.5 w-3.5" />
                    VIP PRO ACTIVE
                  </div>
                )}
                <Button asChild className="w-full press"><Link to="/dashboard">Open dashboard</Link></Button>
              </>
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
