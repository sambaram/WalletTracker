/**
 * Deadline inheritance for RPC reads.
 *
 * THE IDEA
 * --------
 * The person who opened a dashboard does not care that a cron backfill was
 * enqueued first. Their read has a deadline; every RPC call made *because of
 * that request* should inherit it automatically, without threading a parameter
 * through five function layers.
 *
 * `AsyncLocalStorage` gives us that for free: the server function wraps its
 * body once with `withHumanRead(...)`, and every nested `callRpc` — however
 * deep, across promises and `await`s — sees the same lane and absolute
 * deadline. Background work that never opts in defaults to the `bulk` lane in
 * the read plane, so it can never masquerade as human traffic.
 *
 * TWO CLOCKS
 * ----------
 *   Human clock:  interactive 1.5s, refresh 5s. The answer is either in time
 *                 or it is honestly refused so the UI can show saved data.
 *   Chain clock:  bulk 30s, speculative 60s. Machines may wait; humans may not.
 *
 * SECURITY / PRIVACY
 * ------------------
 * The context holds an operation label and, optionally, a public wallet
 * address used only as an in-memory attention key. No user id, email, or
 * tenant identifier is ever placed here.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import {
  LANE_DEADLINE_MS,
  laneDeadlineAt,
  type RpcLane,
  type RpcReadContext,
} from "./rpc-right-of-way";

const storage = new AsyncLocalStorage<RpcReadContext>();

export type WithReadContextOptions = {
  lane?: RpcLane;
  /** Override the lane's default budget. Must be positive. */
  budgetMs?: number;
  operation?: string;
  entityKey?: string;
  attention?: number;
};

/**
 * Runs `fn` with a read context attached to the async chain.
 *
 * Existing contexts are not merged: an explicit nested wrapper is a deliberate
 * override (for example, a cron step that wants a tighter deadline than the
 * job-level default).
 */
export function withRpcReadContext<T>(options: WithReadContextOptions, fn: () => T): T {
  const lane = options.lane ?? "bulk";
  const deadlineAt = laneDeadlineAt(lane, Date.now(), options.budgetMs);
  const context: RpcReadContext = {
    lane,
    deadlineAt,
    ...(options.operation !== undefined ? { operation: options.operation } : {}),
    ...(options.entityKey !== undefined ? { entityKey: options.entityKey } : {}),
    ...(options.attention !== undefined ? { attention: options.attention } : {}),
  };
  return storage.run(context, fn);
}

/** The context of the current async chain, if any. */
export function getRpcReadContext(): RpcReadContext | undefined {
  return storage.getStore();
}

/** Default budget for a human-facing read; exported for tests and callers. */
export const HUMAN_READ_BUDGET_MS = LANE_DEADLINE_MS.interactive;

/**
 * Wraps a request path where a person is waiting on the result.
 *
 * On deadline admission failure the caller gets `deadline_exceeded` fast and
 * should serve its saved-data path. The read plane never queues work past this
 * deadline, so this wrapper cannot make a page hang.
 */
export function withHumanRead<T>(
  operation: string,
  fn: () => T,
  extra?: Omit<WithReadContextOptions, "lane" | "operation">,
): T {
  return withRpcReadContext({ ...extra, lane: "interactive", operation }, fn);
}

/**
 * Wraps a non-human but user-visible read (live feed hydration, background
 * refresh). It gets a real deadline and a fair share of capacity, but yields
 * to interactive work under contention.
 */
export function withLiveRead<T>(
  operation: string,
  fn: () => T,
  extra?: Omit<WithReadContextOptions, "lane" | "operation">,
): T {
  return withRpcReadContext({ ...extra, lane: "refresh", operation }, fn);
}

/** Explicit long-running machine work (cron, backfill, reconciliation). */
export function withBulkRead<T>(
  operation: string,
  fn: () => T,
  extra?: Omit<WithReadContextOptions, "lane" | "operation">,
): T {
  return withRpcReadContext({ ...extra, lane: "bulk", operation }, fn);
}

/**
 * Wraps speculative/prewarm work. The read plane only dispatches it while
 * capacity is idle and drops it first on a rate limit, so enabling it can
 * never slow a real request.
 */
export function withSpeculativeRead<T>(
  operation: string,
  fn: () => T,
  extra?: Omit<WithReadContextOptions, "lane" | "operation">,
): T {
  return withRpcReadContext({ ...extra, lane: "speculative", operation }, fn);
}
