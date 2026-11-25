/**
 * CADELYT — Server-Side Anti-Money Laundering (AML) & Sanctions Screening Engine.
 *
 * Implements a 2-layer compliance architecture:
 *   Layer 1 (0ms local + live OFAC SDN feed + custom/DB blacklist):
 *     - Static US Treasury OFAC SDN Solana list (`OFAC_SDN_SOLANA_SEED`)
 *     - Dynamic US Treasury `sdn.csv` feed sync (cached in-memory with 6h TTL)
 *     - `AML_CUSTOM_BLOCKLIST` env var (comma-separated Solana addresses)
 *     - Optional `public.sanctioned_addresses` table lookup in Supabase
 *
 *   Layer 2 (REST API — Scorechain Free Sanctions API):
 *     - Queries `https://sanctions.api.scorechain.com/v1/addresses/{address}`
 *       with `x-api-key` (`SCORECHAIN_API_KEY`) when configured.
 *     - Results cached for 10 minutes (bounded LRU) to stay well within the
 *       100 req/hr free tier limit while protecting every invoice and payout.
 *
 * SECURITY: server-only module (`.server.ts`). Never import from browser bundles.
 */

import {
  checkLocalOfacSanction,
  parseOfacSdnCsvForSolana,
  type SanctionedAddressEntry,
} from "./aml-sanctions";
import { isValidSolanaAddress } from "./solana";

export const OFAC_SDN_CSV_URL = "https://www.treasury.gov/ofac/downloads/sdn.csv";
export const SCORECHAIN_SANCTIONS_API_BASE = "https://sanctions.api.scorechain.com";

const OFAC_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const SCORECHAIN_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const SCORECHAIN_CACHE_MAX = 2000;
const SCORECHAIN_TIMEOUT_MS = 3500;

export type AmlRiskLevel = "low" | "medium" | "high" | "critical";
export type AmlMatchLayer =
  | "ofac_sdn_local"
  | "ofac_sdn_live"
  | "custom_blocklist"
  | "supabase_blacklist"
  | "scorechain_api"
  | "invalid_address"
  | "scorechain_unavailable"
  | "clean";

export interface AmlScreeningResult {
  allowed: boolean;
  sanctioned: boolean;
  riskLevel: AmlRiskLevel;
  layer: AmlMatchLayer;
  reason?: string | undefined;
  entityName?: string | undefined;
  program?: string | undefined;
  checkedAt: string;
}

export interface AmlScreenOptions {
  context?: "auth" | "invoice_create" | "payment_settlement" | "watchlist" | "cron" | undefined;
  skipScorechain?: boolean | undefined;
  skipLiveFeedRefresh?: boolean | undefined;
  skipDbLookup?: boolean | undefined;
  env?: Record<string, string | undefined> | undefined;
  fetchImpl?: typeof fetch | undefined;
}

interface ScorechainCacheEntry {
  result: AmlScreeningResult;
  expiresAt: number;
}

let liveOfacEntries = new Map<string, SanctionedAddressEntry>();
let liveOfacLoadedAt = 0;
let liveOfacInFlight: Promise<number> | null = null;
const scorechainCache = new Map<string, ScorechainCacheEntry>();

export function _resetAmlCachesForTesting(): void {
  liveOfacEntries = new Map();
  liveOfacLoadedAt = 0;
  liveOfacInFlight = null;
  scorechainCache.clear();
}

function getCustomBlocklistSet(env: Record<string, string | undefined>): Set<string> {
  const raw = env["AML_CUSTOM_BLOCKLIST"]?.trim();
  if (!raw) return new Set();
  const out = new Set<string>();
  for (const part of raw.split(/[\s,;]+/)) {
    const clean = part.trim();
    if (clean && isValidSolanaAddress(clean)) {
      out.add(clean);
    }
  }
  return out;
}

/**
 * Refreshes the in-memory OFAC SDN Solana list from the official US Treasury feed.
 * Non-throwing: logs a warning on transient network failures and retains prior entries.
 */
export async function refreshOfacSdnSolanaFeed(
  fetchImpl: typeof fetch = fetch,
  force = false,
): Promise<{ refreshed: boolean; count: number }> {
  const now = Date.now();
  if (!force && liveOfacLoadedAt > 0 && now - liveOfacLoadedAt < OFAC_CACHE_TTL_MS) {
    return { refreshed: false, count: liveOfacEntries.size };
  }

  if (liveOfacInFlight) {
    const count = await liveOfacInFlight;
    return { refreshed: true, count };
  }

  liveOfacInFlight = (async () => {
    try {
      const signal =
        typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(8_000)
          : undefined;
      const res = await fetchImpl(OFAC_SDN_CSV_URL, signal ? { signal } : undefined);
      if (!res.ok) {
        console.warn(`[AML] OFAC SDN feed HTTP ${res.status}`);
        return liveOfacEntries.size;
      }
      const csvText = await res.text();
      const parsed = parseOfacSdnCsvForSolana(csvText);
      const next = new Map<string, SanctionedAddressEntry>();
      for (const item of parsed) {
        next.set(item.address, item);
      }
      liveOfacEntries = next;
      liveOfacLoadedAt = Date.now();
      return liveOfacEntries.size;
    } catch (err: any) {
      console.warn("[AML] OFAC SDN feed refresh skipped:", err?.message || String(err));
      return liveOfacEntries.size;
    } finally {
      liveOfacInFlight = null;
    }
  })();

  const count = await liveOfacInFlight;
  return { refreshed: true, count };
}

/**
 * Synchronous 0ms Layer 1 check against static OFAC SDN seed, cached live OFAC feed,
 * and `AML_CUSTOM_BLOCKLIST` env var. Suitable for hot paths like auth middleware.
 */
export function screenAddressLayer1Sync(
  address: string,
  env: Record<string, string | undefined> = process.env,
): AmlScreeningResult {
  const checkedAt = new Date().toISOString();
  const clean = typeof address === "string" ? address.trim() : "";

  if (!clean) {
    return {
      allowed: false,
      sanctioned: false,
      riskLevel: "high",
      layer: "invalid_address",
      reason: "Wallet address is required for AML screening.",
      checkedAt,
    };
  }

  const customBlocklist = getCustomBlocklistSet(env);
  if (customBlocklist.has(clean)) {
    return {
      allowed: false,
      sanctioned: true,
      riskLevel: "critical",
      layer: "custom_blocklist",
      entityName: "Internal AML Blocklist",
      program: "CUSTOM-AML-POLICY",
      reason: "Wallet address is blocked by platform AML policy.",
      checkedAt,
    };
  }

  const fromLive = liveOfacEntries.get(clean);
  if (fromLive) {
    return {
      allowed: false,
      sanctioned: true,
      riskLevel: "critical",
      layer: "ofac_sdn_live",
      entityName: fromLive.entityName,
      program: fromLive.program,
      reason: `Address matches US Treasury OFAC SDN list (${fromLive.program}).`,
      checkedAt,
    };
  }

  const localCheck = checkLocalOfacSanction(clean);
  if (localCheck.sanctioned && localCheck.entry) {
    return {
      allowed: false,
      sanctioned: true,
      riskLevel: "critical",
      layer: "ofac_sdn_local",
      entityName: localCheck.entry.entityName,
      program: localCheck.entry.program,
      reason: `Address matches US Treasury OFAC SDN list (${localCheck.entry.program}).`,
      checkedAt,
    };
  }

  return {
    allowed: true,
    sanctioned: false,
    riskLevel: "low",
    layer: "clean",
    checkedAt,
  };
}

async function checkSupabaseSanctionsTable(address: string): Promise<AmlScreeningResult | null> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await (supabaseAdmin as any)
      .from("sanctioned_addresses")
      .select("address, list_source, entity_name, program, active")
      .eq("address", address)
      .eq("active", true)
      .maybeSingle();

    if (error || !data) return null;

    return {
      allowed: false,
      sanctioned: true,
      riskLevel: "critical",
      layer: "supabase_blacklist",
      entityName: data.entity_name || "Sanctioned Entity",
      program: data.program || data.list_source || "BLACKLIST",
      reason: `Address is listed in compliance blacklist (${data.program || data.list_source || "AML"}).`,
      checkedAt: new Date().toISOString(),
    };
  } catch {
    // Table is optional (`PGRST205` or missing server env in tests): fail gracefully to seed + live feed.
    return null;
  }
}

function interpretScorechainPayload(payload: unknown): {
  sanctioned: boolean;
  entityName?: string;
  program?: string;
} {
  if (!payload || typeof payload !== "object") {
    return { sanctioned: false };
  }

  const obj = payload as Record<string, unknown>;
  const directFlag =
    obj["isSanctioned"] === true ||
    obj["sanctioned"] === true ||
    obj["is_sanctioned"] === true ||
    (typeof obj["status"] === "string" && obj["status"].toLowerCase() === "sanctioned");

  const listMatches = Array.isArray(obj["lists"])
    ? obj["lists"]
    : Array.isArray(obj["sanctions"])
      ? obj["sanctions"]
      : Array.isArray(obj["matches"])
        ? obj["matches"]
        : [];

  const nestedData =
    obj["data"] && typeof obj["data"] === "object"
      ? (obj["data"] as Record<string, unknown>)
      : null;

  const nestedFlag = Boolean(
    nestedData &&
      (nestedData["isSanctioned"] === true ||
        nestedData["sanctioned"] === true ||
        (Array.isArray(nestedData["lists"]) && nestedData["lists"].length > 0) ||
        (Array.isArray(nestedData["sanctions"]) && nestedData["sanctions"].length > 0)),
  );

  const highRiskScore =
    (typeof obj["riskScore"] === "number" && obj["riskScore"] >= 90) ||
    (typeof obj["risk"] === "string" && obj["risk"].toLowerCase() === "severe");

  const sanctioned = directFlag || listMatches.length > 0 || nestedFlag || highRiskScore;
  if (!sanctioned) return { sanctioned: false };

  const firstList = (listMatches[0] && typeof listMatches[0] === "object"
    ? (listMatches[0] as Record<string, unknown>)
    : undefined) ?? undefined;

  const entityName =
    (typeof obj["entityName"] === "string" ? obj["entityName"] : undefined) ||
    (typeof obj["name"] === "string" ? obj["name"] : undefined) ||
    (typeof firstList?.["entityName"] === "string" ? (firstList["entityName"] as string) : undefined) ||
    "Scorechain Sanctioned Entity";

  const program =
    (typeof firstList?.["listName"] === "string" ? (firstList["listName"] as string) : undefined) ||
    (typeof firstList?.["name"] === "string" ? (firstList["name"] as string) : undefined) ||
    (typeof obj["program"] === "string" ? obj["program"] : undefined) ||
    "SANCTIONS_LIST";

  return { sanctioned: true, entityName, program };
}

async function checkScorechainSanctionsApi(
  address: string,
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch,
): Promise<AmlScreeningResult | null> {
  const apiKey = env["SCORECHAIN_API_KEY"]?.trim();
  if (!apiKey) return null;

  const now = Date.now();
  const cached = scorechainCache.get(address);
  if (cached && cached.expiresAt > now) {
    return cached.result;
  }

  const failClosed = env["AML_FAIL_CLOSED_SCORECHAIN"]?.trim().toLowerCase() === "true";

  try {
    const signal =
      typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(SCORECHAIN_TIMEOUT_MS)
        : undefined;

    const url = `${SCORECHAIN_SANCTIONS_API_BASE}/v1/addresses/${encodeURIComponent(address)}`;
    const res = await fetchImpl(url, {
      method: "GET",
      headers: {
        "x-api-key": apiKey,
        Accept: "application/json",
      },
      ...(signal ? { signal } : {}),
    });

    if (!res.ok) {
      console.warn(`[AML] Scorechain API HTTP ${res.status}`);
      if (failClosed) {
        return {
          allowed: false,
          sanctioned: false,
          riskLevel: "high",
          layer: "scorechain_unavailable",
          reason: "AML sanctions verification service unavailable.",
          checkedAt: new Date().toISOString(),
        };
      }
      return null;
    }

    const body = await res.json();
    const verdict = interpretScorechainPayload(body);
    const result: AmlScreeningResult = verdict.sanctioned
      ? {
          allowed: false,
          sanctioned: true,
          riskLevel: "critical",
          layer: "scorechain_api",
          entityName: verdict.entityName,
          program: verdict.program,
          reason: `Address flagged by Scorechain Sanctions API (${verdict.program}).`,
          checkedAt: new Date().toISOString(),
        }
      : {
          allowed: true,
          sanctioned: false,
          riskLevel: "low",
          layer: "clean",
          checkedAt: new Date().toISOString(),
        };

    if (scorechainCache.size >= SCORECHAIN_CACHE_MAX) {
      const oldestKey = scorechainCache.keys().next().value;
      if (oldestKey) scorechainCache.delete(oldestKey);
    }
    scorechainCache.set(address, { result, expiresAt: now + SCORECHAIN_CACHE_TTL_MS });
    return result;
  } catch (err: any) {
    console.warn("[AML] Scorechain API request failed:", err?.message || String(err));
    if (failClosed) {
      return {
        allowed: false,
        sanctioned: false,
        riskLevel: "high",
        layer: "scorechain_unavailable",
        reason: "AML sanctions verification timed out.",
        checkedAt: new Date().toISOString(),
      };
    }
    return null;
  }
}

async function recordAmlAuditEvent(
  address: string,
  result: AmlScreeningResult,
  context: AmlScreenOptions["context"],
): Promise<void> {
  if (result.allowed) return;
  console.warn(
    `[AML] BLOCKED context=${context ?? "unknown"} layer=${result.layer} address=${address} program=${result.program ?? "none"}`,
  );
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await (supabaseAdmin as any).from("aml_screening_events").insert({
      address,
      context: context ?? "unknown",
      allowed: result.allowed,
      sanctioned: result.sanctioned,
      risk_level: result.riskLevel,
      match_layer: result.layer,
      entity_name: result.entityName ?? null,
      program: result.program ?? null,
      reason: result.reason ?? null,
    });
  } catch {
    // Non-fatal if audit table is not yet created or running in offline test env
  }
}

/**
 * Full 2-layer AML & Sanctions screening for a Solana wallet address.
 * Order:
 *   1. Layer 1 synchronous OFAC SDN seed + live cache + custom blocklist (0ms)
 *   2. Optional background/warm live OFAC SDN feed check (only when uncached & allowed)
 *   3. Optional Supabase `sanctioned_addresses` table
 *   4. Layer 2 Scorechain Free Sanctions API (when `SCORECHAIN_API_KEY` is configured)
 */
export async function screenSolanaAddressAml(
  address: string,
  options: AmlScreenOptions = {},
): Promise<AmlScreeningResult> {
  const env = options.env ?? (typeof process !== "undefined" ? process.env : {});
  const fetchImpl = options.fetchImpl ?? fetch;

  // 1. Instant Layer 1 check
  const layer1 = screenAddressLayer1Sync(address, env);
  if (!layer1.allowed) {
    await recordAmlAuditEvent(address, layer1, options.context);
    return layer1;
  }

  // Trigger non-blocking background refresh of OFAC live CSV if cache is cold/stale
  if (!options.skipLiveFeedRefresh && liveOfacLoadedAt === 0 && !(typeof process !== "undefined" && process.env["VITEST"])) {
    void refreshOfacSdnSolanaFeed(fetchImpl);
  }

  // 2. Optional Supabase dynamic blacklist
  if (!options.skipDbLookup && !(typeof process !== "undefined" && process.env["VITEST"])) {
    const dbMatch = await checkSupabaseSanctionsTable(address.trim());
    if (dbMatch && !dbMatch.allowed) {
      await recordAmlAuditEvent(address.trim(), dbMatch, options.context);
      return dbMatch;
    }
  }

  // 3. Layer 2 Scorechain Free Sanctions API
  if (!options.skipScorechain) {
    const scMatch = await checkScorechainSanctionsApi(address.trim(), env, fetchImpl);
    if (scMatch && !scMatch.allowed) {
      await recordAmlAuditEvent(address.trim(), scMatch, options.context);
      return scMatch;
    }
  }

  return layer1;
}
