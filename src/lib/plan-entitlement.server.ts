/**
 * CADELYT — server-side plan lookup for the alert pipeline.
 *
 * The Telegram alert outbox decides which paid lines a message may contain, so
 * it needs the recipient's tier on every batch. That lookup is:
 *  - cached for 60s per user (an alert burst costs one query),
 *  - FAIL CLOSED: any absence/error resolves to the Free feature set, so a
 *    database hiccup can never hand a paid line to a non-paying account.
 *
 * Server-only: reads the service-role Supabase client.
 */

import { FREE_PLAN_FEATURES, resolvePlanAccess, type PlanAccess, type PlanFeatures } from "./plans";

const CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 1_000;

type PlanError = { code?: string | null; message?: string | null } | null;

type PlanClient = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: unknown,
      ) => {
        maybeSingle: () => PromiseLike<{
          data: Record<string, unknown> | null;
          error: PlanError;
        }>;
      };
    };
  };
};

const cache = new Map<string, { value: PlanFeatures; expiresAt: number }>();

/** Test seam: clears the process-local plan cache. */
export function resetPlanFeatureCache(): void {
  cache.clear();
}

async function resolveClient(client?: PlanClient | null): Promise<PlanClient | null> {
  if (client !== undefined) return client;
  if (typeof process === "undefined") return null;
  const url = process.env["SUPABASE_URL"]?.trim();
  const key =
    process.env["SUPABASE_SECRET_KEY"]?.trim() || process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim();
  if (!url || !key) return null;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return supabaseAdmin as unknown as PlanClient;
  } catch {
    return null;
  }
}

export type PlanAccessOptions = {
  client?: PlanClient | null;
  nowMs?: number;
  skipCache?: boolean;
};

/**
 * Full access record for one user (tier, wallet limit, feature flags).
 * Always resolves: unknown users and lookup failures are Free.
 */
export async function resolveUserPlanAccess(
  userId: string,
  options: PlanAccessOptions = {},
): Promise<PlanAccess> {
  const clean = typeof userId === "string" ? userId.trim() : "";
  const now = new Date(options.nowMs ?? Date.now());
  if (!clean) return resolvePlanAccess(null, now);

  const client = await resolveClient(options.client);
  if (!client) return resolvePlanAccess(null, now);

  try {
    const { data, error } = await client
      .from("subscriptions")
      .select("plan_id, status, current_period_end")
      .eq("user_id", clean)
      .maybeSingle();
    if (error || !data) return resolvePlanAccess(null, now);
    return resolvePlanAccess(
      {
        plan_id: typeof data["plan_id"] === "string" ? data["plan_id"] : null,
        status: typeof data["status"] === "string" ? data["status"] : null,
        current_period_end:
          typeof data["current_period_end"] === "string" ? data["current_period_end"] : null,
      },
      now,
    );
  } catch {
    return resolvePlanAccess(null, now);
  }
}

/**
 * Feature flags only — what the alert formatter is allowed to render.
 * Cached because it runs once per wallet sync / alert batch.
 */
export async function resolveUserPlanFeatures(
  userId: string,
  options: PlanAccessOptions = {},
): Promise<PlanFeatures> {
  const clean = typeof userId === "string" ? userId.trim() : "";
  if (!clean) return FREE_PLAN_FEATURES;

  const nowMs = options.nowMs ?? Date.now();
  if (!options.skipCache) {
    const cached = cache.get(clean);
    if (cached && cached.expiresAt > nowMs) return cached.value;
  }

  const access = await resolveUserPlanAccess(clean, options);

  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(clean, { value: access.features, expiresAt: nowMs + CACHE_TTL_MS });
  return access.features;
}
