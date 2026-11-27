/**
 * RPC Economy — pure, dependency-free credit accounting for the Observation Mesh.
 *
 * WHY THIS EXISTS
 * ---------------
 * RPC credits are CADELYT's variable cost of goods sold. Every design decision
 * that removes a read must be provable, otherwise "we saved credits" is a claim
 * nobody can audit. This module is the single ledger of record for:
 *
 *   - credits SPENT  (one weighted unit per outbound JSON-RPC call),
 *   - credits SAVED  (cache hits, single-flight coalescing, shared observations),
 *   - observations reused across tenants,
 *   - per-method breakdowns.
 *
 * It is deliberately pure (no `node:`, no Supabase, no network) so it can be
 * imported from the RPC layer, the ingestion worker, server functions and the
 * public metrics endpoint without creating a cycle. Lifetime counters are also
 * drained into Postgres by `rpc-economy-ledger.server.ts`, which is what makes
 * the numbers survive serverless instance recycling.
 *
 * HONESTY RULES
 * -------------
 *  - A saved credit is only counted when a call was actually avoided, never
 *    when a request merely failed.
 *  - The default weight is 1 credit per RPC call. QuickNode bills most standard
 *    Solana JSON-RPC methods at one API credit; providers that weight methods
 *    differently can override via `RPC_CREDIT_WEIGHTS_JSON`.
 *  - The USD estimate is opt-in via `RPC_CREDIT_USD`; when unset the endpoint
 *    reports credits only rather than inventing a price.
 */

export type RpcProviderClass = "shared" | "dedicated";

export type RpcEconomyMethodBreakdown = {
  spent: number;
  saved: number;
};

export type RpcEconomySnapshot = {
  startedAt: string;
  uptimeMs: number;
  spentCredits: number;
  savedCredits: number;
  /**
   * saved / (spent + saved). 0 when nothing has happened; 1 when every read
   * was served without touching the node.
   */
  savedRatio: number;
  observationsReused: number;
  cacheHits: number;
  coalescedCalls: number;
  budgetRejections: number;
  byMethod: Record<string, RpcEconomyMethodBreakdown>;
};

export type RpcEconomyLedgerEntry = {
  kind: "spent" | "saved" | "reuse";
  provider: RpcProviderClass;
  method: string;
  events: number;
  credits: number;
};

/**
 * Relative credit weight per JSON-RPC method.
 *
 * Defaults to 1 for every method: QuickNode's standard Solana JSON-RPC billing
 * is per call, not per byte. `RPC_CREDIT_WEIGHTS_JSON` accepts a JSON object
 * such as `{"getProgramAccounts":10}` when a plan or provider differs.
 */
export const DEFAULT_RPC_CREDIT_WEIGHT = 1;

export const DEFAULT_RPC_METHOD_WEIGHTS: Readonly<Record<string, number>> = {
  getSignaturesForAddress: 1,
  getTransaction: 1,
  getBalance: 1,
  getTokenAccountsByOwner: 1,
  getMultipleAccounts: 1,
  getAccountInfo: 1,
  getGenesisHash: 1,
  getSlot: 1,
};

/**
 * Parses a provider weight override from an environment object.
 *
 * Invalid JSON or non-positive values are ignored rather than thrown: a typo in
 * an optional cost knob must never take the monitoring pipeline down.
 */
export function parseRpcMethodWeights(
  env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
): Record<string, number> {
  const weights: Record<string, number> = { ...DEFAULT_RPC_METHOD_WEIGHTS };
  const raw = env["RPC_CREDIT_WEIGHTS_JSON"]?.trim();
  if (!raw) return weights;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return weights;
    for (const [method, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 1_000) {
        weights[method] = value;
      }
    }
  } catch {
    // Ignore malformed overrides; defaults remain authoritative.
  }
  return weights;
}

let cachedWeights: Record<string, number> | null = null;
let cachedWeightsKey: string | null = null;

/** Returns the effective weight for one method, with env override support. */
export function rpcCreditWeight(
  method: string,
  env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
): number {
  const raw = env["RPC_CREDIT_WEIGHTS_JSON"]?.trim() ?? "";
  if (cachedWeights === null || cachedWeightsKey !== raw) {
    cachedWeights = parseRpcMethodWeights(env);
    cachedWeightsKey = raw;
  }
  return cachedWeights[method] ?? DEFAULT_RPC_CREDIT_WEIGHT;
}

// ---------------------------------------------------------------------------
// In-process counters
// ---------------------------------------------------------------------------

type MutableCounters = {
  startedAtMs: number;
  spentByMethod: Map<string, number>;
  savedByMethod: Map<string, number>;
  observationsReused: number;
  cacheHits: number;
  coalescedCalls: number;
  budgetRejections: number;
};

function emptyCounters(): MutableCounters {
  return {
    startedAtMs: Date.now(),
    spentByMethod: new Map(),
    savedByMethod: new Map(),
    observationsReused: 0,
    cacheHits: 0,
    coalescedCalls: 0,
    budgetRejections: 0,
  };
}

let counters: MutableCounters = emptyCounters();

/**
 * Pending deltas since the last ledger flush.
 *
 * Keys are `${kind}|${provider}|${method}` so a single flush can describe every
 * provider class without the registry having to know about credentials.
 */
type PendingCounters = Map<string, RpcEconomyLedgerEntry>;
let pending: PendingCounters = new Map();

function bumpPending(
  kind: RpcEconomyLedgerEntry["kind"],
  provider: RpcProviderClass,
  method: string,
  events: number,
  credits: number,
): void {
  const key = `${kind}|${provider}|${method}`;
  const existing = pending.get(key);
  if (existing) {
    existing.events += events;
    existing.credits += credits;
    return;
  }
  pending.set(key, { kind, provider, method, events, credits });
}

function bumpMap(map: Map<string, number>, key: string, delta: number): void {
  map.set(key, (map.get(key) ?? 0) + delta);
}

/** Records one outbound JSON-RPC call. Called for every attempt, including retries. */
export function recordRpcCall(
  method: string,
  provider: RpcProviderClass = "shared",
  credits: number = rpcCreditWeight(method),
): void {
  bumpMap(counters.spentByMethod, method, credits);
  bumpPending("spent", provider, method, 1, credits);
}

/**
 * Records that `count` calls were avoided.
 *
 * `reason` distinguishes an in-process cache hit from a single-flight
 * coalescing join; both are real savings but they are different exploits of the
 * same fact, and investors deserve the distinction.
 */
export function recordRpcCreditsSaved(
  method: string,
  count = 1,
  reason: "cache" | "coalesced" | "observation" | "deferred" = "cache",
): void {
  if (count <= 0) return;
  const credits = rpcCreditWeight(method) * count;
  bumpMap(counters.savedByMethod, method, credits);
  if (reason === "cache") counters.cacheHits += count;
  else if (reason === "coalesced") counters.coalescedCalls += count;
  else if (reason === "observation") counters.observationsReused += count;
  bumpPending("saved", "shared", method, count, credits);
}

/** Records cross-tenant observations reused from the shared fact store. */
export function recordObservationReuse(count = 1): void {
  if (count <= 0) return;
  counters.observationsReused += count;
  const credits = rpcCreditWeight("getTransaction") * count;
  bumpMap(counters.savedByMethod, "getTransaction", credits);
  bumpPending("reuse", "shared", "observation", count, credits);
}

/** Records a read refused by the credit treasury before it reached the node. */
export function recordBudgetRejection(count = 1): void {
  if (count <= 0) return;
  counters.budgetRejections += count;
}

/** Current process-local snapshot. Safe to expose publicly: no host or key data. */
export function getRpcEconomySnapshot(nowMs: number = Date.now()): RpcEconomySnapshot {
  let spentCredits = 0;
  let savedCredits = 0;
  const methods = new Set<string>([
    ...counters.spentByMethod.keys(),
    ...counters.savedByMethod.keys(),
  ]);
  const byMethod: Record<string, RpcEconomyMethodBreakdown> = {};

  for (const method of methods) {
    const spent = counters.spentByMethod.get(method) ?? 0;
    const saved = counters.savedByMethod.get(method) ?? 0;
    spentCredits += spent;
    savedCredits += saved;
    byMethod[method] = { spent, saved };
  }

  const total = spentCredits + savedCredits;
  return {
    startedAt: new Date(counters.startedAtMs).toISOString(),
    uptimeMs: Math.max(0, nowMs - counters.startedAtMs),
    spentCredits,
    savedCredits,
    savedRatio: total > 0 ? savedCredits / total : 0,
    observationsReused: counters.observationsReused,
    cacheHits: counters.cacheHits,
    coalescedCalls: counters.coalescedCalls,
    budgetRejections: counters.budgetRejections,
    byMethod,
  };
}

/**
 * Returns pending ledger entries and clears them.
 *
 * Called by the server-side ledger flusher. Draining is atomic in a single
 * process, but two serverless instances may each hold a share of the traffic;
 * Postgres accumulates their entries by `(day, kind, provider, method)`.
 */
export function drainRpcEconomyPending(): RpcEconomyLedgerEntry[] {
  const entries = [...pending.values()];
  pending = new Map();
  return entries;
}

/** Peek at pending entries without clearing them (tests and diagnostics). */
export function peekRpcEconomyPending(): RpcEconomyLedgerEntry[] {
  return [...pending.values()];
}

/** Resets all process-local counters (tests and process recycling). */
export function resetRpcEconomy(): void {
  counters = emptyCounters();
  pending = new Map();
}

/**
 * Converts credits into USD only when a price is explicitly configured.
 * Returns null rather than assuming a provider price.
 */
export function estimateUsdSaved(
  credits: number,
  usdPerCredit: number | null | undefined,
): number | null {
  if (usdPerCredit === null || usdPerCredit === undefined) return null;
  if (!Number.isFinite(usdPerCredit) || usdPerCredit < 0) return null;
  if (!Number.isFinite(credits) || credits <= 0) return 0;
  return Number((credits * usdPerCredit).toFixed(6));
}

/** Parses `RPC_CREDIT_USD`; returns null when unset or invalid. */
export function readUsdPerCredit(
  env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
): number | null {
  const raw = env["RPC_CREDIT_USD"]?.trim();
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

// ---------------------------------------------------------------------------
// Per-run credit treasury
// ---------------------------------------------------------------------------

export type CreditBudgetOptions = {
  /** Maximum weighted credits this run may spend. 0 or negative disables the guard. */
  credits: number;
  /** Optional label used in diagnostics only. Never contains credentials. */
  label?: string;
};

/**
 * A bounded, per-run budget.
 *
 * This is intentionally NOT a global distributed budget: a Postgres round-trip
 * per RPC call would cost more than the credit it guards. The global daily cap
 * lives in the ledger (checked once per cron run), while this class protects a
 * single request/run from runaway detail fetching.
 */
export class CreditBudget {
  readonly label: string;
  private readonly limit: number;
  private used = 0;

  constructor(options: CreditBudgetOptions) {
    this.limit = Number.isFinite(options.credits) ? Math.max(0, options.credits) : 0;
    this.label = options.label ?? "run";
  }

  get enabled(): boolean {
    return this.limit > 0;
  }

  get spent(): number {
    return this.used;
  }

  get remaining(): number {
    return this.enabled ? Math.max(0, this.limit - this.used) : Number.POSITIVE_INFINITY;
  }

  /** Attempts to reserve one call's weight. Returns false when exhausted. */
  tryConsume(method: string): boolean {
    if (!this.enabled) return true;
    const weight = rpcCreditWeight(method);
    if (this.used + weight > this.limit) {
      recordBudgetRejection();
      return false;
    }
    this.used += weight;
    return true;
  }
}

/** Reads `RPC_RUN_CREDIT_BUDGET`; 0 means disabled. */
export function readRunCreditBudget(
  env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
): number {
  const raw = env["RPC_RUN_CREDIT_BUDGET"]?.trim();
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

/** Reads `RPC_DAILY_CREDIT_BUDGET`; 0 means disabled. */
export function readDailyCreditBudget(
  env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
): number {
  const raw = env["RPC_DAILY_CREDIT_BUDGET"]?.trim();
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}
