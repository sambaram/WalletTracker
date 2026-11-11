import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, useMemo } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { addWallet, removeWallet, updateWallet } from "@/lib/wallets.functions";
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
  const update = useServerFn(updateWallet);
  const remove = useServerFn(removeWallet);
  const getEntitlement = useServerFn(getUserEntitlement);

  const [activeTab, setActiveTab] = useState<DashboardTab>("overview");
  const [selectedWalletId, setSelectedWalletId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Authenticated user query
  const userQuery = useQuery({
    queryKey: ["auth-user"],
    queryFn: async () => {
      const { data } = await supabase.auth.getUser();
      return data?.user ?? null;
    },
  });

  // Tracked wallets query
  const walletsQuery = useQuery({
    queryKey: ["wallets"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("tracked_wallets")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as TrackedWalletItem[];
    },
  });

  // Wallet limit query with safe null fallback
  const limitQuery = useQuery({
    queryKey: ["limit"],
    queryFn: async () => {
      const { data: u, error } = await supabase.auth.getUser();
      const userId = u?.user?.id;
      if (error || !userId) {
        return 3;
      }
      const { data } = await supabase.rpc("user_wallet_limit", { _user: userId });
      return typeof data === "number" && Number.isFinite(data) && data > 0 ? data : 3;
    },
  });

  // Entitlement query
  const entitlementQuery = useQuery({
    queryKey: ["user-entitlement"],
    queryFn: async () => {
      return await getEntitlement();
    },
  });

  const wallets = useMemo(() => walletsQuery.data ?? [], [walletsQuery.data]);
  const walletLimit = limitQuery.data ?? 3;
  const isPro = Boolean(entitlementQuery.data?.ok && entitlementQuery.data.entitlement?.isActivePro);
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
      await qc.invalidateQueries({ queryKey: ["wallets"] });
    }
    return res;
  }

  async function handleTogglePause(id: string, currentPaused: boolean) {
    try {
      await update({ data: { id, is_paused: !currentPaused } });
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
      toast.success("Wallet removed from watchlist");
      await qc.invalidateQueries({ queryKey: ["wallets"] });
    } catch {
      toast.error("Could not remove wallet");
    }
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    navigate({ to: "/" });
  }

  return (
    <div className="min-h-screen cadelyt-backdrop text-white flex flex-col md:flex-row antialiased selection:bg-zinc-800 selection:text-white">
      {/* Desktop Persistent Sidebar */}
      <div className="hidden md:block w-64 shrink-0">
        <DashboardSidebar
          activeTab={activeTab}
          onTabChange={setActiveTab}
          walletCount={wallets.length}
          walletLimit={walletLimit}
          userEmail={user?.email}
          isPro={isPro}
          selectedWallet={selectedWallet}
          onSignOut={handleSignOut}
          className="fixed inset-y-0 left-0 w-64 z-30"
        />
      </div>

      {/* Mobile Drawer Navigation (Sheet) */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent
          side="left"
          className="p-0 w-72 bg-[#070709]/95 backdrop-blur-2xl border-r border-zinc-800/70"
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
      <div className="flex-1 flex flex-col min-w-0">
        <DashboardHeader
          activeTab={activeTab}
          onTabChange={setActiveTab}
          wallets={wallets}
          selectedWalletId={selectedWalletId}
          onSelectWallet={setSelectedWalletId}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onQuickAddWallet={() => setActiveTab("wallets")}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {/* TAB 1: OVERVIEW */}
          {activeTab === "overview" && (
            <DashboardOverview
              wallets={wallets}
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
                onUpgradeClick={() => setActiveTab("billing")}
              />

              <TrackedWalletsList
                wallets={wallets}
                isLoading={walletsQuery.isLoading}
                selectedWalletId={selectedWalletId}
                onSelectWallet={setSelectedWalletId}
                onTogglePause={handleTogglePause}
                onRemoveWallet={handleRemoveWallet}
              />

              {/* Live Activity Stream for selected wallet */}
              {selectedWallet && (
                <div className="pt-2">
                  <div className="flex items-center justify-between mb-3 px-1">
                    <span className="text-[11px] font-mono uppercase tracking-[0.14em] text-zinc-400 font-medium">
                      Active Stream // {selectedWallet.label || "Target"}
                    </span>
                    <button
                      onClick={() => setActiveTab("activity")}
                      className="text-xs font-mono text-zinc-400 hover:text-white underline underline-offset-4 transition-colors"
                    >
                      Focus Full Screen
                    </button>
                  </div>
                  <WalletActivityPanel
                    walletId={selectedWallet.id}
                    address={selectedWallet.address}
                  />
                </div>
              )}
            </div>
          )}

          {/* TAB 3: LIVE ACTIVITY ENGINE */}
          {activeTab === "activity" && (
            <div className="space-y-4">
              {wallets.length === 0 ? (
                <div className="cadelyt-glass rounded-xl p-10 sm:p-12 text-center space-y-4">
                  <h3 className="text-base font-semibold text-white tracking-tight">
                    No Monitored Wallets
                  </h3>
                  <p className="text-xs text-zinc-400 max-w-md mx-auto leading-relaxed">
                    Add a Solana address to start streaming live transactions and Activity Intelligence.
                  </p>
                  <button
                    onClick={() => setActiveTab("wallets")}
                    className="inline-flex items-center justify-center h-9 px-4 text-xs font-medium bg-primary text-primary-foreground hover:bg-primary/90 rounded-lg transition-colors"
                  >
                    Track a Wallet
                  </button>
                </div>
              ) : selectedWallet ? (
                <div className="space-y-4">
                  {wallets.length > 1 && (
                    <div className="cadelyt-glass-subtle flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-2.5 text-xs font-mono">
                      <span className="text-[11px] uppercase tracking-[0.14em] text-zinc-400">
                        Streaming Target
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {wallets.map((w) => (
                          <button
                            key={w.id}
                            onClick={() => setSelectedWalletId(w.id)}
                            className={`px-2.5 py-1 rounded-md text-xs transition-colors ${
                              selectedWallet.id === w.id
                                ? "bg-primary text-primary-foreground font-medium shadow-sm"
                                : "text-zinc-400 hover:text-white bg-zinc-900/70 border border-zinc-800/80"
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

          {/* TAB 5: BILLING & QUOTA */}
          {activeTab === "billing" && (
            <div className="space-y-4">
              <BillingStatusCard />
            </div>
          )}

          {/* TAB 6: SETTINGS */}
          {activeTab === "settings" && (
            <div className="space-y-4">
              <DashboardSettingsView
                userId={user?.id}
                userEmail={user?.email}
                onSignOut={handleSignOut}
              />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
