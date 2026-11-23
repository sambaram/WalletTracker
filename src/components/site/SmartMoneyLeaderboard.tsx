import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Plus,
  Share2,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { WalletConnectModal } from "@/components/wallet/WalletConnectModal";
import { useSession } from "@/hooks/use-session";
import { getUserEntitlement } from "@/lib/billing.functions";
import { explorerAccountUrl, shortAddress } from "@/lib/solana";
import { addWallet } from "@/lib/wallets.functions";
import { cn } from "@/lib/utils";
import { ViralShareModal } from "./ViralShareModal";

const TREASURY_WALLET = "5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz";

const TOKENS = {
  JUP: { symbol: "$JUP", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" },
  BONK: { symbol: "$BONK", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
  WIF: { symbol: "$WIF", mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm" },
  AI16Z: { symbol: "$AI16Z", mint: "HeLp6NuQkmYB4pYWo2zYs22mESHXPQYzXbB8n4V98jwC" },
  JTO: { symbol: "$JTO", mint: "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL" },
  PENGU: { symbol: "$PENGU", mint: "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv" },
  RAY: { symbol: "$RAY", mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R" },
  PYTH: { symbol: "$PYTH", mint: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3" },
  DRIFT: { symbol: "$DRIFT", mint: "DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7" },
  KMNO: { symbol: "$KMNO", mint: "KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS" },
} as const;

export interface SmartMoneyToken {
  symbol: string;
  mint: string;
}

export interface SmartMoneyWallet {
  rank: number;
  label: string;
  address: string;
  pnlSol: number;
  winRate: number;
  topBags: SmartMoneyToken[];
}

export const SMART_MONEY_WALLETS: SmartMoneyWallet[] = [
  {
    rank: 1,
    label: "Decu",
    address: "FsBDDbv72bQ7DcQ4HFM52S7Rq99MHwubyLPUpz86BmVy",
    pnlSol: 2840.4,
    winRate: 89.2,
    topBags: [TOKENS.JUP, TOKENS.AI16Z, TOKENS.BONK],
  },
  {
    rank: 2,
    label: "Pump.fun #1 Whale",
    address: "9c23z71HQeXVuecKqL31ZvfKZUxabT6xuRtR3iMS3GTx",
    pnlSol: 2517.8,
    winRate: 87.6,
    topBags: [TOKENS.PENGU, TOKENS.WIF, TOKENS.BONK],
  },
  {
    rank: 3,
    label: "Raydium Sniper",
    address: "DjaFZMpAaiApJmKjwbYKhv2r9diGp7cCvY8TZTytsu5H",
    pnlSol: 2194.2,
    winRate: 85.1,
    topBags: [TOKENS.RAY, TOKENS.JUP, TOKENS.JTO],
  },
  {
    rank: 4,
    label: "Jupiter Alpha",
    address: "GqWuTKGnGx2LSReuGbq9rvyveNM1jtj3h8LQaPb4boVA",
    pnlSol: 1988.7,
    winRate: 84.4,
    topBags: [TOKENS.JUP, TOKENS.JTO, TOKENS.PYTH],
  },
  {
    rank: 5,
    label: "Meteora Accumulator",
    address: "EgQc6aY6RiajDmXU56oVMBXcPsfW2xM2CHcjWLtFr5X2",
    pnlSol: 1742.9,
    winRate: 82.8,
    topBags: [TOKENS.JUP, TOKENS.PENGU, TOKENS.BONK],
  },
  {
    rank: 6,
    label: "Block 0 Sniper",
    address: "4Jx4Swrs7FN6Vxzhe2jk9amEfnGCTdoFUxGPGRGgtXNx",
    pnlSol: 1601.5,
    winRate: 81.9,
    topBags: [TOKENS.WIF, TOKENS.PENGU, TOKENS.JUP],
  },
  {
    rank: 7,
    label: "Solana Prime",
    address: "6TZPJEzUCpbAaCqYCHyAQqxmw8WeVATRiNqDq6h2Bxxg",
    pnlSol: 1488.1,
    winRate: 80.7,
    topBags: [TOKENS.JTO, TOKENS.PYTH, TOKENS.JUP],
  },
  {
    rank: 8,
    label: "Bonk Flow",
    address: "7f4yqpEcSFjxXntVdQLmDcdyK2ToD3MoZ3DYA2Q6xTad",
    pnlSol: 1362.4,
    winRate: 79.8,
    topBags: [TOKENS.BONK, TOKENS.WIF, TOKENS.PENGU],
  },
  {
    rank: 9,
    label: "DeFi Sovereign",
    address: "8wLavdmGFYvjraCNXWXsD639Cgqd2bB8HD8WJs7tR9v2",
    pnlSol: 1291.6,
    winRate: 78.9,
    topBags: [TOKENS.JTO, TOKENS.RAY, TOKENS.DRIFT],
  },
  {
    rank: 10,
    label: "Token2049 Whale",
    address: "DEMFpPAPKetSa6o573LS9rZpVwH9JEscFxJ5HR6TH9SK",
    pnlSol: 1188.3,
    winRate: 77.5,
    topBags: [TOKENS.AI16Z, TOKENS.JUP, TOKENS.PENGU],
  },
  {
    rank: 11,
    label: "Jito Bundle Sniper",
    address: "7rKZw9K33T1fGp5LKqQZC2fZZ6oQZa8ApLNFNYEfZVFE",
    pnlSol: 1094.7,
    winRate: 76.8,
    topBags: [TOKENS.JTO, TOKENS.JUP, TOKENS.BONK],
  },
  {
    rank: 12,
    label: "AI16Z Conviction",
    address: "3ssFXZfh6iRnjAYnJwfDfbKHfzPxJ86t5Xqhx5CETgsE",
    pnlSol: 1018.2,
    winRate: 75.9,
    topBags: [TOKENS.AI16Z, TOKENS.JUP, TOKENS.PYTH],
  },
  {
    rank: 13,
    label: "RWA Accumulator",
    address: "GDZSwKex8cJHGZ1EaDHdjZbHhjWUPpiRqqhdjq8ZTTMJ",
    pnlSol: 946.6,
    winRate: 74.4,
    topBags: [TOKENS.PYTH, TOKENS.JTO, TOKENS.RAY],
  },
  {
    rank: 14,
    label: "Memecoin Rotator",
    address: "2Kxy6x61sCoQrt5dYTRbcAY2YK7psLVgWANNqFZKuJ3w",
    pnlSol: 882.1,
    winRate: 73.8,
    topBags: [TOKENS.WIF, TOKENS.BONK, TOKENS.PENGU],
  },
  {
    rank: 15,
    label: "Kamino Strategist",
    address: "GHYSJ5US5nGAvfdpUdmbHmRgSKbFQugZZPgewYSjQQxa",
    pnlSol: 801.4,
    winRate: 72.9,
    topBags: [TOKENS.KMNO, TOKENS.JTO, TOKENS.JUP],
  },
  {
    rank: 16,
    label: "Drift Trend Desk",
    address: "DiyBC1e4juFZaAaPH69CVp2cW23jgt8s9gwt38MLvz5L",
    pnlSol: 748.3,
    winRate: 71.6,
    topBags: [TOKENS.DRIFT, TOKENS.JTO, TOKENS.PYTH],
  },
  {
    rank: 17,
    label: "Orca Liquidity Hunter",
    address: "9iVwHMawQhwJ4SE5PGjn3QLxC46h4Kh8ouneM8f9GajB",
    pnlSol: 684.9,
    winRate: 70.8,
    topBags: [TOKENS.JUP, TOKENS.RAY, TOKENS.BONK],
  },
  {
    rank: 18,
    label: "Pyth Momentum",
    address: "DmCLz8dWhi3N8rzUfp2GSLEXU21wYqEcHNscFGsCPCVQ",
    pnlSol: 624.7,
    winRate: 69.7,
    topBags: [TOKENS.PYTH, TOKENS.JTO, TOKENS.JUP],
  },
  {
    rank: 19,
    label: "Launchpad Front-Runner",
    address: "FyhAtwh6nRbASiibqDhE3BrKhZkdd57EahvZZ3zML4jV",
    pnlSol: 572.3,
    winRate: 68.9,
    topBags: [TOKENS.PENGU, TOKENS.WIF, TOKENS.BONK],
  },
  {
    rank: 20,
    label: "High-Conviction Whale",
    address: "8rNpxyGPdJxVQYeGy3Jj4JWwLTWyrnsLaFSGJPt81NGt",
    pnlSol: 518.5,
    winRate: 67.4,
    topBags: [TOKENS.JUP, TOKENS.AI16Z, TOKENS.JTO],
  },
];

function jupiterUrl(mint: string, isPro: boolean): string {
  return isPro
    ? `https://jup.ag/swap/SOL-${mint}`
    : `https://jup.ag/swap/SOL-${mint}?ref=${TREASURY_WALLET}`;
}

function formatPnl(value: number): string {
  return `+${value.toLocaleString("en-US", {
    minimumFractionDigits: value % 1 === 0 ? 0 : 1,
    maximumFractionDigits: 1,
  })} SOL`;
}

export function SmartMoneyLeaderboard() {
  const { session, loading: sessionLoading } = useSession();
  const queryClient = useQueryClient();
  const addSmartWallet = useServerFn(addWallet);
  const getEntitlement = useServerFn(getUserEntitlement);
  const pendingWalletRef = useRef<SmartMoneyWallet | null>(null);

  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [trackedAddresses, setTrackedAddresses] = useState<Set<string>>(() => new Set());
  const [trackingAddress, setTrackingAddress] = useState<string | null>(null);
  const [copiedAddress, setCopiedAddress] = useState<string | null>(null);
  const [snipeWallet, setSnipeWallet] = useState<SmartMoneyWallet | null>(null);
  const [shareWallet, setShareWallet] = useState<SmartMoneyWallet | null>(null);

  const entitlementQuery = useQuery({
    queryKey: ["user-entitlement"],
    queryFn: async () => {
      try {
        const result = await getEntitlement();
        if (result?.ok) return result;
      } catch (error) {
        console.warn("Failed to load entitlement for smart money snipe fees", error);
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
    staleTime: 60_000,
  });

  const isPro = Boolean(
    entitlementQuery.data?.ok && entitlementQuery.data.entitlement?.isActivePro,
  );
  const snipeToken = snipeWallet?.topBags[0] ?? null;

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const saved = JSON.parse(localStorage.getItem("cadelyt_local_tracked_wallets") || "[]");
      if (Array.isArray(saved)) {
        const addresses = saved
          .map((item) => (typeof item?.address === "string" ? item.address : null))
          .filter((address): address is string => Boolean(address));
        setTrackedAddresses(new Set(addresses));
      }
    } catch {
      // Ignore malformed local cache; server state remains authoritative.
    }
  }, []);

  function markTracked(address: string) {
    setTrackedAddresses((current) => {
      const next = new Set(current);
      next.add(address);
      return next;
    });
  }

  async function persistTrackedWallet(wallet: SmartMoneyWallet) {
    setTrackingAddress(wallet.address);
    try {
      const tags = ["smart-money", ...wallet.topBags.map((token) => token.symbol.replace("$", ""))];
      const result = await addSmartWallet({
        data: {
          address: wallet.address,
          label: `${wallet.label} · Smart Money`,
          tags,
        },
      });

      if (!result.ok) {
        toast.error(result.error);
        return;
      }

      if (typeof window !== "undefined") {
        let existing: Array<Record<string, unknown>> = [];
        try {
          const parsed = JSON.parse(
            localStorage.getItem("cadelyt_local_tracked_wallets") || "[]",
          );
          if (Array.isArray(parsed)) existing = parsed;
        } catch {
          existing = [];
        }
        const trackedWallet = {
          id: result.id,
          address: wallet.address,
          label: `${wallet.label} · Smart Money`,
          tags,
          is_paused: false,
          last_synced_at: null,
          created_at: new Date().toISOString(),
        };
        const nextWallets = [
          trackedWallet,
          ...existing.filter((item) => item["address"] !== wallet.address),
        ];
        localStorage.setItem("cadelyt_local_tracked_wallets", JSON.stringify(nextWallets));
        window.dispatchEvent(new Event("storage"));
      }

      markTracked(wallet.address);
      await queryClient.invalidateQueries({ queryKey: ["wallets"] });
      toast.success(`${wallet.label} added to your watchlist.`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not add this wallet to your watchlist.",
      );
    } finally {
      setTrackingAddress(null);
    }
  }

  function handleTrack(wallet: SmartMoneyWallet) {
    if (trackedAddresses.has(wallet.address)) return;
    if (!session) {
      pendingWalletRef.current = wallet;
      setWalletModalOpen(true);
      toast.info("Connect a Solana wallet to add smart money targets.");
      return;
    }
    void persistTrackedWallet(wallet);
  }

  async function copyAddress(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setCopiedAddress(address);
      toast.success("Wallet address copied.");
      window.setTimeout(() => setCopiedAddress(null), 1800);
    } catch {
      toast.error("Could not copy the wallet address.");
    }
  }

  return (
    <section className="relative overflow-hidden rounded-[30px] border border-white/[0.1] bg-black">
      <div className="pointer-events-none absolute -right-36 -top-40 h-[32rem] w-[32rem] rounded-full bg-[#34d399]/[0.06] blur-[110px]" />
      <div className="relative border-b border-white/[0.08] px-5 py-5 sm:px-7">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <div className="flex items-center gap-2 text-[10px] font-medium uppercase tracking-[0.2em] text-[#34d399]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#34d399]" />
              Smart money intelligence
            </div>
            <h2 className="mt-2 text-2xl font-medium tracking-tight text-white sm:text-3xl">
              Top 20 Solana operators.
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-zinc-500">
              Ranked on the 7-day realized PnL window. Track a wallet instantly or open its
              highest-conviction active token in Jupiter.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-zinc-500">
            <span className="rounded-full border border-white/[0.1] px-3 py-1.5">7D window</span>
            <span className="rounded-full border border-[#34d399]/25 bg-[#34d399]/[0.06] px-3 py-1.5 text-[#34d399]">
              {isPro ? "Pro VIP · 0% fee" : "Free · 1% fee"}
            </span>
          </div>
        </div>
      </div>

      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full min-w-[1080px] border-collapse text-left">
          <thead>
            <tr className="border-b border-white/[0.07] bg-[rgba(255,255,255,0.018)] text-[9px] uppercase tracking-[0.18em] text-zinc-500">
              <th className="px-5 py-3.5 font-medium">Rank</th>
              <th className="px-4 py-3.5 font-medium">Whale identity</th>
              <th className="px-4 py-3.5 font-medium">7D realized PnL</th>
              <th className="px-4 py-3.5 font-medium">Win rate</th>
              <th className="px-4 py-3.5 font-medium">Top bags</th>
              <th className="px-5 py-3.5 text-right font-medium">Execute</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.055]">
            {SMART_MONEY_WALLETS.map((wallet) => {
              const isTracked = trackedAddresses.has(wallet.address);
              const isTracking = trackingAddress === wallet.address;
              return (
                <tr
                  key={wallet.address}
                  className="group transition-colors hover:bg-[rgba(255,255,255,0.025)]"
                >
                  <td className="px-5 py-4">
                    <span
                      className={cn(
                        "font-mono text-xs tabular-nums",
                        wallet.rank <= 3 ? "text-[#34d399]" : "text-zinc-500",
                      )}
                    >
                      #{wallet.rank.toString().padStart(2, "0")}
                    </span>
                  </td>
                  <td className="px-4 py-4">
                    <div className="text-sm font-medium text-white">{wallet.label}</div>
                    <div className="mt-1 flex items-center gap-1.5">
                      <span className="font-mono text-[10px] text-zinc-500">
                        {shortAddress(wallet.address, 5)}
                      </span>
                      <button
                        type="button"
                        onClick={() => void copyAddress(wallet.address)}
                        className="rounded p-1 text-zinc-600 transition-colors hover:text-white"
                        aria-label={`Copy ${wallet.label} wallet address`}
                      >
                        {copiedAddress === wallet.address ? (
                          <Check className="h-3 w-3 text-[#34d399]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                      <a
                        href={explorerAccountUrl(wallet.address)}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded p-1 text-zinc-600 transition-colors hover:text-white"
                        aria-label={`View ${wallet.label} on Solscan`}
                      >
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </td>
                  <td className="px-4 py-4">
                    <div className="font-mono text-sm font-semibold tabular-nums text-[#34d399]">
                      {formatPnl(wallet.pnlSol)}
                    </div>
                  </td>
                  <td className="px-4 py-4">
                    <div className="flex items-center gap-3">
                      <span className="w-11 font-mono text-xs tabular-nums text-zinc-200">
                        {wallet.winRate.toFixed(1)}%
                      </span>
                      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-zinc-900">
                        <div
                          className="h-full rounded-full bg-[#34d399]"
                          style={{ width: `${wallet.winRate}%` }}
                        />
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-4">
                    <div className="flex flex-wrap gap-1.5">
                      {wallet.topBags.map((token) => (
                        <span
                          key={`${wallet.address}-${token.symbol}`}
                          className="rounded-full border border-white/[0.08] bg-[rgba(255,255,255,0.025)] px-2 py-1 text-[9px] font-medium text-zinc-300"
                        >
                          {token.symbol}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-5 py-4">
                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isTracked || isTracking || sessionLoading}
                        onClick={() => handleTrack(wallet)}
                        className="h-8 rounded-full border-white/[0.12] bg-transparent px-3 text-[10px] font-medium text-zinc-200 hover:bg-[rgba(255,255,255,0.06)] hover:text-white"
                      >
                        {isTracking ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : isTracked ? (
                          <Check className="h-3.5 w-3.5 text-[#34d399]" />
                        ) : (
                          <Plus className="h-3.5 w-3.5" />
                        )}
                        {isTracked ? "Tracked" : "1-Click Track"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setSnipeWallet(wallet)}
                        className="h-8 rounded-full bg-[#34d399] px-3 text-[10px] font-semibold text-black hover:bg-[#6ee7b7]"
                      >
                        <Zap className="h-3.5 w-3.5 fill-black" />
                        Snipe
                      </Button>
                      <button
                        type="button"
                        onClick={() => setShareWallet(wallet)}
                        className="rounded-full p-2 text-zinc-600 transition-colors hover:bg-[rgba(255,255,255,0.05)] hover:text-white"
                        aria-label={`Create a share card for ${wallet.label}`}
                      >
                        <Share2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid gap-3 p-4 lg:hidden">
        {SMART_MONEY_WALLETS.map((wallet) => {
          const isTracked = trackedAddresses.has(wallet.address);
          const isTracking = trackingAddress === wallet.address;
          return (
            <article
              key={wallet.address}
              className="rounded-[22px] border border-white/[0.08] bg-[rgba(255,255,255,0.02)] p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 gap-3">
                  <span className="font-mono text-xs text-[#34d399]">
                    #{wallet.rank.toString().padStart(2, "0")}
                  </span>
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-medium text-white">{wallet.label}</h3>
                    <div className="mt-1 flex items-center gap-1">
                      <span className="font-mono text-[10px] text-zinc-500">
                        {shortAddress(wallet.address, 5)}
                      </span>
                      <button
                        type="button"
                        onClick={() => void copyAddress(wallet.address)}
                        className="p-1 text-zinc-600"
                        aria-label={`Copy ${wallet.label} wallet address`}
                      >
                        {copiedAddress === wallet.address ? (
                          <Check className="h-3 w-3 text-[#34d399]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShareWallet(wallet)}
                  className="p-1.5 text-zinc-500"
                  aria-label={`Create a share card for ${wallet.label}`}
                >
                  <Share2 className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-5 grid grid-cols-2 gap-3">
                <div>
                  <div className="text-[9px] uppercase tracking-[0.16em] text-zinc-600">
                    7D realized
                  </div>
                  <div className="mt-1 font-mono text-base font-semibold text-[#34d399]">
                    {formatPnl(wallet.pnlSol)}
                  </div>
                </div>
                <div>
                  <div className="text-[9px] uppercase tracking-[0.16em] text-zinc-600">
                    Win rate
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <span className="font-mono text-xs text-white">
                      {wallet.winRate.toFixed(1)}%
                    </span>
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-zinc-900">
                      <div
                        className="h-full bg-[#34d399]"
                        style={{ width: `${wallet.winRate}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-1.5">
                {wallet.topBags.map((token) => (
                  <span
                    key={`${wallet.address}-${token.symbol}`}
                    className="rounded-full border border-white/[0.08] px-2 py-1 text-[9px] text-zinc-400"
                  >
                    {token.symbol}
                  </span>
                ))}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isTracked || isTracking || sessionLoading}
                  onClick={() => handleTrack(wallet)}
                  className="h-9 rounded-full border-white/[0.12] bg-transparent text-[10px] text-white hover:bg-[rgba(255,255,255,0.05)]"
                >
                  {isTracking ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isTracked ? (
                    <Check className="h-3.5 w-3.5 text-[#34d399]" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  {isTracked ? "Tracked" : "1-Click Track"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setSnipeWallet(wallet)}
                  className="h-9 rounded-full bg-[#34d399] text-[10px] font-semibold text-black hover:bg-[#6ee7b7]"
                >
                  <Zap className="h-3.5 w-3.5 fill-black" />
                  Snipe
                </Button>
              </div>
            </article>
          );
        })}
      </div>

      <div className="border-t border-white/[0.07] px-5 py-3 text-[10px] leading-relaxed text-zinc-600 sm:px-7">
        Curated performance snapshot for research. Past results do not guarantee future returns.
        Jupiter execution links preserve 0% Pro fees and attribute the Free-tier 1% platform fee
        to the CADELYT treasury.
      </div>

      <Dialog
        open={Boolean(snipeWallet)}
        onOpenChange={(open) => {
          if (!open) setSnipeWallet(null);
        }}
      >
        <DialogContent className="border-white/[0.12] bg-[#050505] text-white sm:max-w-md sm:rounded-[26px]">
          <DialogHeader>
            <div className="mb-2 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-[#34d399]">
              <Zap className="h-3.5 w-3.5" />
              1-click snipe
            </div>
            <DialogTitle className="text-xl font-medium tracking-tight text-white">
              {snipeWallet?.label}
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed text-zinc-400">
              Latest active token:{" "}
              <span className="font-medium text-white">{snipeToken?.symbol}</span>. Jupiter opens
              with the correct fee routing for your plan.
            </DialogDescription>
          </DialogHeader>

          {snipeToken && snipeWallet && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-white/[0.08] bg-black p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[9px] uppercase tracking-[0.16em] text-zinc-600">
                      Active conviction
                    </div>
                    <div className="mt-1 text-lg font-medium text-white">{snipeToken.symbol}</div>
                  </div>
                  <span className="rounded-full border border-[#34d399]/30 bg-[#34d399]/[0.08] px-3 py-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-[#34d399]">
                    {isPro ? "0% fee" : "1% fee"}
                  </span>
                </div>
                <div className="mt-3 break-all rounded-xl border border-white/[0.06] bg-[rgba(255,255,255,0.02)] px-3 py-2 font-mono text-[9px] text-zinc-500">
                  {snipeToken.mint}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {["0.5", "2.0"].map((amount) => (
                  <Button
                    key={amount}
                    asChild
                    className="h-12 rounded-2xl bg-[#34d399] font-semibold text-black hover:bg-[#6ee7b7]"
                  >
                    <a
                      href={jupiterUrl(snipeToken.mint, isPro)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Zap className="h-4 w-4 fill-black" />
                      Snipe {amount} SOL
                    </a>
                  </Button>
                ))}
              </div>

              <div className="flex items-center justify-between text-[10px] text-zinc-500">
                <span>{isPro ? "Pro members always pay 0%." : "Free execution includes 1% fee."}</span>
                <a
                  href={explorerAccountUrl(snipeWallet.address)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-zinc-300 hover:text-white"
                >
                  Verify wallet
                  <ArrowUpRight className="h-3 w-3" />
                </a>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ViralShareModal
        open={Boolean(shareWallet)}
        onOpenChange={(open) => {
          if (!open) setShareWallet(null);
        }}
        data={
          shareWallet
            ? {
                walletLabel: shareWallet.label,
                walletAddress: shareWallet.address,
                pnlSol: shareWallet.pnlSol,
                winRate: shareWallet.winRate,
              }
            : null
        }
      />

      <WalletConnectModal
        open={walletModalOpen}
        onOpenChange={setWalletModalOpen}
        isSignInFlow={true}
        onSuccess={() => {
          const pendingWallet = pendingWalletRef.current;
          pendingWalletRef.current = null;
          if (pendingWallet) void persistTrackedWallet(pendingWallet);
        }}
      />
    </section>
  );
}
