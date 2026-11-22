import * as React from "react";
import { Search, Sparkles, ArrowRight, Zap, AlertCircle } from "lucide-react";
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
      signature: "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmBrLq5E41G1q2gGzBypQ37pVC5Z4u7RwhE",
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
    label: "Raydium Sniper",
    tag: "⚡ Block 0 Sniper",
    address: "3mNp81h5QZ87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
    sampleActivity: {
      id: "preview-row-2",
      signature: "3N7R1bW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU1q2gGzBypQ37pVC5Z4u7RwhE5VERv8NMvzbJMEkV8xnrLkE",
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
    address: "Gq8vW1h5QZ87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
    sampleActivity: {
      id: "preview-row-3",
      signature: "4K7R1bW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU1q2gGzBypQ37pVC5Z4u7RwhE5VERv8NMvzbJMEkV8xnrLkE",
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
}

export function HeroWalletSearch({ onStartTracking }: HeroWalletSearchProps) {
  const [addressInput, setAddressInput] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [selectedActivity, setSelectedActivity] = React.useState<ActivityRow | null>(null);
  const [selectedAddress, setSelectedAddress] = React.useState<string>("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU");
  const [drawerOpen, setDrawerOpen] = React.useState(false);

  const handleInspectAddress = (addr: string, customRow?: ActivityRow) => {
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
      signature: "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmBrLq5E41G1q2gGzBypQ37pVC5Z4u7RwhE",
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
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleInspectAddress(addressInput);
  };

  return (
    <div className="w-full max-w-2xl mx-auto mt-8 text-left">
      {/* Search Input Container */}
      <form onSubmit={handleSubmit} className="relative group">
        <div className="relative flex items-center bg-zinc-950/80 backdrop-blur-xl border border-zinc-800/80 rounded-2xl p-1.5 shadow-2xl transition-all duration-300 focus-within:border-emerald-500/50 focus-within:ring-2 focus-within:ring-emerald-500/20">
          <div className="pl-3.5 pr-2 text-zinc-500">
            <Search className="w-5 h-5 transition-colors group-focus-within:text-emerald-400" />
          </div>
          <Input
            value={addressInput}
            onChange={(e) => {
              setAddressInput(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Paste any Solana wallet (e.g. 7xKX... or pump.fun insider)"
            className="border-0 bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus-visible:ring-0 focus-visible:ring-offset-0 px-2 h-11"
          />
          <Button
            type="submit"
            size="sm"
            className="bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-medium px-4 h-10 rounded-xl transition-all shadow-md hover:shadow-emerald-500/20 active:scale-95 flex items-center gap-1.5"
          >
            <span>Inspect</span>
            <Zap className="w-3.5 h-3.5 fill-current" />
          </Button>
        </div>
      </form>

      {/* Validation Error Message */}
      {error && (
        <div className="flex items-center gap-1.5 mt-2.5 px-3 text-xs text-rose-400 animate-in fade-in slide-in-from-top-1">
          <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Quick Sample Chips */}
      <div className="flex flex-wrap items-center gap-2 mt-4 px-1 justify-center sm:justify-start">
        <span className="text-[11px] font-medium text-zinc-400 uppercase tracking-wider flex items-center gap-1 mr-1">
          <Sparkles className="w-3 h-3 text-emerald-400" />
          Try Live Sample:
        </span>
        {SAMPLE_WALLETS.map((sample) => (
          <button
            key={sample.label}
            type="button"
            onClick={() => {
              setAddressInput(sample.address);
              handleInspectAddress(sample.address, sample.sampleActivity);
            }}
            className="group flex items-center gap-1.5 text-xs bg-zinc-900/60 hover:bg-zinc-800/80 border border-zinc-800 hover:border-zinc-700 text-zinc-300 hover:text-white px-2.5 py-1 rounded-full transition-all duration-200 active:scale-95"
          >
            <span className="text-zinc-300 font-medium">{sample.label}</span>
            <span className="text-[10px] text-zinc-400 font-mono">({shortAddress(sample.address)})</span>
            <ArrowRight className="w-2.5 h-2.5 opacity-0 -ml-1 group-hover:opacity-100 group-hover:ml-0 transition-all text-emerald-400" />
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
