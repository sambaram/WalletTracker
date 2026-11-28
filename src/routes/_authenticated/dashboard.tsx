import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, useMemo, useEffect } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { addWallet, listWallets, removeWallet, updateWallet } from "@/lib/wallets.functions";
import { getUserEntitlement } from "@/lib/billing.functions";
import {
  deduplicateWallets,
  mergeSyncedWallets,
  removeLocalWallet,
  upsertLocalWallet,
  type SyncableWallet,
} from "@/lib/wallet-sync";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { WalletActivityPanel } from "@/components/site/WalletActivityPanel";
import { BillingStatusCard } from "@/components/site/BillingStatusCard";
import { DashboardSidebar, type DashboardTab } from "@/components/dashboard/DashboardSidebar";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { DashboardOverview } from "@/components/dashboard/DashboardOverview";
import { WalletTrackerForm } from "@/components/dashboard/WalletTrackerForm";
import {
  TrackedWalletsList,
  type TrackedWalletItem,
} from "@/components/dashboard/TrackedWalletsList";
import { ActivityIntelligenceView } from "@/components/dashboard/ActivityIntelligenceView";
import { LeaderboardView } from "@/components/dashboard/LeaderboardView";
import { TokenRadarCard } from "@/components/dashboard/TokenRadarCard";
import { DashboardSettingsView } from "@/components/dashboard/DashboardSettingsView";
import { ReferralEarningsView } from "@/components/dashboard/ReferralEarningsView";
import { getTelegramLinkStatus } from "@/lib/telegram-settings.functions";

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
        [
          "overview",
          "wallets",
          "activity",
          "intelligence",
          "token",
          "leaderboard",
          "referral",
          "billing",
          "settings",
        ].includes(tabParam)
      ) {
        setActiveTab(tabParam);
      } else if (params.get("scan") || params.get("wallet")) {
        setActiveTab("intelligence");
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
          } as unknown as NonNullable<
            Awaited<ReturnType<typeof supabase.auth.getUser>>["data"]["user"]
          >;
        }
      }
      return null;
    },
  });

  // Tracked wallets query
  const walletsQuery = useQuery({
    queryKey: ["wallets"],
    queryFn: async () => {
      let remoteWallets: SyncableWallet[] = [];
      let remoteAuthoritative = false;
      try {
        const res = await listWalletsFn();
        if (res && res.ok && Array.isArray(res.wallets)) {
          remoteWallets = res.wallets as SyncableWallet[];
          remoteAuthoritative = true;
        }
      } catch {
        // fallback to direct client query
      }

      if (!remoteAuthoritative) {
        try {
          const { data, error } = await supabase
            .from("tracked_wallets")
            .select("*")
            .order("created_at", { ascending: false });
          if (!error && Array.isArray(data)) {
            remoteWallets = data as SyncableWallet[];
            remoteAuthoritative = true;
          }
        } catch {
          // ignore
        }
      }

      if (typeof window !== "undefined") {
        let localWallets: SyncableWallet[] = [];
        const local = localStorage.getItem("cadelyt_local_tracked_wallets");
        if (local) {
          try {
            const parsed = JSON.parse(local);
            if (Array.isArray(parsed)) localWallets = parsed as SyncableWallet[];
          } catch {
            // ignore
          }
        }

        const merged = mergeSyncedWallets(remoteWallets, localWallets, remoteAuthoritative);
        if (remoteAuthoritative) {
          try {
            localStorage.setItem("cadelyt_local_tracked_wallets", JSON.stringify(merged));
          } catch {
            // ignore storage quota errors
          }
        }
        return merged as TrackedWalletItem[];
      }

      return deduplicateWallets(remoteWallets) as TrackedWalletItem[];
    },
  });

  // Wallet limit query with safe null fallback
  const limitQuery = useQuery({
    queryKey: ["limit"],
    queryFn: async () => {
      const isProLocal =
        typeof window !== "undefined" && localStorage.getItem("cadelyt_pro_active") === "true";
      if (isProLocal) {
        return 100;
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
          const isProLocal =
            typeof window !== "undefined" && localStorage.getItem("cadelyt_pro_active") === "true";
          if (isProLocal && !res.entitlement.isActivePro) {
            return {
              ok: true as const,
              entitlement: {
                ...res.entitlement,
                planId: "pro" as const,
                walletLimit: 100,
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
      const isProLocal =
        typeof window !== "undefined" && localStorage.getItem("cadelyt_pro_active") === "true";
      return {
        ok: true as const,
        entitlement: {
          planId: isProLocal ? ("pro" as const) : ("free" as const),
          walletLimit: isProLocal ? 100 : 10,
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
  const isProLocal =
    typeof window !== "undefined" && localStorage.getItem("cadelyt_pro_active") === "true";
  const isPro = Boolean(
    isProLocal || (entitlementQuery.data?.ok && entitlementQuery.data.entitlement?.isActivePro),
  );
  const walletLimit = isPro ? 100 : (limitQuery.data ?? 10);
  const user = userQuery.data;

  const [localTelegramLinked, setLocalTelegramLinked] = useState(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("cadelyt_telegram_linked") === "true";
  });

  const getTelegramStatus = useServerFn(getTelegramLinkStatus);
  const telegramStatusQuery = useQuery({
    queryKey: ["telegram-link-status", user?.id],
    queryFn: async () => {
      try {
        return await getTelegramStatus();
      } catch {
        return null;
      }
    },
    enabled: Boolean(user?.id),
    staleTime: 5_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (query.state.data?.isLinked ? 60_000 : 5_000),
    retry: false,
  });

  useEffect(() => {
    if (telegramStatusQuery.data?.isLinked) {
      if (typeof window !== "undefined") {
        localStorage.setItem("cadelyt_telegram_linked", "true");
      }
      setLocalTelegramLinked(true);
    } else if (telegramStatusQuery.isFetched && telegramStatusQuery.data?.isLinked === false) {
      if (typeof window !== "undefined") {
        localStorage.removeItem("cadelyt_telegram_linked");
      }
      setLocalTelegramLinked(false);
    }
  }, [telegramStatusQuery.data?.isLinked, telegramStatusQuery.isFetched]);

  const isTelegramLinked = Boolean(telegramStatusQuery.data?.isLinked ?? localTelegramLinked);

  // Selected wallet reference (always falls back to first wallet if current selection was removed)
  const selectedWallet = useMemo(() => {
    if (wallets.length === 0) return null;
    if (selectedWalletId) {
      const found = wallets.find((w) => w.id === selectedWalletId);
      if (found) return found;
    }
    return wallets[0] ?? null;
  }, [wallets, selectedWalletId]);

  useEffect(() => {
    if (selectedWalletId && wallets.length > 0 && !wallets.some((w) => w.id === selectedWalletId)) {
      setSelectedWalletId(wallets[0]?.id ?? null);
    } else if (selectedWalletId && wallets.length === 0 && !walletsQuery.isLoading) {
      setSelectedWalletId(null);
    }
  }, [selectedWalletId, wallets, walletsQuery.isLoading]);

  // Cross-tab synchronization for watchlist, wallet session, and Pro status
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onStorage = (e: StorageEvent) => {
      if (
        !e.key ||
        e.key === "cadelyt_local_tracked_wallets" ||
        e.key === "cadelyt_pro_active" ||
        e.key === "cadelyt_wallet_address"
      ) {
        void qc.invalidateQueries({ queryKey: ["wallets"] });
        void qc.invalidateQueries({ queryKey: ["user-entitlement"] });
        void qc.invalidateQueries({ queryKey: ["limit"] });
        void qc.invalidateQueries({ queryKey: ["watchlist-confluence"] });
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [qc]);

  const invalidateWatchlistDependents = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["wallets"] }),
      qc.invalidateQueries({ queryKey: ["watchlist-confluence"] }),
      qc.invalidateQueries({ queryKey: ["watchlist-health"] }),
      qc.invalidateQueries({ queryKey: ["limit"] }),
    ]);
  };

  // Actions
  async function handleAddWallet(data: { address: string; label?: string; tags?: string[] }) {
    const payload = {
      address: data.address,
      label: data.label || undefined,
      tags: data.tags || [],
      isPro: Boolean(isPro),
    };
    const res = await add({ data: payload });
    if (res.ok) {
      if (typeof window !== "undefined") {
        let existing: SyncableWallet[] = [];
        const local = localStorage.getItem("cadelyt_local_tracked_wallets");
        if (local) {
          try {
            const parsed = JSON.parse(local);
            if (Array.isArray(parsed)) existing = parsed as SyncableWallet[];
          } catch {
            // ignore
          }
        }
        const prev = existing.find((w) => w.address === data.address || w.id === res.id);
        const newItem: SyncableWallet = {
          id: res.id,
          address: data.address,
          label: data.label || prev?.label || null,
          tags: data.tags && data.tags.length > 0 ? data.tags : (prev?.tags ?? []),
          is_paused: false,
          last_synced_at: prev?.last_synced_at ?? null,
          created_at: new Date().toISOString(),
          ...(res && "localFallback" in res && res.localFallback ? { localFallback: true } : {}),
        };
        const updated = upsertLocalWallet(existing, newItem);
        localStorage.setItem("cadelyt_local_tracked_wallets", JSON.stringify(updated));
      }
      setSelectedWalletId(res.id);
      await invalidateWatchlistDependents();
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
            const list: SyncableWallet[] = JSON.parse(local);
            const updated = list.map((w) => (w.id === id ? { ...w, label: label || null } : w));
            localStorage.setItem("cadelyt_local_tracked_wallets", JSON.stringify(updated));
          } catch {
            // ignore
          }
        }
      }
      toast.success("Wallet label updated");
      await invalidateWatchlistDependents();
    } catch {
      toast.error("Could not rename wallet");
    }
  }

  async function handleTogglePause(id: string, currentPaused: boolean) {
    try {
      const res = await update({ data: { id, is_paused: !currentPaused } });
      if (res && !res.ok) {
        toast.error(res.error || "Could not update wallet monitoring state");
        return;
      }
      if (typeof window !== "undefined") {
        const local = localStorage.getItem("cadelyt_local_tracked_wallets");
        if (local) {
          try {
            const list: SyncableWallet[] = JSON.parse(local);
            const updated = list.map((w) =>
              w.id === id ? { ...w, is_paused: !currentPaused } : w,
            );
            localStorage.setItem("cadelyt_local_tracked_wallets", JSON.stringify(updated));
          } catch {
            // ignore
          }
        }
      }
      toast.success(currentPaused ? "Monitoring resumed" : "Monitoring paused");
      await invalidateWatchlistDependents();
    } catch {
      toast.error("Could not update wallet monitoring state");
    }
  }

  async function handleRemoveWallet(id: string) {
    if (
      !window.confirm(
        "Remove this wallet from your watchlist? Historical activity will remain recorded.",
      )
    ) {
      return;
    }
    const targetWallet = wallets.find((w) => w.id === id);
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

    try {
      if (isUuid) {
        const res = await remove({ data: { id } });
        if (res && !res.ok) {
          toast.error(res.error || "Could not remove wallet");
          return;
        }
      }

      if (typeof window !== "undefined") {
        const local = localStorage.getItem("cadelyt_local_tracked_wallets");
        if (local) {
          try {
            const list: SyncableWallet[] = JSON.parse(local);
            const updated = removeLocalWallet(list, id, targetWallet?.address);
            localStorage.setItem("cadelyt_local_tracked_wallets", JSON.stringify(updated));
          } catch {
            // ignore
          }
        }
      }

      const remaining = removeLocalWallet(wallets, id, targetWallet?.address);
      qc.setQueryData(["wallets"], remaining);
      if (selectedWalletId === id) {
        setSelectedWalletId(remaining[0]?.id ?? null);
      }

      qc.removeQueries({ queryKey: ["activity", id] });
      if (targetWallet?.address) {
        qc.removeQueries({ queryKey: ["portfolio-snapshot", targetWallet.address] });
      }

      toast.success("Wallet removed from watchlist");
      await invalidateWatchlistDependents();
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
          className="fixed inset-y-0 left-0 w-72 z-30 border-r border-white/[0.08] bg-[#070709] shadow-xl"
        />
      </div>

      {/* Mobile Drawer Navigation (Sheet) */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent
          side="left"
          className="p-0 w-80 bg-[#070709] border-r border-white/[0.12] shadow-2xl text-white"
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
          isTelegramLinked={isTelegramLinked}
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
                isTelegramLinked={isTelegramLinked}
                onPauseWallet={handleTogglePause}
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
                  existingAddresses={wallets.map((w) => w.address)}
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

                {/* Compact Activity Snapshot for selected wallet */}
                {selectedWallet && (
                  <div className="pt-2">
                    <WalletActivityPanel
                      walletId={selectedWallet.id}
                      address={selectedWallet.address}
                      walletLabel={selectedWallet.label || undefined}
                      isPro={isPro}
                      initialNoiseFilter="clean"
                      compact={true}
                      onFocusFullScreen={() => setActiveTab("activity")}
                      onClose={() => setSelectedWalletId(null)}
                    />
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: TOKEN RADAR — paste a mint, resolve the wallets holding it */}
            {activeTab === "token" && (
              <div className="space-y-6">
                <TokenRadarCard
                  onTrackWallet={async (address, label) => {
                    const res = await handleAddWallet({
                      address,
                      ...(label ? { label } : {}),
                    });
                    if (!res.ok) {
                      throw new Error(res.error || "Could not add this wallet");
                    }
                    toast.success("Wallet added to your watchlist");
                  }}
                />
              </div>
            )}

            {/* TAB 4: LIVE ACTIVITY ENGINE */}
            {activeTab === "activity" && (
              <div className="space-y-4">
                {wallets.length === 0 ? (
                  <div className="rounded-3xl border border-white/[0.08] bg-zinc-950/60 p-10 sm:p-12 text-center space-y-4 backdrop-blur-xl">
                    <h3 className="text-base font-semibold text-white tracking-tight">
                      No Monitored Wallets
                    </h3>
                    <p className="text-xs text-zinc-400 max-w-md mx-auto leading-relaxed">
                      Add a Solana address to start streaming live transactions and Activity
                      Intelligence.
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
                      walletLabel={selectedWallet.label || undefined}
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

            {/* TAB 4.5: 7-DAY LEADERBOARD */}
            {activeTab === "leaderboard" && (
              <LeaderboardView
                isPro={isPro}
                walletCount={wallets.length}
                onNavigateTab={setActiveTab}
                onTrackWallet={async (address) => {
                  await handleAddWallet({ address, label: "", tags: ["smart-money"] });
                }}
                onInspectWallet={(address) => {
                  const found = wallets.find(
                    (w) => w.address.toLowerCase() === address.toLowerCase(),
                  );
                  if (found) {
                    setSelectedWalletId(found.id);
                    setActiveTab("activity");
                  } else {
                    setActiveTab("intelligence");
                  }
                }}
              />
            )}

            {/* TAB 5: REFERRAL & REVENUE SHARE */}
            {activeTab === "referral" && (
              <div className="space-y-4">
                <ReferralEarningsView
                  userWalletAddress={
                    user?.user_metadata
                      ? (user.user_metadata["wallet_address"] as string | undefined)
                      : undefined
                  }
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
