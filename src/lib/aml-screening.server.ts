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
  classifyRiskLevel,
  HIGH_RISK_AND_BRIDGE_PROGRAMS,
  OFAC_SDN_SOLANA_SEED,
  parseOfacSdnCsvForSolana,
  type AmlProgramCategory,
  type SanctionedAddressEntry,
} from "./aml-sanctions";
import {
  getSignaturesForAddress,
  getTransaction,
  readRpcConfig,
  type RawTransaction,
  type RpcConfig,
} from "./solana-rpc.server";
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

export interface AmlFeedStats {
  seedCount: number;
  liveCount: number;
  liveLoadedAt: string | null;
  scorechainConfigured: boolean;
}

export function getAmlFeedStats(
  env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
): AmlFeedStats {
  return {
    seedCount: OFAC_SDN_SOLANA_SEED.length,
    liveCount: liveOfacEntries.size,
    liveLoadedAt: liveOfacLoadedAt > 0 ? new Date(liveOfacLoadedAt).toISOString() : null,
    scorechainConfigured: Boolean(env["SCORECHAIN_API_KEY"]?.trim()),
  };
}

const WELL_KNOWN_NATIVE_AND_SPL_IDS = new Set([
  "11111111111111111111111111111111",
  "ComputeBudget111111111111111111111111111111",
  "SysvarRent111111111111111111111111111111111",
  "SysvarC1ock11111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "So11111111111111111111111111111111111111112",
]);

function extractTxKeysAndPrograms(tx: RawTransaction): {
  accountKeys: string[];
  signerKeys: string[];
  programIds: string[];
  inboundFunders: Array<{ address: string; lamports: bigint | null }>;
  targetSolDelta: (addr: string) => { delta: bigint | null; err: unknown };
} {
  const rawKeys = tx.transaction?.message?.accountKeys ?? [];
  const accountKeys: string[] = [];
  const signerKeys: string[] = [];

  for (let i = 0; i < rawKeys.length; i++) {
    const entry = rawKeys[i];
    const pubkey = typeof entry === "string" ? entry : entry?.pubkey;
    if (!pubkey) {
      accountKeys.push("");
      continue;
    }
    accountKeys.push(pubkey);
    const isSigner = i === 0 || (typeof entry === "object" && entry !== null && entry.signer === true);
    if (isSigner) signerKeys.push(pubkey);
  }

  const programIds = new Set<string>();
  const systemTransfers: Array<{ source: string; destination: string; lamports: bigint | null }> = [];

  const scanInstructions = (ixs: unknown) => {
    if (!Array.isArray(ixs)) return;
    for (const ix of ixs) {
      if (!ix || typeof ix !== "object") continue;
      const obj = ix as Record<string, unknown>;
      const progId =
        typeof obj["programId"] === "string"
          ? obj["programId"]
          : typeof obj["programIdIndex"] === "number"
            ? accountKeys[obj["programIdIndex"]]
            : undefined;
      if (progId) programIds.add(progId);

      const isSystem = progId === "11111111111111111111111111111111" || obj["program"] === "system";
      const parsed = obj["parsed"];
      if (isSystem && parsed && typeof parsed === "object") {
        const pObj = parsed as Record<string, unknown>;
        const pType = pObj["type"];
        const info = pObj["info"];
        if ((pType === "transfer" || pType === "transferWithSeed") && info && typeof info === "object") {
          const infoObj = info as Record<string, unknown>;
          const src = typeof infoObj["source"] === "string" ? infoObj["source"] : "";
          const dst = typeof infoObj["destination"] === "string" ? infoObj["destination"] : "";
          const rawLam = infoObj["lamports"];
          const lamports =
            typeof rawLam === "number" && Number.isSafeInteger(rawLam) && rawLam >= 0
              ? BigInt(rawLam)
              : typeof rawLam === "string" && /^\d+$/.test(rawLam)
                ? BigInt(rawLam)
                : null;
          if (src && dst) {
            systemTransfers.push({ source: src, destination: dst, lamports });
          }
        }
      }
    }
  };

  scanInstructions(tx.transaction?.message?.instructions);
  const inner = tx.meta?.innerInstructions;
  if (Array.isArray(inner)) {
    for (const grp of inner) {
      if (grp && typeof grp === "object" && "instructions" in grp) {
        scanInstructions((grp as { instructions?: unknown[] }).instructions);
      }
    }
  }

  const preBalances = tx.meta?.preBalances ?? [];
  const postBalances = tx.meta?.postBalances ?? [];

  const targetSolDelta = (addr: string) => {
    const idx = accountKeys.indexOf(addr);
    if (
      idx === -1 ||
      idx >= preBalances.length ||
      idx >= postBalances.length ||
      typeof preBalances[idx] !== "number" ||
      typeof postBalances[idx] !== "number"
    ) {
      return { delta: null, err: tx.meta?.err ?? null };
    }
    return {
      delta: BigInt(postBalances[idx] as number) - BigInt(preBalances[idx] as number),
      err: tx.meta?.err ?? null,
    };
  };

  const inboundFunders = systemTransfers.map((t) => ({
    address: t.source,
    destination: t.destination,
    lamports: t.lamports,
  }));

  return {
    accountKeys,
    signerKeys,
    programIds: Array.from(programIds),
    inboundFunders: inboundFunders as any,
    targetSolDelta,
  };
}

export interface SanctionedExposureHit {
  address: string;
  entityName: string;
  program: string;
  relation: "direct" | "1_hop_funder" | "co_signer" | "counterparty";
  signature?: string | undefined;
}

export interface AmlExposureSignal {
  code: string;
  severity: AmlRiskLevel;
  weight: number;
  label: string;
  detail: string;
}

export interface HopTraceItem {
  signature: string;
  blockTime: number | null;
  direction: "inbound" | "outbound" | "interaction";
  counterparties: string[];
  sanctionedHits: SanctionedAddressEntry[];
  flaggedPrograms: Array<{ programId: string; name: string; category: AmlProgramCategory }>;
  inboundLamportsFromFunder?: string | undefined;
}

export interface WalletAmlExposureReport {
  address: string;
  directScreening: AmlScreeningResult;
  riskScore: number;
  riskLevel: AmlRiskLevel;
  rpcAvailable: boolean;
  transactionsScanned: number;
  upstreamFundersChecked: number;
  sanctionedCounterparties: SanctionedExposureHit[];
  flaggedPrograms: Array<{ programId: string; name: string; category: AmlProgramCategory; count: number }>;
  signals: AmlExposureSignal[];
  hopTraces: HopTraceItem[];
  layerStatus: AmlFeedStats;
  checkedAt: string;
}

export type MinimalAmlScreener = (address: string) => Promise<{
  allowed: boolean;
  sanctioned?: boolean | undefined;
  riskLevel?: AmlRiskLevel | undefined;
  layer?: AmlMatchLayer | undefined;
  entityName?: string | undefined;
  program?: string | undefined;
  reason?: string | undefined;
  checkedAt?: string | undefined;
}>;

function normalizeScreenerVerdict(
  verdict: Awaited<ReturnType<MinimalAmlScreener>>,
  fallbackCheckedAt: string,
): AmlScreeningResult {
  return {
    allowed: verdict.allowed,
    sanctioned: verdict.sanctioned ?? !verdict.allowed,
    riskLevel: verdict.riskLevel ?? (verdict.allowed ? "low" : "critical"),
    layer: verdict.layer ?? (verdict.allowed ? "clean" : "custom_blocklist"),
    ...(verdict.reason !== undefined ? { reason: verdict.reason } : {}),
    ...(verdict.entityName !== undefined ? { entityName: verdict.entityName } : {}),
    ...(verdict.program !== undefined ? { program: verdict.program } : {}),
    checkedAt: verdict.checkedAt ?? fallbackCheckedAt,
  };
}

export interface TraceExposureOptions extends AmlScreenOptions {
  rpcConfig?: RpcConfig | null | undefined;
  isPro?: boolean | undefined;
  maxTxs?: number | undefined;
  amlScreener?: MinimalAmlScreener | undefined;
}

const RPC_TRACE_BATCH_SIZE = 4;
const DUST_SOL_LAMPORTS = 50_000n;

/**
 * Multi-factor AML scanner combining:
 *   - Layer 1 (local + live US Treasury OFAC SDN + custom/DB blocklist)
 *   - Layer 2 (Scorechain Sanctions API when configured)
 *   - 1-hop upstream SOL funder & counterparty forensics via Solana RPC
 */
export async function traceWalletAmlExposure(
  address: string,
  options: TraceExposureOptions = {},
): Promise<WalletAmlExposureReport> {
  const clean = typeof address === "string" ? address.trim() : "";
  const env = options.env ?? (typeof process !== "undefined" ? process.env : {});
  const fetchImpl = options.fetchImpl ?? fetch;
  const checkedAt = new Date().toISOString();
  const isVitest = typeof process !== "undefined" && Boolean(process.env["VITEST"]);

  if (!options.skipLiveFeedRefresh && liveOfacLoadedAt === 0 && !isVitest) {
    await refreshOfacSdnSolanaFeed(fetchImpl);
  }

  const screener: (addr: string) => Promise<AmlScreeningResult> = options.amlScreener
    ? async (addr: string) => normalizeScreenerVerdict(await options.amlScreener!(addr), checkedAt)
    : (addr: string) =>
        screenSolanaAddressAml(addr, {
          context: options.context ?? "watchlist",
          skipScorechain: options.skipScorechain,
          skipLiveFeedRefresh: true,
          skipDbLookup: options.skipDbLookup,
          env,
          fetchImpl,
        });

  const directScreening = await screener(clean);
  const layerStatus = getAmlFeedStats(env);

  if (!directScreening.allowed) {
    return {
      address: clean,
      directScreening,
      riskScore: 100,
      riskLevel: "critical",
      rpcAvailable: false,
      transactionsScanned: 0,
      upstreamFundersChecked: 0,
      sanctionedCounterparties: directScreening.sanctioned
        ? [
            {
              address: clean,
              entityName: directScreening.entityName ?? "OFAC Designated Entity",
              program: directScreening.program ?? "OFAC-SDN",
              relation: "direct",
            },
          ]
        : [],
      flaggedPrograms: [],
      signals: [
        {
          code: "DIRECT_SANCTION_MATCH",
          severity: "critical",
          weight: 100,
          label: `Direct Match (${directScreening.layer})`,
          detail: directScreening.reason ?? "Wallet address matches sanctions or AML blocklist.",
        },
      ],
      hopTraces: [],
      layerStatus,
      checkedAt,
    };
  }

  let resolvedRpc: RpcConfig | null = null;
  if (options.rpcConfig !== undefined) {
    resolvedRpc = options.rpcConfig;
  } else if (!isVitest) {
    try {
      resolvedRpc = readRpcConfig(env, { isPro: Boolean(options.isPro) });
    } catch {
      resolvedRpc = null;
    }
  }

  if (!resolvedRpc) {
    return {
      address: clean,
      directScreening,
      riskScore: 0,
      riskLevel: "low",
      rpcAvailable: false,
      transactionsScanned: 0,
      upstreamFundersChecked: 0,
      sanctionedCounterparties: [],
      flaggedPrograms: [],
      signals: [],
      hopTraces: [],
      layerStatus,
      checkedAt,
    };
  }

  const maxTxs = Math.max(1, Math.min(options.maxTxs ?? 8, 12));
  let sigInfos: Array<{ signature: string; blockTime?: number | null | undefined }> = [];
  let rpcAvailable = true;

  try {
    sigInfos = await getSignaturesForAddress(resolvedRpc, clean, maxTxs, fetchImpl);
  } catch {
    rpcAvailable = false;
  }

  if (!rpcAvailable || sigInfos.length === 0) {
    return {
      address: clean,
      directScreening,
      riskScore: 0,
      riskLevel: "low",
      rpcAvailable,
      transactionsScanned: 0,
      upstreamFundersChecked: 0,
      sanctionedCounterparties: [],
      flaggedPrograms: [],
      signals: [],
      hopTraces: [],
      layerStatus,
      checkedAt,
    };
  }

  const txs: Array<{ sig: string; blockTime: number | null; tx: RawTransaction | null }> = [];
  for (let i = 0; i < sigInfos.length; i += RPC_TRACE_BATCH_SIZE) {
    const chunk = sigInfos.slice(i, i + RPC_TRACE_BATCH_SIZE);
    const loaded = await Promise.all(
      chunk.map(async (item) => {
        try {
          const tx = await getTransaction(resolvedRpc as RpcConfig, item.signature, fetchImpl);
          return {
            sig: item.signature,
            blockTime: typeof tx?.blockTime === "number" ? tx.blockTime : (item.blockTime ?? null),
            tx,
          };
        } catch {
          return { sig: item.signature, blockTime: item.blockTime ?? null, tx: null };
        }
      }),
    );
    txs.push(...loaded);
  }

  const signals: AmlExposureSignal[] = [];
  const sanctionedMap = new Map<string, SanctionedExposureHit>();
  const flaggedProgramCounts = new Map<
    string,
    { programId: string; name: string; category: AmlProgramCategory; count: number; weight: number }
  >();
  const hopTraces: HopTraceItem[] = [];
  const checkedFunders = new Set<string>();
  const validTimestamps: number[] = [];
  let dustingCount = 0;

  for (const item of txs) {
    if (!item.tx) continue;
    if (typeof item.blockTime === "number" && item.blockTime > 0) {
      validTimestamps.push(item.blockTime);
    }

    const parsed = extractTxKeysAndPrograms(item.tx);
    const solInfo = parsed.targetSolDelta(clean);
    const feePayer = parsed.accountKeys[0];
    const txSucceeded = solInfo.err === null;
    const isInboundSol = txSucceeded && solInfo.delta !== null && solInfo.delta > 0n;
    const isOutboundSol = txSucceeded && solInfo.delta !== null && solInfo.delta < 0n;

    // Collect explicit SOL funders or fallback feePayer when inbound SOL occurred
    const rawTransfers = parsed.inboundFunders as unknown as Array<{
      address: string;
      destination: string;
      lamports: bigint | null;
    }>;
    const explicitFunders = rawTransfers
      .filter((t) => t.destination === clean && t.address !== clean)
      .map((t) => ({ address: t.address, lamports: t.lamports }));

    if (txSucceeded && isInboundSol && explicitFunders.length === 0 && feePayer && feePayer !== clean) {
      explicitFunders.push({ address: feePayer, lamports: solInfo.delta });
    }

    const funderAddresses = new Set(explicitFunders.map((f) => f.address));
    for (const f of funderAddresses) checkedFunders.add(f);

    if (txSucceeded && isInboundSol && !parsed.signerKeys.includes(clean)) {
      if (solInfo.delta !== null && solInfo.delta <= DUST_SOL_LAMPORTS) {
        dustingCount += 1;
      }
    }

    // Counterparty screening via synchronous Layer 1 + optional injected custom screener for funders/signers
    const candidateCounterparties = Array.from(
      new Set(
        parsed.accountKeys.filter(
          (k) =>
            Boolean(k) &&
            k !== clean &&
            !WELL_KNOWN_NATIVE_AND_SPL_IDS.has(k) &&
            !HIGH_RISK_AND_BRIDGE_PROGRAMS.has(k) &&
            isValidSolanaAddress(k),
        ),
      ),
    );

    const txSanctionedHits: SanctionedAddressEntry[] = [];
    for (const cp of candidateCounterparties) {
      let check = screenAddressLayer1Sync(cp, env);
      if (check.allowed && options.amlScreener && (funderAddresses.has(cp) || parsed.signerKeys.includes(cp))) {
        check = await screener(cp);
      }
      if (!check.allowed && check.sanctioned) {
        const entry: SanctionedAddressEntry = {
          address: cp,
          list: check.layer === "custom_blocklist" ? "CUSTOM_BLOCKLIST" : "OFAC_SDN",
          entityName: check.entityName ?? "OFAC Designated Entity",
          program: check.program ?? "OFAC-SDN",
        };
        txSanctionedHits.push(entry);

        const relation: SanctionedExposureHit["relation"] = funderAddresses.has(cp)
          ? "1_hop_funder"
          : parsed.signerKeys.includes(cp)
            ? "co_signer"
            : "counterparty";

        if (!sanctionedMap.has(cp) || relation === "1_hop_funder") {
          sanctionedMap.set(cp, {
            address: cp,
            entityName: entry.entityName,
            program: entry.program,
            relation,
            signature: item.sig,
          });
        }
      }
    }

    const txFlaggedProgs: Array<{ programId: string; name: string; category: AmlProgramCategory }> = [];
    for (const pid of parsed.programIds) {
      const desc = HIGH_RISK_AND_BRIDGE_PROGRAMS.get(pid);
      if (!desc) continue;
      txFlaggedProgs.push({ programId: desc.programId, name: desc.name, category: desc.category });
      const prev = flaggedProgramCounts.get(desc.programId);
      if (prev) {
        prev.count += 1;
      } else {
        flaggedProgramCounts.set(desc.programId, {
          programId: desc.programId,
          name: desc.name,
          category: desc.category,
          count: 1,
          weight: desc.baseWeight,
        });
      }
    }

    const firstInbound = explicitFunders[0];
    hopTraces.push({
      signature: item.sig,
      blockTime: item.blockTime,
      direction: isInboundSol ? "inbound" : isOutboundSol ? "outbound" : "interaction",
      counterparties: candidateCounterparties.slice(0, 6),
      sanctionedHits: txSanctionedHits,
      flaggedPrograms: txFlaggedProgs,
      ...(firstInbound?.lamports !== null && firstInbound?.lamports !== undefined
        ? { inboundLamportsFromFunder: firstInbound.lamports.toString() }
        : {}),
    });
  }

  for (const hit of sanctionedMap.values()) {
    const isDirectFunder = hit.relation === "1_hop_funder" || hit.relation === "co_signer";
    signals.push({
      code: hit.relation === "1_hop_funder" ? "HOP_1_OFAC_FUNDER" : "HOP_1_OFAC_COUNTERPARTY",
      severity: isDirectFunder ? "critical" : "high",
      weight: isDirectFunder ? 90 : 70,
      label:
        hit.relation === "1_hop_funder"
          ? `1-Hop Upstream OFAC Funder (${hit.program})`
          : hit.relation === "co_signer"
            ? `Co-Signer OFAC Match (${hit.program})`
            : `1-Hop Counterparty OFAC Match (${hit.program})`,
      detail: `${hit.entityName} (${hit.address}) linked in tx ${hit.signature ?? "recent"}.`,
    });
  }

  for (const prog of flaggedProgramCounts.values()) {
    const isMixer = prog.category === "privacy_mixer";
    signals.push({
      code: isMixer ? "PRIVACY_MIXER_EXPOSURE" : "BRIDGE_HOP_EXPOSURE",
      severity: isMixer ? "high" : "medium",
      weight: prog.weight,
      label: `${prog.name} (${prog.count}x)`,
      detail: isMixer
        ? `Wallet interacted with shielded privacy pool program ${prog.programId}.`
        : `Wallet interacted with cross-chain bridge program ${prog.programId}.`,
    });
  }

  if (dustingCount > 0) {
    signals.push({
      code: "INBOUND_DUSTING_PATTERN",
      severity: "medium",
      weight: 15,
      label: `Micro-SOL Dusting (${dustingCount} tx)`,
      detail: `Received ${dustingCount} unsolicited inbound SOL transfer(s) <= 0.00005 SOL without signing.`,
    });
  }

  if (validTimestamps.length >= 6) {
    const minTs = Math.min(...validTimestamps);
    const maxTs = Math.max(...validTimestamps);
    if (maxTs - minTs <= 60) {
      signals.push({
        code: "RAPID_BURST_CADENCE",
        severity: "low",
        weight: 10,
        label: `High-Frequency Burst (${validTimestamps.length} txs / ${Math.max(1, maxTs - minTs)}s)`,
        detail: `${validTimestamps.length} confirmed transactions clustered inside a ${Math.max(1, maxTs - minTs)}s window.`,
      });
    }
  }

  const rawScore = signals.reduce((sum, s) => sum + s.weight, 0);
  const riskScore = Math.min(100, rawScore);

  return {
    address: clean,
    directScreening,
    riskScore,
    riskLevel: classifyRiskLevel(riskScore),
    rpcAvailable,
    transactionsScanned: txs.filter((t) => t.tx !== null).length,
    upstreamFundersChecked: checkedFunders.size,
    sanctionedCounterparties: Array.from(sanctionedMap.values()),
    flaggedPrograms: Array.from(flaggedProgramCounts.values()).map(
      ({ programId, name, category, count }) => ({ programId, name, category, count }),
    ),
    signals,
    hopTraces,
    layerStatus,
    checkedAt,
  };
}

export interface MultiFactorPaymentScreenResult {
  allowed: boolean;
  blockedAddress?: string | undefined;
  relation?: "sender" | "fee_payer" | "co_signer" | "1_hop_funder" | undefined;
  screeningResult?: AmlScreeningResult | undefined;
  upstreamFunderSignature?: string | undefined;
}

/**
 * Multi-factor Gate 2 payment settlement check:
 *   1. Screens `senderAddress`, `feePayerAddress`, and `involvedAddresses` directly.
 *   2. Performs bounded 1-hop upstream SOL funder trace on `senderAddress` (last 5 txs)
 *      to detect peel-chain / burner-wallet funding from OFAC or blocklisted wallets.
 *      Degrades fail-open on RPC failure so unmocked test stubs or temporary RPC drops
 *      never block legitimate non-sanctioned payments.
 */
export async function screenPaymentTxMultiFactor(input: {
  senderAddress: string;
  feePayerAddress?: string | undefined;
  involvedAddresses?: string[] | undefined;
  rpcConfig?: RpcConfig | null | undefined;
  fetchImpl?: typeof fetch | undefined;
  env?: Record<string, string | undefined> | undefined;
  amlScreener?: MinimalAmlScreener | undefined;
}): Promise<MultiFactorPaymentScreenResult> {
  const env = input.env ?? (typeof process !== "undefined" ? process.env : {});
  const fetchImpl = input.fetchImpl ?? fetch;
  const fallbackTs = new Date().toISOString();
  const screener: (addr: string) => Promise<AmlScreeningResult> = input.amlScreener
    ? async (addr: string) => normalizeScreenerVerdict(await input.amlScreener!(addr), fallbackTs)
    : (addr: string) =>
        screenSolanaAddressAml(addr, {
          context: "payment_settlement",
          env,
          fetchImpl,
        });

  // 1. Screen primary sender + co-signers / transaction participants
  const partyList: Array<{ address: string; relation: MultiFactorPaymentScreenResult["relation"] }> = [
    { address: input.senderAddress, relation: "sender" },
  ];
  if (input.feePayerAddress && input.feePayerAddress !== input.senderAddress) {
    partyList.push({ address: input.feePayerAddress, relation: "fee_payer" });
  }
  for (const addr of input.involvedAddresses ?? []) {
    if (addr && addr !== input.senderAddress && addr !== input.feePayerAddress) {
      partyList.push({ address: addr, relation: "co_signer" });
    }
  }

  for (const party of partyList) {
    const verdict = await screener(party.address);
    if (!verdict.allowed) {
      return {
        allowed: false,
        blockedAddress: party.address,
        relation: party.relation,
        screeningResult: verdict,
      };
    }
  }

  // 2. Bounded 1-hop upstream source-of-funds check on senderAddress
  if (input.rpcConfig) {
    try {
      const report = await traceWalletAmlExposure(input.senderAddress, {
        context: "payment_settlement",
        rpcConfig: input.rpcConfig,
        fetchImpl,
        env,
        maxTxs: 5,
        skipLiveFeedRefresh: true,
        skipDbLookup: true,
        skipScorechain: true,
        ...(input.amlScreener ? { amlScreener: input.amlScreener } : {}),
      });

      const criticalUpstream = report.sanctionedCounterparties.find(
        (hit) => hit.relation === "1_hop_funder" || hit.relation === "co_signer",
      );
      if (criticalUpstream) {
        const blockResult: AmlScreeningResult = {
          allowed: false,
          sanctioned: true,
          riskLevel: "critical",
          layer: "ofac_sdn_local",
          entityName: criticalUpstream.entityName,
          program: criticalUpstream.program,
          reason:
            criticalUpstream.relation === "1_hop_funder"
              ? `Payment blocked: sender wallet received upstream SOL funding from restricted entity ${criticalUpstream.entityName} (${criticalUpstream.address}).`
              : `Payment blocked: sender co-signed recently with restricted entity ${criticalUpstream.entityName} (${criticalUpstream.address}).`,
          checkedAt: report.checkedAt,
        };
        await recordAmlAuditEvent(criticalUpstream.address, blockResult, "payment_settlement");
        return {
          allowed: false,
          blockedAddress: criticalUpstream.address,
          relation: criticalUpstream.relation === "1_hop_funder" ? "1_hop_funder" : "co_signer",
          screeningResult: blockResult,
          upstreamFunderSignature: criticalUpstream.signature,
        };
      }
    } catch {
      // Non-fatal: fail open on 1-hop RPC trace error if direct parties passed
    }
  }

  return { allowed: true };
}
