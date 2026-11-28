import type { SolanaRpcError } from "./solana-rpc.server";
import type {
  ActivityIntelligence,
  MevTip,
  TokenDelta,
  TokenMetadataStatus,
  WalletInvolvementType,
} from "./solana-activity";

export type ActivityRow = {
  id: string;
  signature: string;
  slot: number | null;
  block_time: string | null;
  status: string;
  fee_lamports: number | null;
  classification: string;
  token_deltas: TokenDelta[];
  created_at: string;
  involvement?: WalletInvolvementType;
  is_signer?: boolean;
  is_fee_payer?: boolean;
  is_writable?: boolean;
  sol_delta_lamports?: string | null;
  has_sol_balance_change?: boolean;
  token_metadata_status?: TokenMetadataStatus | null;
  wallet_fee_lamports?: number | null;
  transaction_fee_lamports?: number | null;
  failure_message?: string | null;
  failure_program_id?: string | null;
  failure_instruction_index?: number | null;
  mev_tip?: MevTip | null;
  aml?: import("./aml-sanctions").AmlTransactionRisk | null;
  intelligence?: ActivityIntelligence | null;
};

export type SyncResult =
  | {
      ok: true;
      inserted: number;
      duplicates: number;
      unavailable: number;
      reused?: number;
      partial: boolean;
      backfill_incomplete?: boolean;
      checkpoint_saved: boolean;
      inserted_activity_ids: string[];
      last_synced_at: string;
      configured: true;
    }
  | { ok: false; error: string; code: SolanaRpcError["kind"] | "not_found" | "unknown" };

export const SYNC_LIMIT_MAX = 25;

export function clampLimit(requested: number | undefined): number {
  return Math.max(1, Math.min(requested ?? SYNC_LIMIT_MAX, SYNC_LIMIT_MAX));
}

export const CHECKPOINT_SAVE_FAILED_MESSAGE =
  "New activity was saved, but the sync checkpoint could not be updated. Refresh again to retry.";

export type CheckpointWrite = { checkpoint_signature: string } | null;

export function planCheckpointWrite(
  checkpointToStore: string | null,
  opts: { stoppedEarly: boolean; partial: boolean },
): CheckpointWrite {
  if (opts.stoppedEarly || opts.partial) return null;
  if (checkpointToStore === null) return null;
  return { checkpoint_signature: checkpointToStore };
}

export type TokenDeltasEnvelope = {
  deltas: unknown;
  intelligence?: ActivityIntelligence | null;
};

function parseTokenDeltas(value: unknown): TokenDelta[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (
      typeof row["mint"] !== "string" ||
      typeof row["amountDelta"] !== "string" ||
      typeof row["decimals"] !== "number" ||
      !(row["uiAmountDelta"] === null || typeof row["uiAmountDelta"] === "number")
    ) {
      return [];
    }
    return [
      {
        mint: row["mint"],
        amountDelta: row["amountDelta"],
        decimals: row["decimals"],
        uiAmountDelta: row["uiAmountDelta"],
      },
    ];
  });
}

export function unpackTokenDeltasAndIntelligence(raw: unknown): {
  token_deltas: TokenDelta[];
  intelligence: ActivityIntelligence | null;
} {
  if (Array.isArray(raw)) {
    return { token_deltas: parseTokenDeltas(raw), intelligence: null };
  }
  if (raw && typeof raw === "object" && "deltas" in raw) {
    const envelope = raw as TokenDeltasEnvelope;
    return {
      token_deltas: parseTokenDeltas(envelope.deltas),
      intelligence: envelope.intelligence ?? null,
    };
  }
  return { token_deltas: [], intelligence: null };
}

export function isLocalDevMockEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (
    env["NODE_ENV"] === "production" ||
    env["VERCEL_ENV"] === "production" ||
    env["CF_PAGES"] === "1"
  ) {
    return false;
  }
  return env["LOCAL_DEV_MOCK_ACTIVITY"] === "true";
}

export const MOCK_ACTIVITY_NOTICE =
  "DEMO / MOCK MODE: wallet_activity table is not deployed on this backend. Displaying synthetic local demo data.";
export const MOCK_SYNC_NOTICE =
  "DEMO / MOCK MODE: wallet_activity table is not deployed on this backend. Sync simulated without database writes.";

export function getMockActivityRows(walletId: string): ActivityRow[] {
  return [
    {
      id: "mock-activity-demo-1",
      signature:
        "5VERv8NMvzbJMEdV8xnrLkEaWR42zErnGpnLzQqBQEdF7n1gW4wY4gCkaXq6BfWjW1x6qJtC8w1y4XvVz1W2a3b",
      slot: 250000001,
      block_time: new Date(Date.now() - 3600 * 1000).toISOString(),
      status: "success",
      fee_lamports: 5000,
      classification: "swap",
      token_deltas: [
        {
          mint: "So11111111111111111111111111111111111111112",
          amountDelta: "-500000000",
          decimals: 9,
          uiAmountDelta: -0.5,
        },
      ],
      created_at: new Date().toISOString(),
    },
    {
      id: "mock-activity-demo-2",
      signature:
        "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofMMWmVrzpTxVo3Z37wVopCW3Wj16qJtC8w1y4XvVz1W2a3c",
      slot: 249999500,
      block_time: new Date(Date.now() - 7200 * 1000).toISOString(),
      status: "success",
      fee_lamports: 5000,
      classification: "transfer",
      token_deltas: [],
      created_at: new Date().toISOString(),
    },
  ];
}

export type ListResult =
  | { ok: true; rows: ActivityRow[]; truncated: boolean; is_mock?: boolean; notice?: string }
  | { ok: false; error: string };

export const ACTIVITY_TABLE = "wallet_activity" as const;

export const ACTIVITY_LIST_COLUMNS = [
  "id",
  "signature",
  "slot",
  "block_time",
  "status",
  "fee_lamports",
  "classification",
  "token_deltas",
  "created_at",
] as const;

export const ACTIVITY_LIST_SELECT =
  "id, signature, slot, block_time, status, fee_lamports, classification, token_deltas, created_at";

export type ActivityNoiseRiskSummary = {
  total: number;
  cleanSignalsCount: number;
  observedOnlyCount: number;
  dustingCount: number;
  amlFlaggedCount: number;
};

export function isCleanTrackingSignal(row: ActivityRow): boolean {
  const involvement = row.involvement ?? row.intelligence?.involvement;
  if (involvement === "OBSERVED_ONLY") return false;
  const aml = row.aml ?? row.intelligence?.aml;
  if (aml?.signals?.some((signal) => signal.code === "DUSTING_INBOUND_MICRO_SOL")) {
    return false;
  }
  return true;
}

export function summarizeActivityNoiseAndRisk(
  rows: readonly ActivityRow[],
): ActivityNoiseRiskSummary {
  let observedOnlyCount = 0;
  let dustingCount = 0;
  let amlFlaggedCount = 0;
  let cleanSignalsCount = 0;

  for (const row of rows) {
    const involvement = row.involvement ?? row.intelligence?.involvement;
    const aml = row.aml ?? row.intelligence?.aml;
    const isObserved = involvement === "OBSERVED_ONLY";
    const isDust = Boolean(
      aml?.signals?.some((signal) => signal.code === "DUSTING_INBOUND_MICRO_SOL"),
    );

    if (isObserved) observedOnlyCount += 1;
    if (isDust) dustingCount += 1;
    if (aml && aml.score >= 15) amlFlaggedCount += 1;
    if (!isObserved && !isDust) cleanSignalsCount += 1;
  }

  return {
    total: rows.length,
    cleanSignalsCount,
    observedOnlyCount,
    dustingCount,
    amlFlaggedCount,
  };
}
