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

/** Hard ceiling so a bad response can never balloon memory. */
const MAX_SIGNATURES_PER_PAGE = 1000;
export const DEFAULT_ACTIVITY_LIMIT = 25;
export const MAX_ACTIVITY_LIMIT = 100;

const DEFAULT_TIMEOUT_MS = 12_000;

export type RpcErrorKind =
  | "not_configured"
  | "unauthorized"
  | "rate_limited"
  | "timeout"
  | "network"
  | "malformed"
  | "rpc_error";

export class SolanaRpcError extends Error {
  readonly kind: RpcErrorKind;
  readonly status?: number;

  constructor(kind: RpcErrorKind, message: string, status?: number) {
    super(message);
    this.name = "SolanaRpcError";
    this.kind = kind;
    if (status !== undefined) this.status = status;
  }
}

export type RpcConfig = { url: string; host: string; timeoutMs: number };

/**
 * Reads RPC configuration from the server environment.
 * Returns null when unconfigured so callers can surface a clear error rather
 * than fabricating data.
 */
export function readRpcConfig(
  env: Record<string, string | undefined> = process.env,
): RpcConfig | null {
  const raw = env["SOLANA_RPC_URL"]?.trim();
  if (!raw) return null;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new SolanaRpcError("not_configured", "SOLANA_RPC_URL is not a valid URL.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new SolanaRpcError("not_configured", "SOLANA_RPC_URL must use http(s).");
  }

  const timeoutRaw = Number(env["SOLANA_RPC_TIMEOUT_MS"]);
  const timeoutMs =
    Number.isFinite(timeoutRaw) && timeoutRaw > 0 && timeoutRaw <= 60_000
      ? timeoutRaw
      : DEFAULT_TIMEOUT_MS;

  return { url: raw, host: parsed.host, timeoutMs };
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

const transactionResultSchema = z.object({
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
}).passthrough();

export type SignatureInfo = z.infer<typeof signatureInfoSchema>;
export type RawTransaction = z.infer<typeof transactionResultSchema>;

type JsonRpcResponse = {
  result?: unknown;
  error?: { code?: number; message?: string };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function callRpc(
  config: RpcConfig,
  method: string,
  params: unknown[],
  fetchImpl: typeof fetch,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(config.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new SolanaRpcError("timeout", `RPC ${method} timed out after ${config.timeoutMs}ms.`);
    }
    throw new SolanaRpcError("network", `RPC ${method} failed: network error.`);
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 401 || response.status === 403) {
    throw new SolanaRpcError(
      "unauthorized",
      `RPC ${method} rejected the configured credentials.`,
      response.status,
    );
  }
  if (response.status === 429) {
    throw new SolanaRpcError(
      "rate_limited",
      `RPC ${method} was rate limited. Try again shortly.`,
      response.status,
    );
  }
  if (!response.ok) {
    throw new SolanaRpcError(
      "rpc_error",
      `RPC ${method} returned HTTP ${response.status}.`,
      response.status,
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new SolanaRpcError("malformed", `RPC ${method} returned a non-JSON body.`);
  }

  if (!isRecord(body)) {
    throw new SolanaRpcError("malformed", `RPC ${method} returned an unexpected payload.`);
  }
  const payload = body as JsonRpcResponse;

  if (payload.error) {
    const code = payload.error.code;
    if (code === 429) {
      throw new SolanaRpcError("rate_limited", `RPC ${method} was rate limited.`);
    }
    throw new SolanaRpcError(
      "rpc_error",
      `RPC ${method} error${code === undefined ? "" : ` (${code})`}.`,
    );
  }

  return payload.result;
}

/**
 * Executes a call with bounded exponential backoff on retryable transient errors (429 rate limit or network).
 */
export async function callRpcWithRetry(
  config: RpcConfig,
  method: string,
  params: unknown[],
  fetchImpl: typeof fetch = fetch,
  maxRetries = 2,
): Promise<unknown> {
  let attempt = 0;
  while (true) {
    try {
      return await callRpc(config, method, params, fetchImpl);
    } catch (error) {
      attempt++;
      if (
        attempt <= maxRetries &&
        error instanceof SolanaRpcError &&
        error.kind === "network"
      ) {
        const delay = 200 * Math.pow(2, attempt - 1) + Math.random() * 50;
        await new Promise((res) => setTimeout(res, delay));
        continue;
      }
      throw error;
    }
  }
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

  const result = await callRpcWithRetry(
    config,
    "getSignaturesForAddress",
    [address, rpcOptions],
    fetchImpl,
  );

  const parsed = signaturesResultSchema.safeParse(result);
  if (!parsed.success) {
    throw new SolanaRpcError("malformed", "getSignaturesForAddress returned an unexpected shape.");
  }
  return parsed.data;
}

/**
 * Fetches one transaction. Returns null when the RPC has no record of it
 * (pruned, or not yet available) — a normal, non-fatal outcome.
 */
export async function getTransaction(
  config: RpcConfig,
  signature: string,
  fetchImpl: typeof fetch = fetch,
): Promise<RawTransaction | null> {
  const result = await callRpcWithRetry(
    config,
    "getTransaction",
    [
      signature,
      { encoding: "jsonParsed", maxSupportedTransactionVersion: 1, commitment: "confirmed" },
    ],
    fetchImpl,
  );

  if (result === null || result === undefined) return null;

  const parsed = transactionResultSchema.safeParse(result);
  if (!parsed.success) {
    throw new SolanaRpcError("malformed", "getTransaction returned an unexpected shape.");
  }
  return parsed.data;
}
