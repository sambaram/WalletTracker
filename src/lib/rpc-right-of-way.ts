/**
 * Right-of-Way Read Plane — deadline-first scheduling for Solana RPC reads.
 *
 * THE PROBLEM
 * -----------
 * A plain semaphore treats every caller as equal. Under load it builds a FIFO
 * queue, so a person opening a dashboard ends up behind a cron backfill that
 * was enqueued first. The queue is *bounded by depth*, not by time: a request
 * can wait far longer than the UI is willing to wait, and every queued request
 * that eventually times out has already consumed a slot's worth of promise.
 * That is how a busy product "gets stuck on the RPC node" even when the node
 * itself is healthy.
 *
 * THE PRINCIPLE
 * -------------
 * Every read carries a deadline and a lane. A human-facing read is never
 * queued behind machine work, and a read that cannot keep its deadline is
 * never queued at all: it is refused *before* a slot is taken, so the caller
 * can render the last known truth immediately. The queue can only ever contain
 * work that has a chance to finish on time.
 *
 * LANES (weight = share of throughput under contention)
 *   interactive  8  — a human is looking at the screen. ~1.5s deadline.
 *   refresh      4  — visible data that should stay current. ~5s.
 *   bulk         2  — cron, backfill, ingestion. ~30s.
 *   speculative  0  — prewarm / bet. Uses idle capacity only, dies first.
 *
 * Weights are enforced by least-served-per-weight dispatch, which is a
 * stateless approximation of weighted fair queuing. In particular, `bulk`
 * always makes progress under an interactive storm (it cannot be starved), and
 * `speculative` is never dispatched while real work is waiting.
 *
 * DEADLINE ADMISSION
 * ------------------
 * Before enqueueing, the plane estimates the wait from current queue depth,
 * historical service time, and this lane's share of capacity. If
 *
 *     estimatedWait > deadline - MIN_USEFUL_READ_MS
 *
 * the read is rejected with `deadline_exceeded`. The node is never called, no
 * credit is billed, and the human gets their answer from the caller's stale /
 * shared data path instead of watching a spinner.
 *
 * AIMD CAPACITY
 * -------------
 * Provider plans change and 429s are the ground truth. Each success adds 0.5 to
 * the capacity ceiling; each rate limit halves it (bounded). This is additive
 * increase / multiplicative decrease, the same control law TCP uses to find
 * available bandwidth without a hard-coded constant.
 *
 * ATTENTION
 * ---------
 * When many people open the same wallet, that entity is "hot". Requests for hot
 * entities get a bounded earlier effective deadline inside their lane, so the
 * shared read that will serve the most humans is dispatched first. The signal
 * is a per-process rolling window: it is a tie-breaker, not cross-instance
 * accounting, and it never overrides the lane a caller explicitly chose.
 *
 * This module is deliberately pure: no `node:` imports, no DB, no timers other
 * than queue-expiry timers. It can be unit-tested with an injected clock.
 */

import { SolanaRpcError } from "./rpc-errors";

export const RPC_LANES = ["interactive", "refresh", "bulk", "speculative"] as const;
export type RpcLane = (typeof RPC_LANES)[number];

/** Deadline inherited by a read that did not specify its own. */
export type RpcReadContext = {
  lane: RpcLane;
  /** Absolute epoch-ms instant after which the answer is no longer useful. */
  deadlineAt: number;
  /** Human-readable operation label; metrics only, never used for routing. */
  operation?: string | undefined;
  /** Wallet/feed key used only for the in-process attention tie-breaker. */
  entityKey?: string | undefined;
  /** Optional external attention signal in [0, 1]; overrides the local window. */
  attention?: number | undefined;
};

export const LANE_DEADLINE_MS: Readonly<Record<RpcLane, number>> = {
  interactive: 1_500,
  refresh: 5_000,
  bulk: 30_000,
  speculative: 60_000,
};

/** Throughput share under saturation. Speculative is idle-only (weight 0). */
export const LANE_WEIGHT: Readonly<Record<RpcLane, number>> = {
  interactive: 8,
  refresh: 4,
  bulk: 2,
  speculative: 0,
};

/**
 * A slot is only useful if the caller can still do something with the answer.
 * Refusing at 149ms left is more honest than a read that returns after the
 * server function has already given up on it.
 */
export const MIN_USEFUL_READ_MS = 150;

export const DEFAULT_INITIAL_CAPACITY = 10;
export const DEFAULT_MAX_CAPACITY = 20;
export const MIN_CAPACITY = 1;
export const MAX_CAPACITY_HARD_LIMIT = 60;
export const DEFAULT_MAX_QUEUE_DEPTH = 200;
export const DEFAULT_SERVICE_TIME_MS = 250;

export const ATTENTION_WINDOW_MS = 60_000;
export const ATTENTION_SATURATION = 8;
export const ATTENTION_MAX_BOOST_MS = 500;
export const ATTENTION_MAX_TRACKED_ENTITIES = 2_048;

/**
 * Per-dispatch decay of the lane dispatch mass.
 *
 * WHY: fairness must reflect the *current* contention regime. A lane that
 * served millions of reads during a quiet period must not be punished hours
 * later when a different lane finally has demand. Decaying each dispatch keeps
 * roughly the last ~100 dispatches relevant, which is enough for weights to
 * hold while erasing ancient history.
 */
export const DISPATCH_MASS_DECAY = 0.99;

export type ReadPlaneMetricsSink = {
  activeRequests: number;
  queueDepth: number;
  queueFullRejections: number;
};

export type ReadPlaneLaneSnapshot = {
  active: number;
  queued: number;
  weight: number;
  deadline_ms: number;
  /** Decayed recent service mass, not a lifetime counter. */
  dispatch_mass: number;
};

export type ReadPlaneSnapshot = {
  capacity: number;
  capacity_exact: number;
  min_capacity: number;
  max_capacity: number;
  active: number;
  queued: number;
  service_time_ms: number;
  average_wait_ms: number;
  lanes: Record<RpcLane, ReadPlaneLaneSnapshot>;
  counters: ReadPlaneCounters;
  attention_entities: number;
};

export type ReadPlaneCounters = {
  /** Requests a slot was granted for. */
  admitted: number;
  /** Requests that released their slot normally. */
  completed: number;
  /** Refused at the gate because the estimated wait missed the deadline. */
  admission_rejections: number;
  /** Expired while waiting in the queue (their deadline arrived first). */
  deadline_rejections: number;
  /** Refused because the local queue was already at its depth limit. */
  queue_full_rejections: number;
  /** Caller aborted while queued. */
  aborted: number;
  /** Speculative work dropped when the provider pushed back. */
  rate_limit_drops: number;
  /** 429s observed by the transport and reported here. */
  rate_limit_events: number;
};

type Ticket = {
  lane: RpcLane;
  deadlineAt: number;
  effectiveDeadlineAt: number;
  operation: string | undefined;
  entityKey: string | undefined;
  seq: number;
  enqueuedAt: number;
  settled: boolean;
  resolve: (release: () => void) => void;
  reject: (error: Error) => void;
  signal: AbortSignal | undefined;
  onAbort: (() => void) | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
};

export type RpcReadPlaneOptions = {
  initialCapacity?: number;
  maxCapacity?: number;
  minCapacity?: number;
  maxQueueDepth?: number;
  serviceTimeMs?: number;
  metrics?: ReadPlaneMetricsSink;
  now?: () => number;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampAttention(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return clamp(value, 0, 1);
}

function emptyLaneCounts(): Record<RpcLane, number> {
  return { interactive: 0, refresh: 0, bulk: 0, speculative: 0 };
}

export function laneDeadlineAt(
  lane: RpcLane,
  nowMs: number = Date.now(),
  budgetMs?: number,
): number {
  const budget = Math.max(1, budgetMs ?? LANE_DEADLINE_MS[lane]);
  return nowMs + budget;
}

export function defaultReadContext(nowMs: number = Date.now()): RpcReadContext {
  return { lane: "bulk", deadlineAt: laneDeadlineAt("bulk", nowMs) };
}

/**
 * Effective capacity available to one lane, given the lanes that currently
 * have queued work. Unused lanes donate their share, which is what lets an
 * interactive request jump ahead of a bulk backlog without needing a slot to
 * be pre-reserved.
 */
export function laneCapacityShare(
  lane: RpcLane,
  capacity: number,
  queuedByLane: Partial<Record<RpcLane, number>>,
): number {
  const safeCapacity = Math.max(1, capacity);
  const backlogged = RPC_LANES.filter(
    (candidate) => candidate === lane || (queuedByLane[candidate] ?? 0) > 0,
  );

  if (lane === "speculative") {
    const realWorkWaiting = backlogged.some(
      (candidate) => candidate !== "speculative" && (queuedByLane[candidate] ?? 0) > 0,
    );
    if (realWorkWaiting) return 0;
    return safeCapacity;
  }

  let totalWeight = 0;
  for (const candidate of backlogged) {
    totalWeight += Math.max(1, LANE_WEIGHT[candidate]);
  }
  const weight = Math.max(1, LANE_WEIGHT[lane]);
  return (safeCapacity * weight) / Math.max(1, totalWeight);
}

/**
 * Estimated milliseconds until a new read in `lane` could reach the node.
 *
 * Uses the lane's fair share of capacity and the number of service rounds
 * ahead of it (`activeTotal + queuedInLane + 1`). Conservative by design: the
 * goal is to refuse early when a miss is likely, not to promise a best case.
 */
export function estimateQueueWaitMs(input: {
  lane: RpcLane;
  activeTotal: number;
  queuedInLane: number;
  queuedByLane: Partial<Record<RpcLane, number>>;
  capacity: number;
  serviceTimeMs: number;
}): number {
  const share = laneCapacityShare(input.lane, input.capacity, input.queuedByLane);
  if (share <= 0) return Number.POSITIVE_INFINITY;
  const serviceTime = Math.max(1, input.serviceTimeMs);
  const workAhead = Math.max(0, input.activeTotal) + Math.max(0, input.queuedInLane) + 1;
  const rounds = Math.ceil(workAhead / share);
  return rounds * serviceTime;
}

/**
 * Weighted-fair lane choice: the lane with the smallest recent dispatch mass
 * per unit of weight goes next. Ties prefer the higher-priority lane. The mass
 * is decayed by the plane on every dispatch, so `bulk` cannot be starved by an
 * endless stream of interactive requests, while a lane's ancient history cannot
 * skew today's scheduling. `speculative` is excluded whenever real work waits.
 */
export function chooseNextLane(input: {
  queuedByLane: Partial<Record<RpcLane, number>>;
  dispatchedByLane: Partial<Record<RpcLane, number>>;
}): RpcLane | null {
  const queued = RPC_LANES.filter((lane) => (input.queuedByLane[lane] ?? 0) > 0);
  if (queued.length === 0) return null;

  const realWork = queued.filter((lane) => lane !== "speculative");
  if (realWork.length === 0) return "speculative";

  let best: RpcLane = realWork[0]!;
  let bestRatio = Number.POSITIVE_INFINITY;
  for (const lane of realWork) {
    const weight = Math.max(1, LANE_WEIGHT[lane]);
    const ratio = (input.dispatchedByLane[lane] ?? 0) / weight;
    if (ratio < bestRatio - 1e-9) {
      best = lane;
      bestRatio = ratio;
    }
  }
  return best;
}

/**
 * Bounded rolling-window demand counter used for the attention tie-breaker.
 * Only keys and timestamps are kept — never a user id or wallet label.
 */
export class AttentionField {
  private readonly hits = new Map<string, number[]>();
  private noteCount = 0;

  constructor(
    private readonly windowMs: number = ATTENTION_WINDOW_MS,
    private readonly saturation: number = ATTENTION_SATURATION,
    private readonly maxEntities: number = ATTENTION_MAX_TRACKED_ENTITIES,
  ) {}

  note(entityKey: string, nowMs: number): void {
    if (!entityKey) return;
    const cutoff = nowMs - this.windowMs;
    let timestamps = this.hits.get(entityKey);
    if (!timestamps) {
      timestamps = [];
      this.hits.set(entityKey, timestamps);
      if (this.hits.size > this.maxEntities) {
        const oldest = this.hits.keys().next().value;
        if (oldest !== undefined) this.hits.delete(oldest);
      }
    } else {
      const firstFresh = timestamps.findIndex((timestamp) => timestamp > cutoff);
      if (firstFresh > 0) timestamps.splice(0, firstFresh);
      else if (firstFresh === -1) timestamps.length = 0;
    }
    timestamps.push(nowMs);

    // Cheap periodic sweep so stale single-hit keys do not accumulate forever.
    this.noteCount++;
    if (this.noteCount % 256 === 0) this.prune(nowMs);
  }

  score(entityKey: string | undefined, nowMs: number): number {
    if (!entityKey) return 0;
    const timestamps = this.hits.get(entityKey);
    if (!timestamps || timestamps.length === 0) return 0;
    const cutoff = nowMs - this.windowMs;
    const fresh = timestamps.filter((timestamp) => timestamp > cutoff);
    if (fresh.length === 0) {
      this.hits.delete(entityKey);
      return 0;
    }
    return clamp(fresh.length / Math.max(1, this.saturation), 0, 1);
  }

  size(): number {
    return this.hits.size;
  }

  private prune(nowMs: number): void {
    const cutoff = nowMs - this.windowMs;
    for (const [key, timestamps] of this.hits.entries()) {
      if (timestamps.length === 0 || timestamps[timestamps.length - 1]! <= cutoff) {
        this.hits.delete(key);
      }
    }
  }
}

/**
 * The scheduler itself. Drop-in replacement for `RpcConcurrencyLimiter.acquire`
 * (same resolve-to-release contract) with deadline awareness added.
 */
export class RpcReadPlane {
  private capacityFloat: number;
  private readonly minCapacity: number;
  private maxCapacity: number;
  private maxQueueDepth: number;
  private serviceEwmaMs: number;
  private active = 0;
  private readonly activeByLane = emptyLaneCounts();
  private readonly dispatchedByLane = emptyLaneCounts();
  private queue: Ticket[] = [];
  private seq = 0;
  private waitEwmaMs = 0;
  private readonly metrics: ReadPlaneMetricsSink | undefined;
  private readonly now: () => number;
  private readonly attention: AttentionField;
  private readonly counters: ReadPlaneCounters = {
    admitted: 0,
    completed: 0,
    admission_rejections: 0,
    deadline_rejections: 0,
    queue_full_rejections: 0,
    aborted: 0,
    rate_limit_drops: 0,
    rate_limit_events: 0,
  };

  constructor(options: RpcReadPlaneOptions = {}) {
    const min = Math.max(MIN_CAPACITY, Math.floor(options.minCapacity ?? MIN_CAPACITY));
    const max = clamp(
      Math.floor(options.maxCapacity ?? DEFAULT_MAX_CAPACITY),
      min,
      MAX_CAPACITY_HARD_LIMIT,
    );
    const initial = clamp(
      Math.floor(options.initialCapacity ?? DEFAULT_INITIAL_CAPACITY),
      min,
      max,
    );
    this.minCapacity = min;
    this.maxCapacity = max;
    this.capacityFloat = initial;
    this.maxQueueDepth = Math.max(1, Math.floor(options.maxQueueDepth ?? DEFAULT_MAX_QUEUE_DEPTH));
    this.serviceEwmaMs = Math.max(1, options.serviceTimeMs ?? DEFAULT_SERVICE_TIME_MS);
    this.metrics = options.metrics;
    this.now = options.now ?? Date.now;
    this.attention = new AttentionField();
    this.publishMetrics();
  }

  get capacity(): number {
    return Math.max(this.minCapacity, Math.floor(this.capacityFloat));
  }

  getActiveCount(): number {
    return this.active;
  }

  getQueueDepth(): number {
    return this.queue.length;
  }

  setMaxConcurrent(limit: number): void {
    this.maxCapacity = clamp(Math.floor(limit), this.minCapacity, MAX_CAPACITY_HARD_LIMIT);
    this.capacityFloat = clamp(this.capacityFloat, this.minCapacity, this.maxCapacity);
    this.drain();
  }

  setMaxQueueDepth(depth: number): void {
    this.maxQueueDepth = Math.max(1, Math.floor(depth));
  }

  /** Additive increase. Called by the transport after a successful call. */
  noteSuccess(): void {
    const next = Math.min(this.maxCapacity, this.capacityFloat + 0.5);
    if (next > this.capacityFloat) {
      this.capacityFloat = next;
      this.drain();
    }
  }

  /**
   * Multiplicative decrease. Called by the transport on a 429. Speculative
   * queued work is dropped immediately: betting on prewarm while the provider
   * is pushing back is the definition of adding fuel to a fire.
   */
  noteRateLimited(): void {
    this.counters.rate_limit_events++;
    this.capacityFloat = Math.max(this.minCapacity, this.capacityFloat / 2);
    if (this.queue.some((ticket) => ticket.lane === "speculative")) {
      const keep: Ticket[] = [];
      for (const ticket of this.queue) {
        if (ticket.lane !== "speculative") {
          keep.push(ticket);
          continue;
        }
        this.clearTicketResources(ticket);
        this.counters.rate_limit_drops++;
        this.settleReject(
          ticket,
          new SolanaRpcError(
            "deadline_exceeded",
            "Speculative RPC read was dropped because the provider rate limited the node.",
          ),
        );
      }
      this.queue = keep;
    }
    this.publishMetrics();
  }

  /**
   * Resolves with a release function once a slot is granted.
   *
   * Throws `deadline_exceeded` when admitting the read would be dishonest:
   * either the deadline is already too close, the estimated wait misses it, or
   * the local queue is full. Throws `timeout` when the caller already aborted.
   */
  async acquire(signal?: AbortSignal, context?: RpcReadContext): Promise<() => void> {
    const now = this.now();
    if (signal?.aborted) {
      throw new SolanaRpcError(
        "timeout",
        "RPC request was aborted before acquiring a read-plane slot.",
      );
    }

    const readContext = context ?? defaultReadContext(now);
    const remainingMs = readContext.deadlineAt - now;
    if (remainingMs <= MIN_USEFUL_READ_MS) {
      this.counters.admission_rejections++;
      throw new SolanaRpcError(
        "deadline_exceeded",
        `RPC read in the ${readContext.lane} lane arrived with only ${Math.max(0, Math.round(remainingMs))}ms left; too little time to be useful.`,
      );
    }

    if (this.queue.length >= this.maxQueueDepth) {
      this.counters.queue_full_rejections++;
      if (this.metrics) this.metrics.queueFullRejections++;
      throw new SolanaRpcError(
        "deadline_exceeded",
        "RPC read-plane queue depth limit reached. Serve saved data and try again shortly.",
      );
    }

    if (readContext.entityKey) this.attention.note(readContext.entityKey, now);
    const attention = clampAttention(
      readContext.attention ?? this.attention.score(readContext.entityKey, now),
    );
    const effectiveDeadlineAt = readContext.deadlineAt - ATTENTION_MAX_BOOST_MS * attention;

    const queuedByLane = this.countQueuedByLane();
    const queuedInLane = queuedByLane[readContext.lane];
    const estimatedWaitMs = estimateQueueWaitMs({
      lane: readContext.lane,
      activeTotal: this.active,
      queuedInLane,
      queuedByLane,
      capacity: this.capacity,
      serviceTimeMs: this.serviceEwmaMs,
    });
    if (estimatedWaitMs > remainingMs - MIN_USEFUL_READ_MS) {
      this.counters.admission_rejections++;
      throw new SolanaRpcError(
        "deadline_exceeded",
        `RPC read in the ${readContext.lane} lane would wait ~${Math.round(estimatedWaitMs)}ms but has ${Math.round(remainingMs)}ms. Refused before occupying a slot.`,
      );
    }

    return new Promise<() => void>((resolve, reject) => {
      const ticket: Ticket = {
        lane: readContext.lane,
        deadlineAt: readContext.deadlineAt,
        effectiveDeadlineAt,
        operation: readContext.operation,
        entityKey: readContext.entityKey,
        seq: this.seq++,
        enqueuedAt: now,
        settled: false,
        resolve,
        reject,
        signal,
        onAbort: undefined,
        timer: undefined,
      };

      if (this.active < this.capacity) {
        this.startTicket(ticket, now);
        return;
      }
      this.enqueue(ticket, now);
    });
  }

  /** Convenience wrapper matching the legacy limiter's `execute` surface. */
  async execute<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const release = await this.acquire(signal);
    try {
      return await fn();
    } finally {
      release();
    }
  }

  snapshot(): ReadPlaneSnapshot {
    const lanes = {} as Record<RpcLane, ReadPlaneLaneSnapshot>;
    const queuedByLane = this.countQueuedByLane();
    for (const lane of RPC_LANES) {
      lanes[lane] = {
        active: this.activeByLane[lane],
        queued: queuedByLane[lane],
        weight: LANE_WEIGHT[lane],
        deadline_ms: LANE_DEADLINE_MS[lane],
        dispatch_mass: Math.round(this.dispatchedByLane[lane] * 100) / 100,
      };
    }
    return {
      capacity: this.capacity,
      capacity_exact: Math.round(this.capacityFloat * 100) / 100,
      min_capacity: this.minCapacity,
      max_capacity: this.maxCapacity,
      active: this.active,
      queued: this.queue.length,
      service_time_ms: Math.round(this.serviceEwmaMs),
      average_wait_ms: Math.round(this.waitEwmaMs),
      lanes,
      counters: { ...this.counters },
      attention_entities: this.attention.size(),
    };
  }

  private enqueue(ticket: Ticket, now: number): void {
    if (ticket.signal) {
      const onAbort = () => {
        if (ticket.settled) return;
        this.removeFromQueue(ticket);
        this.clearTicketResources(ticket);
        this.counters.aborted++;
        this.settleReject(
          ticket,
          new SolanaRpcError("timeout", "RPC request aborted while queued in the read plane."),
        );
        this.publishMetrics();
      };
      ticket.signal.addEventListener("abort", onAbort, { once: true });
      ticket.onAbort = onAbort;
    }

    const waitBudgetMs = ticket.deadlineAt - MIN_USEFUL_READ_MS - now;
    ticket.timer = setTimeout(
      () => {
        if (ticket.settled) return;
        this.removeFromQueue(ticket);
        this.clearTicketResources(ticket);
        this.counters.deadline_rejections++;
        this.settleReject(
          ticket,
          new SolanaRpcError(
            "deadline_exceeded",
            `RPC read in the ${ticket.lane} lane expired while queued: its deadline arrived before a slot freed.`,
          ),
        );
        this.publishMetrics();
      },
      Math.max(1, waitBudgetMs),
    );

    this.queue.push(ticket);
    this.publishMetrics();
  }

  private startTicket(ticket: Ticket, now: number): void {
    // The caller owns the signal from here on: `callRpc` registers its own
    // abort listener, so keeping the scheduler's listener would leak it.
    this.clearTicketResources(ticket);
    this.active++;
    this.activeByLane[ticket.lane]++;
    // Decay every lane's recent service, then credit the lane just served.
    // This keeps fairness tied to the current contention regime rather than
    // to lifetime totals accumulated under a different workload.
    for (const lane of RPC_LANES) {
      this.dispatchedByLane[lane] *= DISPATCH_MASS_DECAY;
    }
    this.dispatchedByLane[ticket.lane] += 1;

    const waitedMs = Math.max(0, now - ticket.enqueuedAt);
    this.waitEwmaMs = this.waitEwmaMs === 0 ? waitedMs : this.waitEwmaMs * 0.8 + waitedMs * 0.2;

    ticket.settled = true;
    const startedAt = now;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const elapsed = Math.max(1, Math.min(60_000, this.now() - startedAt));
      this.serviceEwmaMs = this.serviceEwmaMs * 0.8 + elapsed * 0.2;
      this.active = Math.max(0, this.active - 1);
      this.activeByLane[ticket.lane] = Math.max(0, this.activeByLane[ticket.lane] - 1);
      this.counters.completed++;
      this.publishMetrics();
      this.drain();
    };

    this.counters.admitted++;
    this.publishMetrics();
    ticket.resolve(release);
  }

  private drain(): void {
    while (this.queue.length > 0 && this.active < this.capacity) {
      const queuedByLane = this.countQueuedByLane();
      const lane = chooseNextLane({
        queuedByLane,
        dispatchedByLane: this.dispatchedByLane,
      });
      if (!lane) break;
      const ticket = this.pickEarliestInLane(lane);
      if (!ticket) break;

      this.queue = this.queue.filter((candidate) => candidate !== ticket);
      this.publishMetrics();

      if (ticket.signal?.aborted) {
        this.clearTicketResources(ticket);
        this.counters.aborted++;
        this.settleReject(
          ticket,
          new SolanaRpcError("timeout", "RPC request aborted while queued in the read plane."),
        );
        this.publishMetrics();
        continue;
      }

      this.startTicket(ticket, this.now());
    }
    this.publishMetrics();
  }

  private pickEarliestInLane(lane: RpcLane): Ticket | undefined {
    let best: Ticket | undefined;
    for (const ticket of this.queue) {
      if (ticket.lane !== lane) continue;
      if (
        !best ||
        ticket.effectiveDeadlineAt < best.effectiveDeadlineAt ||
        (ticket.effectiveDeadlineAt === best.effectiveDeadlineAt && ticket.seq < best.seq)
      ) {
        best = ticket;
      }
    }
    return best;
  }

  private removeFromQueue(ticket: Ticket): void {
    this.queue = this.queue.filter((candidate) => candidate !== ticket);
  }

  private clearTicketResources(ticket: Ticket): void {
    if (ticket.timer !== undefined) {
      clearTimeout(ticket.timer);
      ticket.timer = undefined;
    }
    if (ticket.onAbort && ticket.signal) {
      ticket.signal.removeEventListener("abort", ticket.onAbort);
      ticket.onAbort = undefined;
    }
  }

  private settleReject(ticket: Ticket, error: Error): void {
    if (ticket.settled) return;
    ticket.settled = true;
    ticket.reject(error);
  }

  private countQueuedByLane(): Record<RpcLane, number> {
    const counts = emptyLaneCounts();
    for (const ticket of this.queue) counts[ticket.lane]++;
    return counts;
  }

  private publishMetrics(): void {
    if (!this.metrics) return;
    this.metrics.activeRequests = this.active;
    this.metrics.queueDepth = this.queue.length;
  }
}
