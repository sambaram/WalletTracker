/**
 * Observation Mesh — the shared, tenant-neutral chain fact store.
 *
 * THE IDEA
 * --------
 * Every tracked transaction is a fact about a public chain, not about a user.
 * When 100 people track the same whale, the node should be asked once. This
 * module is the server-side bridge to `public.chain_observations`:
 *
 *   1. `findObservations(address, signatures)` returns facts another tenant (or
 *      another serverless instance) already paid an RPC credit for.
 *   2. `recordObservations(facts)` publishes newly normalized facts for every
 *      future watcher of that address.
 *
 * Tables are service-role only (see migration 0021), so a tenant cannot poison
 * the shared layer through their own `wallet_activity` insert rights.
 *
 * DEGRADATION
 * -----------
 * If the migration has not been applied yet, or Supabase is unconfigured, every
 * method degrades to "no facts": lookups return an empty map, writes are no-ops,
 * and ingestion continues on the normal RPC path. The mesh can therefore ship
 * before the migration with zero behavioural risk.
 *
 * SECURITY
 * --------
 * Only chain fields (address, signature, slot, status, classification, token
 * deltas, wallet-role intelligence) are stored. No user id, wallet label,
 * email, or credential ever enters this table.
 */

import { z } from "zod";
import type { TokenDelta } from "./solana-activity";
import type { ObservationFact, ObservationLookup, ObservationRecorder } from "./observation-facts";

export const CHAIN_OBSERVATIONS_TABLE = "chain_observations" as const;

/** Max facts returned/published per call, matching the sync detail ceiling. */
export const MAX_OBSERVATIONS_PER_LOOKUP = 100;
const MAX_FACTS_PER_WRITE = 50;
const L1_TTL_MS = 10 * 60 * 1000;
const L1_MAX_ENTRIES = 2_000;

const tokenDeltaSchema = z.object({
  mint: z.string(),
  amountDelta: z.string(),
  decimals: z.number(),
  uiAmountDelta: z.number().nullable(),
});

/**
 * Wallet-role intelligence is written only by server code; we still validate
 * the minimum fields a consumer dereferences so a malformed row can never crash
 * a dashboard.
 */
const intelligenceSchema = z
  .object({
    involvement: z.string(),
    is_signer: z.boolean(),
    is_fee_payer: z.boolean(),
    is_writable: z.boolean(),
  })
  .passthrough();

const payloadSchema = z.union([
  z.array(tokenDeltaSchema),
  z.object({
    deltas: z.array(tokenDeltaSchema),
    intelligence: intelligenceSchema.nullable().optional(),
  }),
]);

const observationRowSchema = z.object({
  address: z.string(),
  signature: z.string(),
  slot: z.number().nullable(),
  block_time: z.string().nullable(),
  status: z.enum(["success", "failed", "unknown"]),
  fee_lamports: z.number().nullable(),
  classification: z.enum(["swap", "transfer", "other", "unknown"]),
  payload: z.unknown(),
  source_host: z.string().nullable(),
});

type ObservationRow = z.infer<typeof observationRowSchema>;

type MeshQueryError = { code?: string | null; message?: string | null } | null;

/**
 * Minimal PostgREST surface used here. Declared locally (rather than importing
 * the generated Database type) so this module stays usable from tests and from
 * deployments where the migration has not been reflected in generated types yet.
 */
type MeshClient = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: string,
      ) => {
        in: (
          column: string,
          values: string[],
        ) => PromiseLike<{
          data: unknown[] | null;
          error: MeshQueryError;
        }>;
      };
    };
    upsert: (
      rows: Record<string, unknown>[],
      options?: { onConflict?: string; ignoreDuplicates?: boolean },
    ) => PromiseLike<{ error: MeshQueryError }>;
  };
};

type CacheEntry = { fact: ObservationFact; expiresAt: number };

let l1 = new Map<string, CacheEntry>();
let warnedUnavailable = false;

/** Test seam: clears the process-local fact cache and the one-time warning. */
export function resetObservationMeshCache(): void {
  l1 = new Map();
  warnedUnavailable = false;
}

function cacheKey(address: string, signature: string): string {
  return `${address}:${signature}`;
}

function setL1(fact: ObservationFact): void {
  if (l1.size >= L1_MAX_ENTRIES) {
    const oldest = l1.keys().next().value;
    if (oldest !== undefined) l1.delete(oldest);
  }
  l1.set(cacheKey(fact.address, fact.signature), {
    fact,
    expiresAt: Date.now() + L1_TTL_MS,
  });
}

function getL1(address: string, signature: string): ObservationFact | null {
  const entry = l1.get(cacheKey(address, signature));
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    l1.delete(cacheKey(address, signature));
    return null;
  }
  return entry.fact;
}

function parsePayload(
  payload: unknown,
): { token_deltas: TokenDelta[]; intelligence: ObservationFact["intelligence"] } | null {
  const parsed = payloadSchema.safeParse(payload);
  if (!parsed.success) return null;
  if (Array.isArray(parsed.data)) {
    return { token_deltas: parsed.data, intelligence: null };
  }
  return {
    token_deltas: parsed.data.deltas,
    intelligence: (parsed.data.intelligence ?? null) as ObservationFact["intelligence"],
  };
}

function toFact(row: ObservationRow): ObservationFact | null {
  const payload = parsePayload(row.payload);
  if (!payload) return null;
  return {
    address: row.address,
    signature: row.signature,
    slot: row.slot,
    block_time: row.block_time,
    status: row.status,
    fee_lamports: row.fee_lamports,
    classification: row.classification,
    token_deltas: payload.token_deltas,
    intelligence: payload.intelligence,
    source_host: row.source_host,
  };
}

function isMissingRelationError(error: MeshQueryError): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /relation .* does not exist|schema cache/i.test(error.message ?? "");
}

function warnUnavailableOnce(error: MeshQueryError): void {
  if (warnedUnavailable) return;
  warnedUnavailable = true;
  console.warn(
    "observation-mesh:unavailable",
    error?.code ?? "unknown",
    "Shared facts disabled until migration 0021 is applied.",
  );
}

export type ObservationMeshServices = {
  findObservations: ObservationLookup;
  recordObservations: ObservationRecorder;
  /** True when a database client is available (not a promise about the table). */
  configured: boolean;
};

export type CreateObservationMeshOptions = {
  /** Inject a client in tests or reuse the cron worker's admin client. */
  client?: MeshClient | null;
};

function envLooksConfigured(): boolean {
  if (typeof process === "undefined") return false;
  const url = process.env["SUPABASE_URL"]?.trim();
  const key =
    process.env["SUPABASE_SECRET_KEY"]?.trim() || process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim();
  return Boolean(url && key);
}

async function resolveClient(options: CreateObservationMeshOptions): Promise<MeshClient | null> {
  if (options.client !== undefined) return options.client;
  if (!envLooksConfigured()) return null;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return supabaseAdmin as unknown as MeshClient;
  } catch {
    return null;
  }
}

/**
 * Builds the Observation Mesh services used by ingestion.
 *
 * When no database is available the returned functions are safe no-ops, so
 * callers do not need conditional wiring.
 */
export function createObservationMeshServices(
  options: CreateObservationMeshOptions = {},
): ObservationMeshServices {
  let clientPromise: Promise<MeshClient | null> | null = null;

  const getClient = (): Promise<MeshClient | null> => {
    if (!clientPromise) clientPromise = resolveClient(options);
    return clientPromise;
  };

  const findObservations: ObservationLookup = async (address, signatures) => {
    const wanted = [...new Set(signatures.filter((value) => typeof value === "string" && value))];
    if (wanted.length === 0) return new Map();

    const result = new Map<string, ObservationFact>();
    const misses: string[] = [];
    for (const signature of wanted.slice(0, MAX_OBSERVATIONS_PER_LOOKUP)) {
      const cached = getL1(address, signature);
      if (cached) result.set(signature, cached);
      else misses.push(signature);
    }
    if (misses.length === 0) return result;

    const client = await getClient();
    if (!client) return result;

    try {
      const { data, error } = await client
        .from(CHAIN_OBSERVATIONS_TABLE)
        .select(
          "address, signature, slot, block_time, status, fee_lamports, classification, payload, source_host",
        )
        .eq("address", address)
        .in("signature", misses);

      if (error) {
        warnUnavailableOnce(error);
        return result;
      }

      for (const raw of data ?? []) {
        const parsed = observationRowSchema.safeParse(raw);
        if (!parsed.success) continue;
        const fact = toFact(parsed.data);
        if (!fact) continue;
        result.set(fact.signature, fact);
        setL1(fact);
      }
    } catch (error) {
      warnUnavailableOnce({
        code: "exception",
        message: error instanceof Error ? error.message : "observation lookup failed",
      });
    }

    return result;
  };

  const recordObservations: ObservationRecorder = async (facts) => {
    if (facts.length === 0) return;

    for (const fact of facts) setL1(fact);

    const client = await getClient();
    if (!client) return;

    for (let offset = 0; offset < facts.length; offset += MAX_FACTS_PER_WRITE) {
      const chunk = facts.slice(offset, offset + MAX_FACTS_PER_WRITE);
      const rows = chunk.map((fact) => ({
        address: fact.address,
        signature: fact.signature,
        slot: fact.slot,
        block_time: fact.block_time,
        status: fact.status,
        fee_lamports: fact.fee_lamports,
        classification: fact.classification,
        payload: {
          deltas: fact.token_deltas,
          intelligence: fact.intelligence,
        },
        source_host: fact.source_host,
        observed_at: new Date().toISOString(),
      }));

      try {
        const { error } = await client.from(CHAIN_OBSERVATIONS_TABLE).upsert(rows, {
          onConflict: "address,signature",
          // Chain facts are immutable. First complete observation wins; a later
          // partial response must never degrade a fact another tenant relies on.
          ignoreDuplicates: true,
        });
        if (error) warnUnavailableOnce(error);
      } catch (error) {
        warnUnavailableOnce({
          code: "exception",
          message: error instanceof Error ? error.message : "observation write failed",
        });
      }
    }
  };

  return {
    findObservations,
    recordObservations,
    configured: options.client !== undefined ? options.client !== null : envLooksConfigured(),
  };
}
