import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { listWalletActivityHandler, syncWalletActivityHandler } from "./activity.server";

export {
  ACTIVITY_LIST_COLUMNS,
  ACTIVITY_LIST_SELECT,
  ACTIVITY_TABLE,
  CHECKPOINT_SAVE_FAILED_MESSAGE,
  MOCK_ACTIVITY_NOTICE,
  MOCK_SYNC_NOTICE,
  SYNC_LIMIT_MAX,
  clampLimit,
  getMockActivityRows,
  isCleanTrackingSignal,
  isLocalDevMockEnabled,
  planCheckpointWrite,
  summarizeActivityNoiseAndRisk,
  unpackTokenDeltasAndIntelligence,
  type ActivityNoiseRiskSummary,
  type ActivityRow,
  type CheckpointWrite,
  type ListResult,
  type SyncResult,
  type TokenDeltasEnvelope,
} from "./activity.types";

const syncSchema = z.object({
  walletId: z.string().min(1),
  address: z.string().optional(),
  limit: z.number().int().min(1).max(25).optional(),
});

const listSchema = z.object({
  walletId: z.string().min(1),
  address: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export const syncWalletActivity = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => syncSchema.parse(data))
  .handler((args) => syncWalletActivityHandler(args));

export const listWalletActivity = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => listSchema.parse(data))
  .handler((args) => listWalletActivityHandler(args));
