/**
 * Server-only Solana JSON-RPC client.
 *
 * Deliberately dependency-free: the two methods we need
 * (`getSignaturesForAddress`, `getTransaction`) are plain JSON-RPC and are
 * implemented over `fetch` + Zod so that (a) no new package is required and
 * (b) the whole thing is testable without network access.
 *
 * SECURITY: this module reads `SOLANA_RPC_URL` from server-side env only.
 * It must never be imported from a route file or component. Call it from
 * server functions / `.server.ts` modules.
 */

import { z } from "zod";
import { recordRpcCall, recordRpcCreditsSaved } from "./rpc-economy";
import { SolanaRpcError, type RpcErrorKind } from "./rpc-errors";
import {
  DEFAULT_INITIAL_CAPACITY,
  DEFAULT_MAX_CAPACITY,
  DEFAULT_MAX_QUEUE_DEPTH,
  MAX_CAPACITY_HARD_LIMIT,
  MIN_CAPACITY,
  MIN_USEFUL_READ_MS,
  RpcReadPlane,
  type RpcReadContext,
} from "./rpc-right-of-way";
import { getRpcReadContext } from "./rpc-read-context.server";

export { SolanaRpcError, type RpcErrorKind } from "./rpc-errors";

/** Hard ceiling so a bad response can never balloon memory. */
const MAX_SIGNATURES_PER_PAGE = 1000;
export const DEFAULT_ACTIVITY_LIMIT = 25;
export const MAX_ACTIVITY_LIMIT = 100;

const DEFAULT_TIMEOUT_MS = 12_000;

// `SolanaRpcError` / `RpcErrorKind` live in `rpc-errors.ts` so the read-plane
// scheduler can throw typed errors without importing this transport module
// (which would create an ESM cycle). They are re-exported above, so every
// existing importer keeps working unchanged.

export type RpcTier = "free" | "pro";

export type RpcConfigOptions = {
  isPro?: boolean | undefined;
  tier?: RpcTier | undefined;
};

export type RpcConfig = {
  url: string;
  host: string;
  timeoutMs: number;
  tier?: RpcTier;
  isDedicated?: boolean;
};

/**
 * Reads RPC configuration from the server environment.
 * Supports tier-gated routing:
 *  - Pro VIP users route to dedicated private endpoints (`SOLANA_RPC_URL_PRO` / `SOLANA_PRO_RPC_URL`).
 *  - Free / Standard users route to free endpoints (`SOLANA_RPC_URL_FREE` / `SOLANA_FREE_RPC_URL` / `SOLANA_RPC_URL`).
 * Returns null when unconfigured so callers can surface a clear error rather
 * than fabricating data.
 */
export function readRpcConfig(
  env: Record<string, string | undefined> = process.env,
  options?: boolean | RpcConfigOptions,
): RpcConfig | null {
  const isPro =
    typeof options === "boolean" ? options : Boolean(options?.isPro || options?.tier === "pro");
  const tier: RpcTier = isPro ? "pro" : "free";

  let raw: string | undefined;
  let isDedicated = false;

  if (isPro) {
    raw = env["SOLANA_RPC_URL_PRO"]?.trim() || env["SOLANA_PRO_RPC_URL"]?.trim();
    if (raw) {
      isDedicated = true;
    } else {
      raw = env["SOLANA_RPC_URL"]?.trim();
    }
  } else {
    raw =
      env["SOLANA_RPC_URL_FREE"]?.trim() ||
      env["SOLANA_FREE_RPC_URL"]?.trim() ||
      env["SOLANA_RPC_URL"]?.trim();
  }

  if (!raw) return null;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    const varName = isDedicated ? "SOLANA_RPC_URL_PRO" : "SOLANA_RPC_URL";
    throw new SolanaRpcError("not_configured", `${varName} is not a valid URL.`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    const varName = isDedicated ? "SOLANA_RPC_URL_PRO" : "SOLANA_RPC_URL";
    throw new SolanaRpcError("not_configured", `${varName} must use http(s).`);
  }

  const defaultTimeout = isPro ? 6_000 : DEFAULT_TIMEOUT_MS;
  const timeoutRaw = Number(env["SOLANA_RPC_TIMEOUT_MS"]);
  const timeoutMs =
    Number.isFinite(timeoutRaw) && timeoutRaw > 0 && timeoutRaw <= 60_000
      ? timeoutRaw
      : defaultTimeout;

  return { url: raw, host: parsed.host, timeoutMs, tier, isDedicated };
}

/**
 * Reads WebSocket RPC configuration with tier-gated routing support.
 */
export function readRpcWssConfig(
  env: Record<string, string | undefined> = process.env,
  options?: boolean | RpcConfigOptions,
): { url: string; host: string; tier: RpcTier; isDedicated: boolean } | null {
  const isPro =
    typeof options === "boolean" ? options : Boolean(options?.isPro || options?.tier === "pro");
  const tier: RpcTier = isPro ? "pro" : "free";

  let raw: string | undefined;
  let isDedicated = false;

  if (isPro) {
    raw = env["SOLANA_WSS_URL_PRO"]?.trim() || env["SOLANA_PRO_WSS_URL"]?.trim();
    if (raw) {
      isDedicated = true;
    } else {
      raw = env["SOLANA_WSS_URL"]?.trim();
    }
  } else {
    raw =
      env["SOLANA_WSS_URL_FREE"]?.trim() ||
      env["SOLANA_FREE_WSS_URL"]?.trim() ||
      env["SOLANA_WSS_URL"]?.trim();
  }

  if (!raw) {
    const httpRpc = readRpcConfig(env, options);
    if (!httpRpc) return null;
    try {
      const parsed = new URL(httpRpc.url);
      const protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
      raw = `${protocol}//${parsed.host}${parsed.pathname}${parsed.search}`;
      isDedicated = Boolean(httpRpc.isDedicated);
    } catch {
      return null;
    }
  }

  try {
    const parsed = new URL(raw);
    return { url: raw, host: parsed.host, tier, isDedicated };
  } catch {
    return null;
  }
}

/** Never leak a provider API key embedded in the URL path or query. */
export function redactUrl(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.protocol}//${u.host}`;
  } catch {
    return "<invalid-url>";
  }
}

const signatureInfoSchema = z.object({
  signature: z.string(),
  slot: z.number().optional(),
  blockTime: z.number().nullable().optional(),
  err: z.unknown().nullable().optional(),
  memo: z.string().nullable().optional(),
});

const signaturesResultSchema = z.array(signatureInfoSchema);

const tokenBalanceSchema = z
  .object({
    accountIndex: z.number(),
    mint: z.string(),
    owner: z.string().optional(),
    programId: z.string().optional(),
    uiTokenAmount: z
      .object({
        amount: z.string(),
        decimals: z.number(),
        uiAmount: z.number().nullable().optional(),
        uiAmountString: z.string().optional(),
      })
      .passthrough(),
  })
  .passthrough();

/**
 * One entry of `message.instructions` under `encoding: "jsonParsed"`.
 *
 * SECURITY: payment verification needs `program`, `parsed.type` and
 * `parsed.info` to attribute a native-SOL transfer. These are modelled
 * explicitly so a schema change cannot silently strip the evidence a verifier
 * relies on. Compiled (non-parsed) instructions simply lack `parsed`.
 */
const parsedInstructionSchema = z.object({
  program: z.string().optional(),
  programId: z.string().optional(),
  parsed: z
    .object({
      type: z.string().optional(),
      info: z.record(z.unknown()).optional(),
    })
    .passthrough()
    .optional(),
  accounts: z.array(z.string().nullable()).optional(),
  stackHeight: z.number().nullable().optional(),
});

export type JsonParsedInstruction = z.infer<typeof parsedInstructionSchema>;

const transactionResultSchema = z
  .object({
    slot: z.number().optional(),
    blockTime: z.number().nullable().optional(),
    /**
     * `"legacy"` or a number. Required to prove the transaction version is one we
     * understand; a missing value is treated as unknown by the payment verifier.
     */
    version: z.union([z.string(), z.number()]).optional(),
    transaction: z
      .object({
        message: z
          .object({
            accountKeys: z.array(
              z.union([
                z.string(),
                z
                  .object({
                    pubkey: z.string(),
                    signer: z.boolean().optional(),
                    writable: z.boolean().optional(),
                    source: z.string().optional(),
                  })
                  .passthrough(),
              ]),
            ),
            instructions: z.array(z.unknown()).optional(),
            recentBlockhash: z.string().optional(),
            /**
             * Accounts resolved from an address lookup table. When non-empty, the
             * full account list (`accountKeys`) already includes them, but the
             * on-chain encoding does not, so attribution by index is ambiguous.
             */
            loadedAddresses: z
              .object({
                writable: z.array(z.string()).optional(),
                readonly: z.array(z.string()).optional(),
              })
              .passthrough()
              .optional(),
          })
          .passthrough()
          .optional(),
        signatures: z.array(z.string()).optional(),
      })
      .passthrough()
      .optional(),
    meta: z
      .object({
        err: z.unknown().nullable().optional(),
        fee: z.number().optional(),
        preBalances: z.array(z.number()).nullish(),
        postBalances: z.array(z.number()).nullish(),
        preTokenBalances: z.array(tokenBalanceSchema).nullish(),
        postTokenBalances: z.array(tokenBalanceSchema).nullish(),
        innerInstructions: z.array(z.unknown()).nullish(),
      })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();

export type SignatureInfo = z.infer<typeof signatureInfoSchema>;
export type RawTransaction = z.infer<typeof transactionResultSchema>;

type JsonRpcResponse = {
  result?: unknown;
  error?: { code?: number; message?: string };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Metrics tracking for process-local QuickNode RPC traffic.
 * Note: These metrics are process-local to the running Node.js instance.
 */
export interface RpcMetrics {
  activeRequests: number;
  queueDepth: number;
  totalRequests: number;
  retriesCount: number;
  rateLimitResponses: number;
  queueFullRejections: number;
}

const rpcMetrics: RpcMetrics = {
  activeRequests: 0,
  queueDepth: 0,
  totalRequests: 0,
  retriesCount: 0,
  rateLimitResponses: 0,
  queueFullRejections: 0,
};

export function getRpcMetrics(): RpcMetrics {
  return { ...rpcMetrics };
}

export function resetRpcMetrics(): void {
  rpcMetrics.activeRequests = 0;
  rpcMetrics.queueDepth = 0;
  rpcMetrics.totalRequests = 0;
  rpcMetrics.retriesCount = 0;
  rpcMetrics.rateLimitResponses = 0;
  rpcMetrics.queueFullRejections = 0;
}

/**
 * Parses standard HTTP Retry-After header values:
 * 1. Delta-seconds (e.g. "5" -> 5000 ms)
 * 2. HTTP-date (RFC 7231 / IMF-fixdate e.g. "Wed, 21 Oct 2026 07:28:00 GMT")
 * Also inspects provider-specific reset headers where format is verified.
 */
export function parseRetryAfterHeader(
  retryAfterHeader: string | null | undefined,
  resetHeader?: string | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (retryAfterHeader) {
    const trimmed = retryAfterHeader.trim();
    if (/^\d+$/.test(trimmed)) {
      const seconds = parseInt(trimmed, 10);
      if (Number.isFinite(seconds) && seconds >= 0) {
        return seconds * 1000;
      }
    }
    const parsedDate = Date.parse(trimmed);
    if (!Number.isNaN(parsedDate)) {
      const diff = parsedDate - nowMs;
      return diff > 0 ? diff : 0;
    }
  }

  if (resetHeader) {
    const trimmed = resetHeader.trim();
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const num = parseFloat(trimmed);
      if (Number.isFinite(num) && num > 0) {
        // If Unix epoch timestamp in seconds (>= 1,000,000,000)
        if (num >= 1_000_000_000) {
          const diff = Math.floor(num * 1000) - nowMs;
          return diff > 0 ? diff : 0;
        }
        // If delta seconds
        return Math.floor(num * 1000);
      }
    }
  }

  return null;
}

export const BASE_BACKOFF_DELAY_MS = 250;
export const MAX_BACKOFF_DELAY_MS = 3000;
export const MAX_RPC_RETRIES = 3;

/**
 * Calculates exponential backoff with full jitter.
 * Formula: random_between(0, min(MAX, BASE * 2^(attempt - 1)))
 * If Retry-After is supplied, bounds it and adds small jitter.
 */
export function calculateBackoffDelay(
  attempt: number,
  retryAfterMs: number | null | undefined,
  baseDelayMs: number = BASE_BACKOFF_DELAY_MS,
  maxDelayMs: number = MAX_BACKOFF_DELAY_MS,
): number {
  if (retryAfterMs !== null && retryAfterMs !== undefined && retryAfterMs >= 0) {
    const jitter = Math.floor(Math.random() * 50);
    return Math.min(maxDelayMs, Math.max(0, retryAfterMs) + jitter);
  }
  const cap = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, Math.max(0, attempt - 1)));
  return Math.floor(Math.random() * cap);
}

/**
 * Determines if an RPC error is a transient failure eligible for retry.
 */
export function isRetryableRpcError(error: unknown): boolean {
  if (!(error instanceof SolanaRpcError)) {
    return error instanceof Error && (error.name === "TypeError" || error.name === "FetchError");
  }

  // 1. Rate limits (429) are transient and retryable
  if (error.kind === "rate_limited" || error.status === 429) {
    return true;
  }

  // 2. Network errors are transient
  if (error.kind === "network") {
    return true;
  }

  // 3. Transient 5xx server errors (502 Bad Gateway, 503 Service Unavailable, 504 Gateway Timeout)
  if (
    (error.kind === "rpc_error" || (error.kind as string) === "upstream_error") &&
    error.status &&
    [502, 503, 504].includes(error.status)
  ) {
    return true;
  }

  // 4. Timeouts can be retried if budget allows
  if (error.kind === "timeout") {
    return true;
  }

  // Permanent errors: 400, 401, 403, 404, malformed, not_configured
  return false;
}

/**
 * Fair, bounded process-local semaphore limiting concurrent outbound QuickNode HTTP requests.
 *
 * IMPORTANT: This limiter is process-local to the running Node.js runtime.
 * In serverless environments (e.g. Vercel), instances scale horizontally; this is not a global distributed lock.
 */
export class RpcConcurrencyLimiter {
  private activeCount = 0;
  private readonly queue: Array<{
    resolve: (release: () => void) => void;
    reject: (err: Error) => void;
    signal?: AbortSignal | undefined;
    cleanupSignal?: (() => void) | undefined;
  }> = [];

  constructor(
    private maxConcurrent = 10,
    private maxQueueDepth = 100,
  ) {}

  setMaxConcurrent(limit: number): void {
    this.maxConcurrent = Math.max(1, limit);
  }

  setMaxQueueDepth(depth: number): void {
    this.maxQueueDepth = Math.max(1, depth);
  }

  getActiveCount(): number {
    return this.activeCount;
  }

  getQueueDepth(): number {
    return this.queue.length;
  }

  async execute<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const release = await this.acquire(signal);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      throw new SolanaRpcError(
        "timeout",
        "RPC request was aborted before acquiring semaphore slot.",
      );
    }

    if (this.activeCount < this.maxConcurrent) {
      this.activeCount++;
      rpcMetrics.activeRequests = this.activeCount;
      return this.createRelease();
    }

    if (this.queue.length >= this.maxQueueDepth) {
      rpcMetrics.queueFullRejections++;
      throw new SolanaRpcError(
        "rate_limited",
        "RPC concurrency queue depth limit reached. Try again shortly.",
        429,
      );
    }

    return new Promise<() => void>((resolve, reject) => {
      let cleanupSignal: (() => void) | undefined;
      const item = {
        resolve,
        reject,
        signal,
        cleanupSignal: undefined as (() => void) | undefined,
      };

      if (signal) {
        const onAbort = () => {
          const idx = this.queue.indexOf(item);
          if (idx !== -1) {
            this.queue.splice(idx, 1);
            rpcMetrics.queueDepth = this.queue.length;
            reject(new SolanaRpcError("timeout", "RPC request aborted while queued in semaphore."));
          }
        };
        signal.addEventListener("abort", onAbort, { once: true });
        cleanupSignal = () => signal.removeEventListener("abort", onAbort);
        item.cleanupSignal = cleanupSignal;
      }

      this.queue.push(item);
      rpcMetrics.queueDepth = this.queue.length;
    });
  }

  private createRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.activeCount = Math.max(0, this.activeCount - 1);
      rpcMetrics.activeRequests = this.activeCount;

      while (this.queue.length > 0) {
        const next = this.queue.shift()!;
        rpcMetrics.queueDepth = this.queue.length;
        if (next.cleanupSignal) next.cleanupSignal();

        if (next.signal?.aborted) {
          next.reject(new SolanaRpcError("timeout", "RPC request aborted while queued."));
          continue;
        }

        this.activeCount++;
        rpcMetrics.activeRequests = this.activeCount;
        next.resolve(this.createRelease());
        break;
      }
    };
  }
}

export const defaultRpcLimiter = new RpcConcurrencyLimiter(10, 100);

/**
 * Structural interface shared by the legacy semaphore and the Right-of-Way
 * read plane. Keeping it narrow is what allows a zero-risk rollout: tests and
 * callers can keep injecting `RpcConcurrencyLimiter`, while the production
 * default gains deadline awareness.
 */
export type RpcAcquireLimiter = {
  acquire: (signal?: AbortSignal, context?: RpcReadContext) => Promise<() => void>;
  noteSuccess?: () => void;
  noteRateLimited?: () => void;
};

function readBoundedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}

const readPlaneCeiling = readBoundedInt(
  process.env["RPC_MAX_CONCURRENCY"],
  DEFAULT_MAX_CAPACITY,
  MIN_CAPACITY,
  MAX_CAPACITY_HARD_LIMIT,
);
const readPlaneInitial = Math.min(
  readBoundedInt(
    process.env["RPC_INITIAL_CONCURRENCY"],
    DEFAULT_INITIAL_CAPACITY,
    MIN_CAPACITY,
    MAX_CAPACITY_HARD_LIMIT,
  ),
  readPlaneCeiling,
);

/**
 * Process-wide Right-of-Way read plane.
 *
 * Replaces the FIFO semaphore as the default gate for outbound reads:
 *
 *   - interactive traffic is scheduled ahead of bulk work,
 *   - a read that cannot meet its inherited deadline is refused *before* it
 *     occupies a slot (the caller serves saved data instead of hanging),
 *   - capacity adapts with AIMD to the provider's real 429 ceiling.
 *
 * `RPC_MAX_CONCURRENCY` is the hard ceiling (default 20); `RPC_INITIAL_CONCURRENCY`
 * is the starting point (default 10). Setting the ceiling to the old constant
 * (10) reproduces the previous steady state without the FIFO pathology.
 */
export const defaultReadPlane = new RpcReadPlane({
  initialCapacity: readPlaneInitial,
  maxCapacity: readPlaneCeiling,
  maxQueueDepth: readBoundedInt(
    process.env["RPC_MAX_QUEUE_DEPTH"],
    DEFAULT_MAX_QUEUE_DEPTH,
    1,
    2_000,
  ),
  serviceTimeMs: readBoundedInt(process.env["RPC_SERVICE_TIME_MS"], 250, 1, 60_000),
  metrics: rpcMetrics,
});

/** Aggregate, non-secret scheduling state for `/api/rpc-economy`. */
export function getRpcReadPlaneSnapshot(): ReturnType<RpcReadPlane["snapshot"]> {
  return defaultReadPlane.snapshot();
}

/**
 * Releases an error response body without buffering it.
 *
 * WHY: on a 429/5xx storm every attempt otherwise leaves an unread body on the
 * socket. Under undici that pins the connection and its buffers until GC; a
 * long storm can accumulate hundreds of them. `cancel()` is best-effort (the
 * body may be absent, locked, or already consumed) and must never throw into
 * the RPC error path.
 */
function discardResponseBody(response: Response): void {
  try {
    const body = response.body as
      (ReadableStream<Uint8Array> & { cancel?: () => Promise<void> }) | null | undefined;
    const cancellation = body?.cancel?.();
    if (cancellation && typeof cancellation.catch === "function") {
      void cancellation.catch(() => undefined);
    }
  } catch {
    // Nothing to release; never mask the original RPC error.
  }
}

export async function callRpc(
  config: RpcConfig,
  method: string,
  params: unknown[],
  fetchImpl: typeof fetch,
  limiter: RpcAcquireLimiter = defaultReadPlane,
  signal?: AbortSignal,
): Promise<unknown> {
  // DEADLINE INHERITANCE: this read inherits the lane/deadline of whichever
  // human request or job caused it. No context means machine work, which the
  // plane defaults to the bulk lane — it can never masquerade as human traffic.
  const readContext = getRpcReadContext();
  const release = await limiter.acquire(signal, readContext);

  // CREDIT ACCOUNTING: record the attempt at the point it is certain to reach
  // the node. A slot rejected by the semaphore never gets here, so a queue-full
  // rejection is not billed as spend. Retries are counted individually because
  // providers bill per attempt.
  recordRpcCall(method, config.isDedicated ? "dedicated" : "shared");

  try {
    rpcMetrics.totalRequests++;
    const controller = new AbortController();
    // A read may not outlive the deadline it inherited. A human-facing call
    // gets min(provider timeout, time left on the human's clock); otherwise the
    // 12s HTTP timeout can defeat the 1.5s scheduling guarantee.
    const deadlineRemainingMs = readContext
      ? readContext.deadlineAt - Date.now()
      : Number.POSITIVE_INFINITY;
    const timeoutMs = Math.max(1, Math.min(config.timeoutMs, deadlineRemainingMs));
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let onCallerAbort: (() => void) | undefined;

    if (signal) {
      if (signal.aborted) {
        controller.abort();
      } else {
        onCallerAbort = () => controller.abort();
        signal.addEventListener("abort", onCallerAbort, { once: true });
      }
    }

    let response: Response;
    try {
      response = await fetchImpl(config.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: controller.signal,
      });
    } catch (error) {
      if (signal?.aborted) {
        throw new SolanaRpcError("timeout", `RPC ${method} was aborted by caller.`);
      }
      if (error instanceof Error && error.name === "AbortError") {
        throw new SolanaRpcError("timeout", `RPC ${method} timed out after ${timeoutMs}ms.`);
      }
      throw new SolanaRpcError("network", `RPC ${method} failed: network error.`);
    } finally {
      clearTimeout(timer);
      if (signal && onCallerAbort) {
        signal.removeEventListener("abort", onCallerAbort);
      }
    }

    if (response.status === 401 || response.status === 403) {
      discardResponseBody(response);
      throw new SolanaRpcError(
        "unauthorized",
        `RPC ${method} rejected the configured credentials.`,
        response.status,
      );
    }

    if (response.status === 429) {
      rpcMetrics.rateLimitResponses++;
      const retryAfterHeader = response.headers?.get("retry-after");
      const resetHeader = response.headers?.get("x-ratelimit-reset");
      const retryAfterMs = parseRetryAfterHeader(retryAfterHeader, resetHeader);
      discardResponseBody(response);
      throw new SolanaRpcError(
        "rate_limited",
        `RPC ${method} was rate limited. Try again shortly.`,
        429,
        retryAfterMs,
      );
    }

    if ([502, 503, 504].includes(response.status)) {
      discardResponseBody(response);
      throw new SolanaRpcError(
        "rpc_error",
        `RPC ${method} returned transient server error HTTP ${response.status}.`,
        response.status,
      );
    }

    if (!response.ok) {
      discardResponseBody(response);
      throw new SolanaRpcError(
        "rpc_error",
        `RPC ${method} returned HTTP ${response.status}.`,
        response.status,
      );
    }

    let body: unknown;
    try {
      body =
        typeof response.clone === "function" && !response.bodyUsed
          ? await response.clone().json()
          : await response.json();
    } catch {
      throw new SolanaRpcError("malformed", `RPC ${method} returned a non-JSON body.`);
    }

    if (!isRecord(body)) {
      throw new SolanaRpcError("malformed", `RPC ${method} returned an unexpected payload.`);
    }
    const payload = body as JsonRpcResponse;

    if (payload.error) {
      const code = payload.error.code;
      if (code === 429 || code === -32005) {
        rpcMetrics.rateLimitResponses++;
        // Some providers (including QuickNode) report rate limits as a JSON-RPC
        // error inside an HTTP 200 response. The reset hint still arrives in the
        // HTTP headers, so parse it exactly like an HTTP 429 instead of backing
        // off blindly (or hammering the endpoint before the window resets).
        const retryAfterHeader = response.headers?.get("retry-after");
        const resetHeader = response.headers?.get("x-ratelimit-reset");
        const retryAfterMs = parseRetryAfterHeader(retryAfterHeader, resetHeader);
        throw new SolanaRpcError(
          "rate_limited",
          `RPC ${method} was rate limited.`,
          429,
          retryAfterMs,
        );
      }
      throw new SolanaRpcError(
        "rpc_error",
        `RPC ${method} error${code === undefined ? "" : ` (${code})`}.`,
      );
    }

    limiter.noteSuccess?.();
    return payload.result;
  } catch (error) {
    // AIMD: provider pushback is the ground truth for capacity. Report it so
    // the plane halves concurrency and drops speculative work before the next
    // wave of requests makes the 429 storm worse.
    if (error instanceof SolanaRpcError && error.kind === "rate_limited") {
      limiter.noteRateLimited?.();
    }
    throw error;
  } finally {
    release();
  }
}

/**
 * Executes a call with bounded exponential backoff on retryable transient errors (429 rate limit, 5xx, or network).
 * Supports standard Retry-After headers, decorrelated full jitter, and caller-specified abort signals.
 */
export async function callRpcWithRetry(
  config: RpcConfig,
  method: string,
  params: unknown[],
  fetchImpl: typeof fetch = fetch,
  maxRetries = MAX_RPC_RETRIES,
  options?: { signal?: AbortSignal; limiter?: RpcAcquireLimiter },
): Promise<unknown> {
  const limiter = options?.limiter ?? defaultReadPlane;
  const signal = options?.signal;
  let attempt = 0;
  let lastError: unknown = null;

  while (attempt <= maxRetries) {
    if (signal?.aborted) {
      throw new SolanaRpcError("timeout", `RPC ${method} aborted by caller.`);
    }

    try {
      return await callRpc(config, method, params, fetchImpl, limiter, signal);
    } catch (error) {
      lastError = error;
      attempt++;

      if (attempt <= maxRetries && isRetryableRpcError(error) && !signal?.aborted) {
        rpcMetrics.retriesCount++;
        const retryAfterMs = error instanceof SolanaRpcError ? error.retryAfterMs : null;
        let delayMs = calculateBackoffDelay(attempt, retryAfterMs);

        // DEADLINE INHERITANCE: never sleep past the caller's deadline. A
        // retry that lands after the human has given up is pure credit burn;
        // reject now so the caller serves saved data immediately.
        const readContext = getRpcReadContext();
        if (readContext) {
          const remainingMs = readContext.deadlineAt - Date.now();
          if (remainingMs <= MIN_USEFUL_READ_MS) {
            throw new SolanaRpcError(
              "deadline_exceeded",
              `RPC ${method} deadline expired before retry ${attempt}.`,
            );
          }
          delayMs = Math.min(delayMs, Math.max(0, remainingMs - MIN_USEFUL_READ_MS));
        }

        await new Promise<void>((resolve, reject) => {
          let settled = false;
          let sleepTimer: ReturnType<typeof setTimeout> | undefined;

          const finish = (fn: () => void) => {
            if (settled) return;
            settled = true;
            if (sleepTimer !== undefined) clearTimeout(sleepTimer);
            signal?.removeEventListener("abort", onAbort);
            fn();
          };

          function onAbort() {
            finish(() =>
              reject(new SolanaRpcError("timeout", `RPC ${method} aborted during retry backoff.`)),
            );
          }

          sleepTimer = setTimeout(() => finish(resolve), delayMs);
          signal?.addEventListener("abort", onAbort, { once: true });
          // `addEventListener` does not fire for an already-aborted signal, so
          // close the race where the caller aborts between the loop check and
          // listener registration.
          if (signal?.aborted) onAbort();
        });
        continue;
      }

      break;
    }
  }

  if (lastError instanceof SolanaRpcError && lastError.kind === "rate_limited") {
    throw new SolanaRpcError(
      "rate_limited",
      `RPC ${method} rate limit exceeded after ${attempt} attempts.`,
      429,
      lastError.retryAfterMs,
    );
  }

  throw lastError;
}

// Bounded in-memory RPC caches (immutable finalized/confirmed txs & short-TTL signatures)
const TX_CACHE_MAX_ENTRIES = 800;
const TX_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const SIG_CACHE_MAX_ENTRIES = 250;
const SIG_CACHE_TTL_MS = 12 * 1000; // 12 seconds

const txCache = new Map<string, { value: RawTransaction; expiresAt: number }>();
const txInFlight = new Map<string, Promise<RawTransaction | null>>();
const sigCache = new Map<string, { value: SignatureInfo[]; expiresAt: number }>();
const sigInFlight = new Map<string, Promise<SignatureInfo[]>>();

/** Clears RPC response caches (useful in tests). */
export function clearRpcCaches(): void {
  txCache.clear();
  txInFlight.clear();
  sigCache.clear();
  sigInFlight.clear();
}

function shouldUseRpcCache(fetchImpl: typeof fetch): boolean {
  const isVitest = typeof process !== "undefined" && Boolean(process.env["VITEST"]);
  return fetchImpl === fetch && !isVitest;
}

function setBoundedCache<T>(
  cache: Map<string, { value: T; expiresAt: number }>,
  key: string,
  value: T,
  ttlMs: number,
  maxEntries: number,
): void {
  if (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

/**
 * Fetches recent confirmed signatures for one address, newest first.
 * `limit` is clamped; the RPC call supports backward pagination via `options.before` and checkpoint stop via `options.until`.
 */
export async function getSignaturesForAddress(
  config: RpcConfig,
  address: string,
  limit: number,
  fetchImpl: typeof fetch = fetch,
  options?: { before?: string; until?: string },
): Promise<SignatureInfo[]> {
  const bounded = Math.max(1, Math.min(Math.floor(limit), MAX_SIGNATURES_PER_PAGE));
  const rpcOptions: Record<string, unknown> = { limit: bounded, commitment: "confirmed" };
  if (options?.before) rpcOptions["before"] = options.before;
  if (options?.until) rpcOptions["until"] = options.until;

  const useCache = shouldUseRpcCache(fetchImpl);
  const cacheKey = `${address}:${bounded}:${options?.before ?? ""}:${options?.until ?? ""}`;

  if (useCache) {
    const cached = sigCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      recordRpcCreditsSaved("getSignaturesForAddress", 1, "cache");
      return cached.value;
    }
    const existing = sigInFlight.get(cacheKey);
    if (existing) {
      recordRpcCreditsSaved("getSignaturesForAddress", 1, "coalesced");
      return existing;
    }
  }

  const promise = (async () => {
    const result = await callRpcWithRetry(
      config,
      "getSignaturesForAddress",
      [address, rpcOptions],
      fetchImpl,
    );

    const parsed = signaturesResultSchema.safeParse(result);
    if (!parsed.success) {
      throw new SolanaRpcError(
        "malformed",
        "getSignaturesForAddress returned an unexpected shape.",
      );
    }
    if (useCache) {
      setBoundedCache(sigCache, cacheKey, parsed.data, SIG_CACHE_TTL_MS, SIG_CACHE_MAX_ENTRIES);
    }
    return parsed.data;
  })();

  if (useCache) {
    sigInFlight.set(cacheKey, promise);
    try {
      return await promise;
    } finally {
      sigInFlight.delete(cacheKey);
    }
  }

  return promise;
}

/**
 * Fetches one transaction. Returns null when the RPC has no record of it
 * (pruned, or not yet available) — a normal, non-fatal outcome.
 */
export async function getTransaction(
  config: RpcConfig,
  signature: string,
  fetchImpl: typeof fetch = fetch,
  options?: { commitment?: "confirmed" | "finalized" },
): Promise<RawTransaction | null> {
  const commitment = options?.commitment ?? "confirmed";
  const useCache = shouldUseRpcCache(fetchImpl);
  const cacheKey = `${commitment}:${signature}`;

  if (useCache) {
    const cached = txCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      recordRpcCreditsSaved("getTransaction", 1, "cache");
      return cached.value;
    }
    const existing = txInFlight.get(cacheKey);
    if (existing) {
      recordRpcCreditsSaved("getTransaction", 1, "coalesced");
      return existing;
    }
  }

  const promise = (async () => {
    const result = await callRpcWithRetry(
      config,
      "getTransaction",
      [signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1, commitment }],
      fetchImpl,
    );

    if (result === null || result === undefined) return null;

    const parsed = transactionResultSchema.safeParse(result);
    if (!parsed.success) {
      throw new SolanaRpcError("malformed", "getTransaction returned an unexpected shape.");
    }
    if (useCache) {
      setBoundedCache(txCache, cacheKey, parsed.data, TX_CACHE_TTL_MS, TX_CACHE_MAX_ENTRIES);
    }
    return parsed.data;
  })();

  if (useCache) {
    txInFlight.set(cacheKey, promise);
    try {
      return await promise;
    } finally {
      txInFlight.delete(cacheKey);
    }
  }

  return promise;
}

// ===========================================================================
// RPC readiness probe
// ===========================================================================
//
// Purpose: prove the configured endpoint is usable BEFORE users discover it is
// not. Without this, a missing/expired/wrong-network SOLANA_RPC_URL produces a
// deploy that looks healthy while silently monitoring nothing.
//
// SECURITY: the probe never returns or logs the URL, the provider API key, or
// any credential. It reports only a coarse status plus the redacted host.

export type RpcReadinessStatus =
  "ok" | "not_configured" | "unauthorized" | "unreachable" | "wrong_network" | "error";

export type RpcReadiness = {
  status: RpcReadinessStatus;
  /** Redacted host only — never the path, query, or API key. */
  host: string | null;
  /** Round-trip duration of the probe call. */
  latencyMs: number | null;
  /** Safe, human-readable explanation. Never contains the URL or key. */
  detail: string;
};

/**
 * Solana mainnet-beta genesis hash.
 *
 * Pinned so a devnet/testnet endpoint cannot be shipped by accident: the probe
 * compares the endpoint's reported genesis hash against this value. A mismatch
 * is reported as `wrong_network` rather than a generic failure so the operator
 * sees the actual problem.
 */
export const MAINNET_BETA_GENESIS_HASH = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

/**
 * Result of pinning an RPC endpoint to mainnet-beta.
 *
 * `ok: false` is always FAIL-CLOSED: a caller must treat it as "this endpoint's
 * data cannot be used as payment evidence", never as "unverified, proceed".
 */
export type MainnetRpcCheck = { ok: true } | { ok: false; message: string; retryable: boolean };

/**
 * Cached per-URL verdicts, so the settlement path pays for `getGenesisHash`
 * once per process instead of once per payment attempt. Only a CONFIRMED
 * mainnet verdict is cached: a failure is re-probed on the next call, because
 * the usual cause is a transport problem, not a genuinely wrong cluster.
 */
const mainnetVerdictCache = new Map<string, true>();

/** Test seam: clears the memoised cluster verdicts. */
export function resetMainnetRpcCache(): void {
  mainnetVerdictCache.clear();
}

/**
 * Proves that `config.url` is a Solana mainnet-beta endpoint.
 *
 * WHY THIS EXISTS: `verifySolanaPayment` used to trust the invoice's `network`
 * column. That column is written by our own server, so it only records intent.
 * The evidence actually used to settle a payment comes from `config.url`, and a
 * devnet/testnet endpoint can serve a transaction with the same treasury
 * address and the same lamport amount. Pinning the endpoint by genesis hash is
 * the only check that ties the evidence to the cluster we bill on.
 *
 * Failure semantics:
 * - Wrong genesis hash  -> not retryable (configuration defect).
 * - RPC/transport error -> retryable (cannot currently prove the cluster).
 */
export async function assertMainnetRpc(
  config: RpcConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<MainnetRpcCheck> {
  if (mainnetVerdictCache.has(config.url)) return { ok: true };

  let genesis: unknown;
  try {
    genesis = await callRpcWithRetry(config, "getGenesisHash", [], fetchImpl, 1);
  } catch {
    return {
      ok: false,
      message:
        "The Solana RPC endpoint could not be verified as mainnet-beta; payment cannot be confirmed yet.",
      retryable: true,
    };
  }

  if (typeof genesis !== "string" || genesis.length === 0) {
    return {
      ok: false,
      message: "The Solana RPC endpoint returned an unusable genesis hash.",
      retryable: true,
    };
  }

  if (genesis !== MAINNET_BETA_GENESIS_HASH) {
    return {
      ok: false,
      message:
        "The configured Solana RPC endpoint is not mainnet-beta. Payments are disabled for this endpoint.",
      retryable: false,
    };
  }

  mainnetVerdictCache.set(config.url, true);
  return { ok: true };
}

/**
 * Probes the configured Solana RPC endpoint for readiness.
 *
 * Issues `getGenesisHash` (cheap, no wallet data) rather than a heavier call, so
 * the probe is safe to run on every health check. Returns a structured status
 * and never throws: callers surface it, they do not crash on it.
 */
export async function checkRpcReadiness(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<RpcReadiness> {
  let config: RpcConfig | null;
  try {
    config = readRpcConfig(env);
  } catch (error) {
    return {
      status: "not_configured",
      host: null,
      latencyMs: null,
      detail: error instanceof SolanaRpcError ? error.message : "SOLANA_RPC_URL is invalid.",
    };
  }

  if (!config) {
    return {
      status: "not_configured",
      host: null,
      latencyMs: null,
      detail: "SOLANA_RPC_URL is not set. Wallet monitoring is disabled until it is configured.",
    };
  }

  const host = redactUrl(config.url);
  const startedAt = Date.now();

  try {
    const result = await callRpcWithRetry(config, "getGenesisHash", [], fetchImpl, 1);
    const latencyMs = Date.now() - startedAt;

    if (typeof result !== "string" || result.length === 0) {
      return {
        status: "error",
        host,
        latencyMs,
        detail: "Endpoint returned an unexpected getGenesisHash response.",
      };
    }

    if (result !== MAINNET_BETA_GENESIS_HASH) {
      return {
        status: "wrong_network",
        host,
        latencyMs,
        detail: "Endpoint is not Solana mainnet-beta. This deployment must use a mainnet-beta RPC.",
      };
    }

    return {
      status: "ok",
      host,
      latencyMs,
      detail: "Endpoint reachable, authorized, and on Solana mainnet-beta.",
    };
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    if (error instanceof SolanaRpcError) {
      if (error.kind === "unauthorized") {
        return {
          status: "unauthorized",
          host,
          latencyMs,
          detail: "Endpoint rejected the configured credentials.",
        };
      }
      if (error.kind === "network" || error.kind === "timeout") {
        return {
          status: "unreachable",
          host,
          latencyMs,
          detail: "Endpoint could not be reached.",
        };
      }
    }
    return {
      status: "error",
      host,
      latencyMs,
      detail: "Endpoint probe failed. See server logs for the error kind.",
    };
  }
}
