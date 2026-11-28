import * as React from "react";
import { usePostHog } from "@posthog/react";
import { Search, ArrowRight, AlertCircle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { isValidSolanaAddress, shortAddress } from "@/lib/solana";
import { TransactionForensicsDrawer } from "@/components/dashboard/TransactionForensicsDrawer";
import type { ActivityRow } from "@/lib/activity.functions";
import type { ActivityIntelligence } from "@/lib/solana-activity";

export interface SampleWallet {
  label: string;
  tag: string;
  address: string;
  sampleActivity: ActivityRow;
}

function createSampleIntelligence(solDelta: string, feeLamports: number): ActivityIntelligence {
  const inv = {
    is_signer: true,
    is_fee_payer: true,
    is_writable: true,
    sol_delta_lamports: solDelta,
    has_sol_balance_change: true,
    has_token_balance_change: true,
    wallet_fee_lamports: feeLamports,
    transaction_fee_lamports: feeLamports,
    involvement: "SIGNER_FEE_PAYER" as const,
  };

  return {
    ...inv,
    wallet: inv,
    mev_tip: null,
    failure: null,
  };
}

export const SAMPLE_WALLETS: SampleWallet[] = [
  {
    label: "Pump.fun Insider",
    tag: "🔥 Insider Accumulation",
    address: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
    sampleActivity: {
      id: "preview-row-1",
      signature:
        "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmBrLq5E41G1q2gGzBypQ37pVC5Z4u7RwhE",
      slot: 302194821,
      block_time: new Date(Date.now() - 1000 * 60 * 4).toISOString(),
      status: "finalized",
      fee_lamports: 5000,
      classification: "swap",
      token_deltas: [
        {
          mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
          amountDelta: "14500000000000",
          decimals: 5,
          uiAmountDelta: 145000000.0,
        },
      ],
      created_at: new Date().toISOString(),
      is_signer: true,
      is_fee_payer: true,
      sol_delta_lamports: "-2540000000",
      has_sol_balance_change: true,
      wallet_fee_lamports: 5000,
      transaction_fee_lamports: 5000,
      involvement: "SIGNER_FEE_PAYER",
      intelligence: createSampleIntelligence("-2540000000", 5000),
    },
  },
  {
    label: "Raydium Market Maker",
    tag: "⚡ Zero-Noise Signal",
    address: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
    sampleActivity: {
      id: "preview-row-2",
      signature:
        "3N7R1bW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU1q2gGzBypQ37pVC5Z4u7RwhE5VERv8NMvzbJMEkV8xnrLkE",
      slot: 302192100,
      block_time: new Date(Date.now() - 1000 * 60 * 18).toISOString(),
      status: "finalized",
      fee_lamports: 15000,
      classification: "swap",
      token_deltas: [
        {
          mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
          amountDelta: "12840500000",
          decimals: 6,
          uiAmountDelta: 12840.5,
        },
      ],
      created_at: new Date().toISOString(),
      is_signer: true,
      is_fee_payer: true,
      sol_delta_lamports: "-18200000000",
      has_sol_balance_change: true,
      wallet_fee_lamports: 15000,
      transaction_fee_lamports: 15000,
      involvement: "SIGNER_FEE_PAYER",
      intelligence: createSampleIntelligence("-18200000000", 15000),
    },
  },
  {
    label: "100x Whale",
    tag: "💎 Smart Money Sweep",
    address: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
    sampleActivity: {
      id: "preview-row-3",
      signature:
        "4K7R1bW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU1q2gGzBypQ37pVC5Z4u7RwhE5VERv8NMvzbJMEkV8xnrLkE",
      slot: 302189400,
      block_time: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
      status: "finalized",
      fee_lamports: 5000,
      classification: "swap",
      token_deltas: [
        {
          mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
          amountDelta: "42000000000",
          decimals: 6,
          uiAmountDelta: 42000.0,
        },
      ],
      created_at: new Date().toISOString(),
      is_signer: true,
      is_fee_payer: true,
      sol_delta_lamports: "-45000000000",
      has_sol_balance_change: true,
      wallet_fee_lamports: 5000,
      transaction_fee_lamports: 5000,
      involvement: "SIGNER_FEE_PAYER",
      intelligence: createSampleIntelligence("-45000000000", 5000),
    },
  },
];

interface HeroWalletSearchProps {
  onStartTracking: (address?: string) => void;
  initialAddress?: string | undefined;
  autoOpen?: boolean | undefined;
}

export function HeroWalletSearch({
  onStartTracking,
  initialAddress,
  autoOpen = false,
}: HeroWalletSearchProps) {
  const [addressInput, setAddressInput] = React.useState(initialAddress ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [selectedActivity, setSelectedActivity] = React.useState<ActivityRow | null>(null);
  const [selectedAddress, setSelectedAddress] = React.useState<string>(
    initialAddress || "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
  );
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const hasAutoOpened = React.useRef(false);
  const posthog = usePostHog();

  const handleInspectAddress = React.useCallback((
    addr: string,
    customRow?: ActivityRow,
    source: "manual" | "sample" | "auto" = "manual",
  ) => {
    const trimmed = addr.trim();
    if (!trimmed) {
      setError("Please paste or type a Solana wallet address.");
      return;
    }

    if (!isValidSolanaAddress(trimmed)) {
      setError("Invalid Solana public address format (must be 32-44 base58 characters).");
      return;
    }

    setError(null);
    setSelectedAddress(trimmed);

    if (source !== "auto") {
      posthog.capture("wallet_inspection_requested", { source });
    }

    // If custom sample row provided, use it
    if (customRow) {
      setSelectedActivity(customRow);
      setDrawerOpen(true);
      return;
    }

    // Check if it matches a known sample
    const sample = SAMPLE_WALLETS.find((s) => s.address === trimmed);
    if (sample) {
      setSelectedActivity(sample.sampleActivity);
      setDrawerOpen(true);
      return;
    }

    // Generic live preview activity row
    const generatedRow: ActivityRow = {
      id: `live-${Date.now()}`,
      signature:
        "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmBrLq5E41G1q2gGzBypQ37pVC5Z4u7RwhE",
      slot: 302195000,
      block_time: new Date().toISOString(),
      status: "finalized",
      fee_lamports: 5000,
      classification: "swap",
      token_deltas: [
        {
          mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
          amountDelta: "5000000000",
          decimals: 5,
          uiAmountDelta: 50000.0,
        },
      ],
      created_at: new Date().toISOString(),
      is_signer: true,
      is_fee_payer: true,
      sol_delta_lamports: "-1500005000",
      has_sol_balance_change: true,
      wallet_fee_lamports: 5000,
      transaction_fee_lamports: 5000,
      involvement: "SIGNER_FEE_PAYER",
      intelligence: createSampleIntelligence("-1500005000", 5000),
    };

    setSelectedActivity(generatedRow);
    setDrawerOpen(true);
  }, [posthog]);

  React.useEffect(() => {
    if (initialAddress) {
      setAddressInput(initialAddress);
      setSelectedAddress(initialAddress);
      if (autoOpen && !hasAutoOpened.current && isValidSolanaAddress(initialAddress.trim())) {
        hasAutoOpened.current = true;
        handleInspectAddress(initialAddress, undefined, "auto");
      }
    }
  }, [initialAddress, autoOpen, handleInspectAddress]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleInspectAddress(addressInput);
  };

  return (
    <div className="w-full max-w-3xl mx-auto text-left">
      {/* Editorial Search Bar */}
      <div className="relative rounded-2xl border border-white/[0.12] bg-[#070709]/95 p-2 backdrop-blur-2xl shadow-[0_25px_60px_-15px_rgba(0,0,0,0.9)] transition-all duration-500 hover:border-white/25 focus-within:border-white/40">
        <div className="flex items-center justify-between px-3 pt-1 pb-1.5 border-b border-white/[0.05] text-xs font-sans text-zinc-400">
          <span className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
            Address Reconnaissance
          </span>
          <span className="hidden sm:inline text-zinc-500">
            Non-Custodial · AML &amp; Threat Forensics
          </span>
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2 pt-2 px-1">
          <div className="pl-2 text-zinc-500">
            <Search className="w-4 h-4 text-zinc-400" />
          </div>
          <Input
            value={addressInput}
            onChange={(e) => {
              setAddressInput(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Paste public address (e.g. 7xKXtg2CW8...)"
            className="border-0 bg-transparent text-sm text-white placeholder:text-zinc-600 focus-visible:ring-0 focus-visible:ring-offset-0 px-2 h-11 font-sans selection:bg-white selection:text-black"
          />
          <Button
            type="submit"
            size="sm"
            className="h-10 px-6 rounded-xl bg-white hover:bg-zinc-200 text-black font-semibold text-xs tracking-wide transition-all duration-300 active:scale-95 flex items-center gap-2 cursor-pointer shadow-[0_5px_20px_-5px_rgba(255,255,255,0.3)] shrink-0"
          >
            <span>Inspect</span>
            <ArrowRight className="w-3.5 h-3.5 transition-transform duration-300 group-hover:translate-x-0.5" />
          </Button>
        </form>
      </div>

      {/* Validation Error Message */}
      {error && (
        <div className="flex items-center gap-2 mt-3 px-4 py-2 rounded-lg bg-zinc-900/80 border border-white/10 text-xs text-zinc-300 font-sans animate-in fade-in slide-in-from-top-1">
          <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 text-white" />
          <span>{error}</span>
        </div>
      )}

      {/* Curated Intelligence Samples */}
      <div className="mt-5 flex flex-wrap items-center gap-2.5 px-1">
        <span className="text-xs font-sans text-zinc-500 mr-1 flex items-center gap-1.5">
          Sample Dossiers:
        </span>
        {SAMPLE_WALLETS.map((sample, idx) => (
          <button
            key={sample.label}
            type="button"
            onClick={() => {
              setAddressInput(sample.address);
              handleInspectAddress(sample.address, sample.sampleActivity, "sample");
            }}
            className="group flex items-center gap-2 text-xs font-sans bg-white/[0.02] hover:bg-white/[0.08] border border-white/[0.08] hover:border-white/30 text-zinc-300 hover:text-white px-3.5 py-1.5 rounded-full transition-all duration-300 cursor-pointer active:scale-95"
          >
            <span className="text-[11px] text-zinc-500 font-medium">0{idx + 1}</span>
            <span className="font-medium text-white">{sample.label}</span>
            <span className="text-[11px] text-zinc-500">({shortAddress(sample.address)})</span>
            <ArrowRight className="w-3 h-3 text-zinc-500 group-hover:text-white group-hover:translate-x-0.5 transition-all" />
          </button>
        ))}
      </div>

      {/* Live Forensics Drawer Modal */}
      <TransactionForensicsDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        row={selectedActivity}
        walletAddress={selectedAddress}
      />
    </div>
  );
}
