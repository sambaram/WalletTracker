/**
 * Shared RPC error type.
 *
 * WHY THIS IS ITS OWN MODULE
 * --------------------------
 * `solana-rpc.server.ts` is the transport, but the Right-of-Way read plane also
 * needs to reject work with a typed error. If the scheduler imported the
 * transport module, the transport would import the scheduler: an ESM cycle at
 * module-evaluation time. Keeping the error in a leaf module lets every layer
 * share one error vocabulary without a cycle.
 *
 * `deadline_exceeded` is deliberately distinct from `timeout` and
 * `rate_limited`:
 *
 *   - `timeout`      — the node was asked and did not answer in time.
 *   - `rate_limited` — the node (or provider) refused to serve us.
 *   - `deadline_exceeded` — the *scheduler* refused to make a promise it could
 *     not keep. Nothing was sent to the node, nothing was billed, and retrying
 *     immediately would only deepen the overload. It is non-retryable so the
 *     caller can serve the last known truth instead of burning a slot.
 */

export type RpcErrorKind =
  | "not_configured"
  | "unauthorized"
  | "rate_limited"
  | "timeout"
  | "network"
  | "malformed"
  | "rpc_error"
  | "deadline_exceeded";

export class SolanaRpcError extends Error {
  readonly kind: RpcErrorKind;
  readonly status?: number;
  readonly retryAfterMs?: number | null;

  constructor(kind: RpcErrorKind, message: string, status?: number, retryAfterMs?: number | null) {
    super(message);
    this.name = "SolanaRpcError";
    this.kind = kind;
    if (status !== undefined) this.status = status;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
  }
}
