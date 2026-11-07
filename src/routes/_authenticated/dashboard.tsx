import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, useEffect } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { addWallet, removeWallet, updateWallet } from "@/lib/wallets.functions";
import { explorerAccountUrl, isValidSolanaAddress, shortAddress } from "@/lib/solana";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { WalletActivityPanel } from "@/components/site/WalletActivityPanel";
import { TelegramSettingsCard } from "@/components/site/TelegramSettingsCard";
import { BillingStatusCard } from "@/components/site/BillingStatusCard";
import {
  BetaOnboardingCard,
  BETA_ONBOARDING_STORAGE_KEY,
} from "@/components/site/BetaOnboardingCard";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [{ title: "Dashboard — CADELYT" }, { name: "robots", content: "noindex" }],
  }),
  component: Dashboard,
});

function Dashboard() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const add = useServerFn(addWallet);
  const update = useServerFn(updateWallet);
  const remove = useServerFn(removeWallet);
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [tags, setTags] = useState("");
  const [search, setSearch] = useState("");
  const [selectedWalletId, setSelectedWalletId] = useState<string | null>(null);
  const [showBetaGuide, setShowBetaGuide] = useState<boolean>(false);

  useEffect(() => {
    const dismissed = localStorage.getItem(BETA_ONBOARDING_STORAGE_KEY) === "true";
    setShowBetaGuide(!dismissed);
  }, []);

  const handleToggleBetaGuide = () => {
    setShowBetaGuide((prev) => {
      const next = !prev;
      if (!next) {
        localStorage.setItem(BETA_ONBOARDING_STORAGE_KEY, "true");
      }
      return next;
    });
  };

  const handleDismissBetaGuide = () => {
    localStorage.setItem(BETA_ONBOARDING_STORAGE_KEY, "true");
    setShowBetaGuide(false);
  };

  const wallets = useQuery({
    queryKey: ["wallets"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("tracked_wallets")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const limit = useQuery({
    queryKey: ["limit"],
    queryFn: async () => {
      const { data: u } = await supabase.auth.getUser();
      const { data } = await supabase.rpc("user_wallet_limit", { _user: u.user!.id });
      return data ?? 3;
    },
  });

  const valid = address.trim() === "" || isValidSolanaAddress(address);

  async function onAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!isValidSolanaAddress(address)) {
      toast.error("Not a valid Solana public address");
      return;
    }
    const res = await add({
      data: {
        address: address.trim(),
        label,
        tags: tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      },
    });
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success("Wallet added. Monitoring starts from now.");
    setAddress("");
    setLabel("");
    setTags("");
    qc.invalidateQueries({ queryKey: ["wallets"] });
  }

  const list = (wallets.data ?? []).filter((w) =>
    [w.address, w.label ?? "", ...w.tags].join(" ").toLowerCase().includes(search.toLowerCase()),
  );

  // Resolve the selected wallet from the loaded rows so the activity panel
  // always reflects current data and cannot outlive a deleted wallet.
  const selectedWallet = (wallets.data ?? []).find((w) => w.id === selectedWalletId) ?? null;

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-background">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
          <Link to="/" className="text-[15px] font-semibold tracking-[0.18em]">
            CADELYT
          </Link>
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              await supabase.auth.signOut();
              navigate({ to: "/" });
            }}
          >
            Sign out
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-semibold">Watchlist</h1>
            <p className="mt-1 text-xs text-muted-foreground">
              Solana Wallet Intelligence — Track wallets and inspect token deltas.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={handleToggleBetaGuide}
              className="text-xs"
            >
              {showBetaGuide ? "Hide Guide" : "Beta Guide"}
            </Button>
            <div className="tabular text-sm text-muted-foreground">
              {wallets.data?.length ?? 0} / {limit.data ?? "–"} wallets
            </div>
          </div>
        </div>

        <BetaOnboardingCard
          isOpen={showBetaGuide}
          onDismiss={handleDismissBetaGuide}
        />
        <form
          onSubmit={onAdd}
          className="surface mt-6 grid gap-3 p-5 md:grid-cols-[2fr_1fr_1fr_auto]"
        >
          <div>
            <Input
              placeholder="Public Solana address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              aria-invalid={!valid}
              className="font-mono"
            />
            {!valid && (
              <p className="mt-1 text-xs text-destructive">Not a valid Solana public address</p>
            )}
          </div>
          <Input
            placeholder="Display name"
            maxLength={60}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <Input
            placeholder="Tags, comma separated"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
          />
          <Button type="submit" className="press">
            Add wallet
          </Button>
        </form>
        <Input
          placeholder="Search watchlist"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="mt-6 max-w-xs bg-background"
        />
        <div className="surface mt-4 overflow-hidden">
          {wallets.isLoading ? (
            <div className="space-y-2 p-5">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          ) : list.length === 0 ? (
            <p className="p-10 text-center text-sm text-muted-foreground">
              No wallets yet. Paste a public address above to start.
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-xs text-subtle">
                <tr className="border-b">
                  <th className="px-5 py-2.5 text-left font-normal">Wallet</th>
                  <th className="px-3 py-2.5 text-left font-normal">Tags</th>
                  <th className="px-3 py-2.5 text-left font-normal">Status</th>
                  <th className="px-5 py-2.5 text-right font-normal">Actions</th>
                </tr>
              </thead>
              <tbody>
                {list.map((w) => (
                  <tr
                    key={w.id}
                    className="border-b transition-colors last:border-0 hover:bg-secondary"
                  >
                    <td className="px-5 py-3">
                      <div className="font-medium">{w.label || "Unlabeled"}</div>
                      <a
                        href={explorerAccountUrl(w.address)}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-xs text-subtle hover:text-foreground"
                      >
                        {shortAddress(w.address, 6)}
                      </a>
                    </td>
                    <td className="px-3 py-3 text-xs text-muted-foreground">
                      {w.tags.join(", ") || "—"}
                    </td>
                    <td className="px-3 py-3 text-xs">
                      {w.is_paused
                        ? "Paused"
                        : w.last_synced_at
                          ? `Synced ${new Date(w.last_synced_at).toLocaleString()}`
                          : "Awaiting first sync"}
                    </td>
                    <td className="space-x-1 px-5 py-3 text-right">
                      <Button
                        size="sm"
                        variant={selectedWalletId === w.id ? "secondary" : "ghost"}
                        onClick={() => setSelectedWalletId((cur) => (cur === w.id ? null : w.id))}
                      >
                        {selectedWalletId === w.id ? "Hide activity" : "Activity"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          await update({ data: { id: w.id, is_paused: !w.is_paused } });
                          qc.invalidateQueries({ queryKey: ["wallets"] });
                        }}
                      >
                        {w.is_paused ? "Resume" : "Pause"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          if (!confirm("Remove this wallet?")) return;
                          await remove({ data: { id: w.id } });
                          if (selectedWalletId === w.id) setSelectedWalletId(null);
                          qc.invalidateQueries({ queryKey: ["wallets"] });
                        }}
                      >
                        Remove
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {selectedWallet && (
          <WalletActivityPanel walletId={selectedWallet.id} address={selectedWallet.address} />
        )}

        <TelegramSettingsCard />

        <BillingStatusCard />
      </main>
    </div>
  );
}
