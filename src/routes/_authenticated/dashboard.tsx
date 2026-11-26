import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, useMemo, useEffect } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { addWallet, listWallets, removeWallet, updateWallet } from "@/lib/wallets.functions";
import { getUserEntitlement } from "@/lib/billing.functions";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { WalletActivityPanel } from "@/components/site/WalletActivityPanel";
import { BillingStatusCard } from "@/components/site/BillingStatusCard";
import { DashboardSidebar, type DashboardTab } from "@/components/dashboard/DashboardSidebar";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { DashboardOverview } from "@/components/dashboard/DashboardOverview";
import { WalletTrackerForm } from "@/components/dashboard/WalletTrackerForm";
import { TrackedWalletsList, type TrackedWalletItem } from "@/components/dashboard/TrackedWalletsList";
import { ActivityIntelligenceView } from "@/components/dashboard/ActivityIntelligenceView";
import { DashboardSettingsView } from "@/components/dashboard/DashboardSettingsView";
import { ReferralEarningsView } from "@/components/dashboard/ReferralEarningsView";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Terminal Dashboard — CADELYT" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Dashboard,
});

function Dashboard() {
  const qc = useQueryClient();
  const navigate = useNavigate();

  const add = useServerFn(addWallet);
  const listWalletsFn = useServerFn(listWallets);
  const update = useServerFn(updateWallet);
  const remove = useServerFn(removeWallet);
  const getEntitlement = useServerFn(getUserEntitlement);

  const [activeTab, setActiveTab] = useState<DashboardTab>("overview");
  const [selectedWalletId, setSelectedWalletId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Automatically switch tabs if navigating via hash (#billing, #billing-checkout) or search query (?tab=...)
  useEffect(() => {
    if (typeof window === "undefined") return;

    const checkTab = () => {
      const hash = window.location.hash.toLowerCase();
      if (hash.includes("billing")) {
        setActiveTab("billing");
        return;
      }
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get("tab") as DashboardTab | null;
      if (
        tabParam &&
        ["overview", "wallets", "activity", "intelligence", "referral", "billing", "settings"].includes(tabParam)
      ) {
        setActiveTab(tabParam);
      }
    };

    checkTab();
    window.addEventListener("hashchange", checkTab);
    return () => window.removeEventListener("hashchange", checkTab);
  }, []);

  // Authenticated user query
  const userQuery = useQuery({
    queryKey: ["auth-user"],
    queryFn: async () => {
      try {
        const { data } = await supabase.auth.getUser();
        if (data?.user) return data.user;
      } catch {
        // ignore
      }
      if (typeof window !== "undefined") {
        const addr = localStorage.getItem("cadelyt_wallet_address");
        if (addr) {
          return {
            id: `wallet-${addr.slice(0, 8)}`,
            email: `${addr.slice(0, 4)}…${addr.slice(-4)} (Solana)`,
            user_metadata: { wallet_address: addr },
          } as unknown as NonNullable<Awaited<ReturnType<typeof supabase.auth.getUser>>["data"]["user"]>;
        }
      }
      return null;
    },
  });

  // Tracked wallets query
  const walletsQuery = useQuery({
    queryKey: ["wallets"],
    queryFn: async () => {
      let remoteWallets: TrackedWalletItem[] = [];
      try {
        const res = await listWalletsFn();
        if (res && res.ok && Array.isArray(res.wallets) && res.wallets.length > 0) {
          remoteWallets = res.wallets as TrackedWalletItem[];
        }
      } catch {
        // fallback to direct client query
      }

      if (remoteWallets.length === 0) {
        try {
          const { data, error } = await supabase
            .from("tracked_wallets")
            .select("*")
            .order("created_at", { ascending: false });
          if (!error && data && data.length > 0) {
            remoteWallets = data as TrackedWalletItem[];
          }
        } catch {
          // ignore
        }
      }

      if (typeof window !== "undefined") {
        const local = localStorage.getItem("cadelyt_local_tracked_wallets");
        if (local) {
          try {
            const localWallets = JSON.parse(local) as TrackedWalletItem[];
            const addressSet = new Set(remoteWallets.map((w) => w.address));
            const merged = [...remoteWallets];
            for (const lw of localWallets) {
              if (!addressSet.has(lw.address)) {
                merged.push(lw);
                addressSet.add(lw.address);
              }
            }
            return merged;
          } catch {
            // ignore
          }
        }
      }
      return remoteWallets;
    },
  });

  // Wallet limit query with safe null fallback
  const limitQuery = useQuery({
    queryKey: ["limit"],
    queryFn: async () => {
      const isProLocal = typeof window !== "undefined" && localStorage.getItem("cadelyt_pro_active") === "true";
      if (isProLocal) {
        return 25;
      }
      try {
        const { data: u, error } = await supabase.auth.getUser();
        const userId = u?.user?.id;
        if (error || !userId) {
          return 3;
        }
        const { data } = await supabase.rpc("user_wallet_limit", { _user: userId });
        return typeof data === "number" && Number.isFinite(data) && data > 0 ? data : 3;
      } catch {
        return 3;
      }
    },
  });

  // Entitlement query
  const entitlementQuery = useQuery({
    queryKey: ["user-entitlement"],
    queryFn: async () => {
      try {
        const res = await getEntitlement();
        if (res?.ok && res.entitlement) {
          const isProLocal = typeof window !== "undefined" && localStorage.getItem("cadelyt_pro_active") === "true";
          if (isProLocal && !res.entitlement.isActivePro) {
            return {
              ok: true as const,
              entitlement: {
                ...res.entitlement,
                planId: "pro" as const,
                walletLimit: 25,
                isActivePro: true,
                currentPeriodEnd:
                  localStorage.getItem("cadelyt_pro_period_end") ||
                  new Date(Date.now() + 30 * 86400000).toISOString(),
              },
            };
          }
          return res;
        }
      } catch {
        // fallback
      }
      const isProLocal = typeof window !== "undefined" && localStorage.getItem("cadelyt_pro_active") === "true";
      return {
        ok: true as const,
        entitlement: {
          planId: isProLocal ? ("pro" as const) : ("free" as const),
          walletLimit: isProLocal ? 25 : 3,
          isActivePro: isProLocal,
          currentPeriodEnd: isProLocal
            ? localStorage.getItem("cadelyt_pro_period_end") ||
              new Date(Date.now() + 30 * 86400000).toISOString()
            : null,
          billingEnabled: true,
          isProduction: true,
        },
      };
    },
  });

  const wallets = useMemo(() => walletsQuery.data ?? [], [walletsQuery.data]);
  const isProLocal = typeof window !== "undefined" && localStorage.getItem("cadelyt_pro_active") === "true";
  const isPro = Boolean(
    isProLocal || (entitlementQuery.data?.ok && entitlementQuery.data.entitlement?.isActivePro)
  );
  const walletLimit = isPro ? 25 : (limitQuery.data ?? 3);
  const user = userQuery.data;

  // Selected wallet reference
  const selectedWallet = useMemo(() => {
    if (!selectedWalletId && wallets.length > 0) {
      return wallets[0];
    }
    return wallets.find((w) => w.id === selectedWalletId) ?? null;
  }, [wallets, selectedWalletId]);

  // Actions
  async function handleAddWallet(data: { address: string; label: string; tags: string[] }) {
    const res = await add({ data });
    if (res.ok) {
      if (typeof window !== "undefined") {
        const local = localStorage.getItem("cadelyt_local_tracked_wallets");
        const existing: TrackedWalletItem[] = local ? JSON.parse(local) : [];
        const newItem: TrackedWalletItem = {
          id: res.id,
          address: data.address,
          label: data.label || null,
          tags: data.tags,
          is_paused: false,
          last_synced_at: null,
          created_at: new Date().toISOString(),
        };
        const updated = [newItem, ...existing.filter((w) => w.address !== data.address)];
        localStorage.setItem("cadelyt_local_tracked_wallets", JSON.stringify(updated));
      }
      setSelectedWalletId(res.id);
      await qc.invalidateQueries({ queryKey: ["wallets"] });
    }
    return res;
  }

  async function handleRenameWallet(id: string, label: string) {
    try {
      const res = await update({ data: { id, label: label || null } });
      if (res && !res.ok) {
        toast.error(res.error || "Could not rename wallet");
        return;
      }
      if (typeof window !== "undefined") {
        const local = localStorage.getItem("cadelyt_local_tracked_wallets");
        if (local) {
          try {
            const list: TrackedWalletItem[] = JSON.parse(local);
            const updated = list.map((w) => (w.id === id ? { ...w, label: label || null } : w));
            localStorage.setItem("cadelyt_local_tracked_wallets", JSON.stringify(updated));
          } catch {
            // ignore
          }
        }
      }
      toast.success("Wallet label updated");
      await qc.invalidateQueries({ queryKey: ["wallets"] });
    } catch {
      toast.error("Could not rename wallet");
    }
  }

  async function handleTogglePause(id: string, currentPaused: boolean) {
    try {
      await update({ data: { id, is_paused: !currentPaused } });
      if (typeof window !== "undefined") {
        const local = localStorage.getItem("cadelyt_local_tracked_wallets");
        if (local) {
          try {
            const list: TrackedWalletItem[] = JSON.parse(local);
            const updated = list.map((w) => (w.id === id ? { ...w, is_paused: !currentPaused } : w));
            localStorage.setItem("cadelyt_local_tracked_wallets", JSON.stringify(updated));
          } catch {
            // ignore
          }
        }
      }
      toast.success(currentPaused ? "Monitoring resumed" : "Monitoring paused");
      await qc.invalidateQueries({ queryKey: ["wallets"] });
    } catch {
      toast.error("Could not update wallet monitoring state");
    }
  }

  async function handleRemoveWallet(id: string) {
    if (!window.confirm("Remove this wallet from your watchlist? Historical activity will remain recorded.")) {
      return;
    }
    try {
      await remove({ data: { id } });
      if (selectedWalletId === id) {
        setSelectedWalletId(null);
      }
      if (typeof window !== "undefined") {
        const local = localStorage.getItem("cadelyt_local_tracked_wallets");
        if (local) {
          try {
            const list: TrackedWalletItem[] = JSON.parse(local);
            const updated = list.filter((w) => w.id !== id);
            localStorage.setItem("cadelyt_local_tracked_wallets", JSON.stringify(updated));
          } catch {
            // ignore
          }
        }
      }
      toast.success("Wallet removed from watchlist");
      await qc.invalidateQueries({ queryKey: ["wallets"] });
    } catch {
      toast.error("Could not remove wallet");
    }
  }

  async function handleSignOut() {
    if (typeof window !== "undefined") {
      localStorage.removeItem("cadelyt_wallet_address");
      window.dispatchEvent(new Event("storage"));
    }
    await supabase.auth.signOut().catch(() => {});
    navigate({ to: "/" });
    if (typeof window !== "undefined") {
      window.location.assign("/");
    }
  }

  return (
    <div className="relative min-h-screen bg-black text-white flex flex-col md:flex-row antialiased selection:bg-white selection:text-black">
      {/* Desktop Persistent Sidebar */}
      <div className="relative z-10 hidden md:block w-72 shrink-0">
        <DashboardSidebar
          activeTab={activeTab}
          onTabChange={setActiveTab}
          walletCount={wallets.length}
          walletLimit={walletLimit}
          userEmail={user?.email}
          isPro={isPro}
          selectedWallet={selectedWallet}
          onSignOut={handleSignOut}
          className="fixed inset-y-0 left-0 w-72 z-30 border-r border-white/[0.08] bg-black/85 backdrop-blur-3xl shadow-[10px_0_30px_rgba(0,0,0,0.6)]"
        />
      </div>

      {/* Mobile Drawer Navigation (Sheet) */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent
          side="left"
          className="p-0 w-80 bg-black/95 backdrop-blur-3xl border-r border-white/[0.12] shadow-[30px_0_60px_-15px_rgba(0,0,0,0.9)] text-white"
        >
          <DashboardSidebar
            activeTab={activeTab}
            onTabChange={setActiveTab}
            walletCount={wallets.length}
            walletLimit={walletLimit}
            userEmail={user?.email}
            isPro={isPro}
            selectedWallet={selectedWallet}
            onSignOut={handleSignOut}
            onCloseMobile={() => setMobileMenuOpen(false)}
          />
        </SheetContent>
      </Sheet>

      {/* Main Terminal Content Area */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0">
        <DashboardHeader
          activeTab={activeTab}
          onTabChange={setActiveTab}
          wallets={wallets}
          selectedWalletId={selectedWalletId}
          onSelectWallet={setSelectedWalletId}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onQuickAddWallet={() => setActiveTab("wallets")}
        />

        <main className="flex-1 px-4 py-6 sm:px-8 sm:py-8 lg:px-10 lg:py-10 max-w-5xl w-full mx-auto">
          <div key={activeTab} className="cadelyt-enter space-y-8">
          {/* TAB 1: OVERVIEW */}
          {activeTab === "overview" && (
            <DashboardOverview
              wallets={wallets}
              selectedWalletId={selectedWallet?.id}
              walletLimit={walletLimit}
              isPro={isPro}
              onNavigateTab={setActiveTab}
              onSelectWallet={(id) => {
                setSelectedWalletId(id);
                setActiveTab("activity");
              }}
            />
          )}

          {/* TAB 2: TRACKED WALLETS */}
          {activeTab === "wallets" && (
            <div className="space-y-6">
              <WalletTrackerForm
                onAddWallet={handleAddWallet}
                walletCount={wallets.length}
                walletLimit={walletLimit}
                isPro={isPro}
                onUpgradeClick={() => setActiveTab("billing")}
              />

              <TrackedWalletsList
                wallets={wallets}
                isLoading={walletsQuery.isLoading}
                selectedWalletId={selectedWalletId}
                onSelectWallet={setSelectedWalletId}
                onTogglePause={handleTogglePause}
                onRenameWallet={handleRenameWallet}
                onRemoveWallet={handleRemoveWallet}
                onSecurityScan={(id) => {
                  setSelectedWalletId(id);
                  setActiveTab("intelligence");
                }}
                onNavigateTab={setActiveTab}
              />

              {/* Live Activity Stream for selected wallet */}
              {selectedWallet && (
                <div className="pt-2">
                  <div className="flex items-center justify-between mb-3 px-1">
                    <span className="text-[11px] font-sans uppercase tracking-[0.14em] text-zinc-400 font-medium">
                      Active Stream // {selectedWallet.label || "Target"}
                    </span>
                    <button
                      onClick={() => setActiveTab("activity")}
                      className="text-xs font-sans text-zinc-400 hover:text-white underline underline-offset-4 transition-colors"
                    >
                      Focus Full Screen
                    </button>
                  </div>
                  <WalletActivityPanel
                    walletId={selectedWallet.id}
                    address={selectedWallet.address}
                    isPro={isPro}
                    initialNoiseFilter="clean"
                  />
                </div>
              )}
            </div>
          )}

          {/* TAB 3: LIVE ACTIVITY ENGINE */}
          {activeTab === "activity" && (
            <div className="space-y-4">
              {wallets.length === 0 ? (
                <div className="rounded-3xl border border-white/[0.08] bg-zinc-950/60 p-10 sm:p-12 text-center space-y-4 backdrop-blur-xl">
                  <h3 className="text-base font-semibold text-white tracking-tight">
                    No Monitored Wallets
                  </h3>
                  <p className="text-xs text-zinc-400 max-w-md mx-auto leading-relaxed">
                    Add a Solana address to start streaming live transactions and Activity Intelligence.
                  </p>
                  <button
                    onClick={() => setActiveTab("wallets")}
                    className="inline-flex items-center justify-center h-10 px-6 text-xs font-semibold bg-white text-black hover:bg-zinc-200 rounded-full transition-all cursor-pointer"
                  >
                    Track a Wallet
                  </button>
                </div>
              ) : selectedWallet ? (
                <div className="space-y-4">
                  {wallets.length > 1 && (
                    <div className="cadelyt-linear-panel flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-xs font-sans">
                      <span className="text-[11px] uppercase tracking-[0.14em] text-zinc-400 flex items-center gap-2">
                        <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                        Streaming Target
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {wallets.map((w) => (
                          <button
                            key={w.id}
                            onClick={() => setSelectedWalletId(w.id)}
                            className={`px-3 py-1 rounded-full text-xs transition-all cursor-pointer ${
                              selectedWallet.id === w.id
                                ? "bg-[rgba(255,255,255,0.14)] text-white border border-white/[0.32] shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_6px_16px_-6px_rgba(0,0,0,0.65)] font-semibold"
                                : "text-zinc-400 hover:text-white bg-[rgba(255,255,255,0.03)] border border-white/[0.07] hover:border-white/[0.18]"
                            }`}
                          >
                            {w.label || w.address.slice(0, 6)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <WalletActivityPanel
                    walletId={selectedWallet.id}
                    address={selectedWallet.address}
                    isPro={isPro}
                    initialNoiseFilter="clean"
                  />
                </div>
              ) : null}
            </div>
          )}

          {/* TAB 4: ACTIVITY INTELLIGENCE */}
          {activeTab === "intelligence" && (
            <ActivityIntelligenceView
              wallets={wallets}
              selectedWalletId={selectedWalletId}
              onNavigateTab={setActiveTab}
              onSelectWallet={setSelectedWalletId}
            />
          )}

          {/* TAB 5: REFERRAL & REVENUE SHARE */}
          {activeTab === "referral" && (
            <div className="space-y-4">
              <ReferralEarningsView
                userWalletAddress={user?.user_metadata ? (user.user_metadata["wallet_address"] as string | undefined) : undefined}
                userId={user?.id}
              />
            </div>
          )}

          {/* TAB 6: BILLING & QUOTA */}
          {activeTab === "billing" && (
            <div className="space-y-4">
              <BillingStatusCard />
            </div>
          )}

          {/* TAB 7: SETTINGS */}
          {activeTab === "settings" && (
            <div className="space-y-4">
              <DashboardSettingsView
                userId={user?.id}
                userEmail={user?.email}
                onSignOut={handleSignOut}
              />
            </div>
          )}
          </div>
        </main>
      </div>
    </div>
  );
}
