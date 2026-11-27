import { describe, expect, it } from "vitest";
import {
  ATTENTION_MAX_BOOST_MS,
  AttentionField,
  chooseNextLane,
  estimateQueueWaitMs,
  laneCapacityShare,
  RpcReadPlane,
  type ReadPlaneMetricsSink,
  type RpcLane,
  type RpcReadContext,
} from "./rpc-right-of-way";

function context(
  lane: RpcLane,
  budgetMs: number,
  extra: Partial<Pick<RpcReadContext, "attention" | "entityKey" | "operation">> = {},
): RpcReadContext {
  return { lane, deadlineAt: Date.now() + budgetMs, ...extra };
}

/** Waits for already-queued microtasks without exercising any timer. */
async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("laneCapacityShare / estimateQueueWaitMs", () => {
  it("gives an interactive read most of the capacity while bulk is backlogged", () => {
    expect(laneCapacityShare("interactive", 10, { bulk: 100 })).toBe(8);
    // When bulk is the only lane waiting, the interactive share is donated:
    // fairness only divides capacity among lanes that actually have work.
    expect(laneCapacityShare("bulk", 10, { bulk: 100 })).toBe(10);
  });

  it("lets idle lanes donate their share", () => {
    expect(laneCapacityShare("interactive", 10, {})).toBe(10);
    expect(laneCapacityShare("bulk", 10, {})).toBe(10);
  });

  it("never gives speculative work capacity while real work waits", () => {
    expect(laneCapacityShare("speculative", 10, { bulk: 1 })).toBe(0);
    expect(laneCapacityShare("speculative", 10, {})).toBe(10);
  });

  it("estimates a short wait for interactive reads behind a bulk backlog", () => {
    const wait = estimateQueueWaitMs({
      lane: "interactive",
      activeTotal: 10,
      queuedInLane: 0,
      queuedByLane: { bulk: 100 },
      capacity: 10,
      serviceTimeMs: 250,
    });
    // share = 8, workAhead = 11, rounds = 2, 2 * 250ms
    expect(wait).toBe(500);
  });

  it("estimates a long wait for bulk work under an interactive storm", () => {
    const wait = estimateQueueWaitMs({
      lane: "bulk",
      activeTotal: 10,
      queuedInLane: 40,
      queuedByLane: { interactive: 200, bulk: 40 },
      capacity: 10,
      serviceTimeMs: 250,
    });
    // share = 10 * 2/10 = 2, workAhead = 51, 26 rounds * 250ms
    expect(wait).toBe(6_500);
  });
});

describe("chooseNextLane", () => {
  it("prefers the higher-priority lane on a cold tie", () => {
    expect(
      chooseNextLane({
        queuedByLane: { interactive: 1, refresh: 1, bulk: 1 },
        dispatchedByLane: {},
      }),
    ).toBe("interactive");
  });

  it("serves bulk after it falls behind its weighted fair share", () => {
    expect(
      chooseNextLane({
        queuedByLane: { interactive: 100, bulk: 1 },
        dispatchedByLane: { interactive: 4, bulk: 0 },
      }),
    ).toBe("bulk");
  });

  it("never dispatches speculative work while real work is queued", () => {
    expect(
      chooseNextLane({
        queuedByLane: { speculative: 10, bulk: 1 },
        dispatchedByLane: { bulk: 1000 },
      }),
    ).toBe("bulk");
  });

  it("uses speculative work only when nothing else is waiting", () => {
    expect(chooseNextLane({ queuedByLane: { speculative: 3 }, dispatchedByLane: {} })).toBe(
      "speculative",
    );
    expect(chooseNextLane({ queuedByLane: {}, dispatchedByLane: {} })).toBeNull();
  });
});

describe("RpcReadPlane scheduling", () => {
  it("admits an interactive read ahead of a queued bulk read", async () => {
    const plane = new RpcReadPlane({
      initialCapacity: 1,
      maxCapacity: 1,
      maxQueueDepth: 20,
      serviceTimeMs: 10,
    });

    const hold = await plane.acquire(undefined, context("bulk", 30_000));
    const order: string[] = [];

    const bulk = plane.acquire(undefined, context("bulk", 30_000)).then((release) => {
      order.push("bulk");
      return release;
    });
    const interactive = plane.acquire(undefined, context("interactive", 1_500)).then((release) => {
      order.push("interactive");
      return release;
    });

    await flushMicrotasks();
    expect(plane.getQueueDepth()).toBe(2);

    hold();
    const interactiveRelease = await interactive;
    expect(order).toEqual(["interactive"]);

    interactiveRelease();
    const bulkRelease = await bulk;
    expect(order).toEqual(["interactive", "bulk"]);

    bulkRelease();
    expect(plane.getActiveCount()).toBe(0);
    expect(plane.getQueueDepth()).toBe(0);
  });

  it("cannot starve bulk work under an interactive flood", async () => {
    const plane = new RpcReadPlane({
      initialCapacity: 1,
      maxCapacity: 1,
      maxQueueDepth: 100,
      serviceTimeMs: 10,
    });

    const hold = await plane.acquire(undefined, context("bulk", 30_000));

    type Entry = { label: string; promise: Promise<() => void> };
    const entries: Entry[] = [];
    for (let index = 0; index < 12; index++) {
      entries.push({
        label: `interactive-${index}`,
        promise: plane.acquire(undefined, context("interactive", 1_500)),
      });
    }
    entries.push({ label: "bulk", promise: plane.acquire(undefined, context("bulk", 30_000)) });

    hold();

    const order: string[] = [];
    const pending = entries.map((entry) =>
      entry.promise.then((release) => ({ ...entry, release })),
    );

    for (let dispatched = 0; dispatched < entries.length; dispatched++) {
      const winnerIndex = await Promise.race(
        pending.map((promise, index) => promise.then(() => index)),
      );
      const winner = await pending[winnerIndex]!;
      order.push(winner.label);
      winner.release();
      pending.splice(winnerIndex, 1);
    }

    const bulkPosition = order.indexOf("bulk");
    expect(bulkPosition).toBeGreaterThanOrEqual(0);
    expect(bulkPosition).toBeLessThan(entries.length - 1);
    expect(plane.getActiveCount()).toBe(0);
  });

  it("refuses at the gate when the estimated wait misses the human deadline", async () => {
    const plane = new RpcReadPlane({
      initialCapacity: 1,
      maxCapacity: 1,
      maxQueueDepth: 500,
      serviceTimeMs: 1_000,
    });

    const hold = await plane.acquire(undefined, context("bulk", 30_000));
    const bulk = Array.from({ length: 20 }, () =>
      plane.acquire(undefined, context("bulk", 30_000)),
    );

    await expect(plane.acquire(undefined, context("interactive", 1_500))).rejects.toMatchObject({
      kind: "deadline_exceeded",
      message: expect.stringContaining("Refused before occupying a slot"),
    });

    expect(plane.snapshot().counters.admission_rejections).toBe(1);
    // The refused read never entered the queue.
    expect(plane.getQueueDepth()).toBe(20);

    hold();
    for (const pending of bulk) {
      const release = await pending;
      release();
    }
    expect(plane.getActiveCount()).toBe(0);
  });

  it("expires a queued read at its deadline instead of letting it hang", async () => {
    const plane = new RpcReadPlane({
      initialCapacity: 1,
      maxCapacity: 1,
      maxQueueDepth: 10,
      serviceTimeMs: 10,
    });

    const hold = await plane.acquire(undefined, context("bulk", 30_000));
    const queued = plane.acquire(undefined, context("bulk", 400));

    await expect(queued).rejects.toMatchObject({
      kind: "deadline_exceeded",
      message: expect.stringContaining("expired while queued"),
    });

    expect(plane.getQueueDepth()).toBe(0);
    expect(plane.snapshot().counters.deadline_rejections).toBe(1);
    hold();
  });

  it("aborts a queued read when the caller signal fires", async () => {
    const plane = new RpcReadPlane({
      initialCapacity: 1,
      maxCapacity: 1,
      maxQueueDepth: 10,
      serviceTimeMs: 10,
    });

    const hold = await plane.acquire(undefined, context("bulk", 30_000));
    const controller = new AbortController();
    const queued = plane.acquire(controller.signal, context("bulk", 30_000));
    expect(plane.getQueueDepth()).toBe(1);

    controller.abort();
    await expect(queued).rejects.toMatchObject({
      kind: "timeout",
      message: expect.stringContaining("aborted while queued"),
    });
    expect(plane.getQueueDepth()).toBe(0);
    expect(plane.snapshot().counters.aborted).toBe(1);
    hold();
  });

  it("refuses work when the local queue is at its depth limit", async () => {
    const metrics: ReadPlaneMetricsSink = {
      activeRequests: 0,
      queueDepth: 0,
      queueFullRejections: 0,
    };
    const plane = new RpcReadPlane({
      initialCapacity: 1,
      maxCapacity: 1,
      maxQueueDepth: 1,
      serviceTimeMs: 10,
      metrics,
    });

    const hold = await plane.acquire(undefined, context("bulk", 30_000));
    const queued = plane.acquire(undefined, context("bulk", 30_000));

    await expect(plane.acquire(undefined, context("bulk", 30_000))).rejects.toMatchObject({
      kind: "deadline_exceeded",
      message: expect.stringContaining("queue depth limit"),
    });

    expect(metrics.queueFullRejections).toBe(1);
    expect(plane.snapshot().counters.queue_full_rejections).toBe(1);

    hold();
    (await queued)();
  });

  it("updates the shared metrics sink as slots come and go", async () => {
    const metrics: ReadPlaneMetricsSink = {
      activeRequests: 0,
      queueDepth: 0,
      queueFullRejections: 0,
    };
    const plane = new RpcReadPlane({
      initialCapacity: 1,
      maxCapacity: 1,
      maxQueueDepth: 10,
      serviceTimeMs: 10,
      metrics,
    });

    const hold = await plane.acquire(undefined, context("bulk", 30_000));
    expect(metrics.activeRequests).toBe(1);

    const queued = plane.acquire(undefined, context("bulk", 30_000));
    expect(metrics.queueDepth).toBe(1);

    hold();
    const release = await queued;
    expect(metrics.activeRequests).toBe(1);
    expect(metrics.queueDepth).toBe(0);

    release();
    expect(metrics.activeRequests).toBe(0);
  });
});

describe("AIMD capacity", () => {
  it("halves on a 429 and grows slowly on success", () => {
    const plane = new RpcReadPlane({ initialCapacity: 4, maxCapacity: 8, minCapacity: 1 });
    expect(plane.snapshot().capacity).toBe(4);

    plane.noteRateLimited();
    expect(plane.snapshot().capacity).toBe(2);

    plane.noteSuccess();
    expect(plane.snapshot().capacity_exact).toBe(2.5);

    for (let index = 0; index < 20; index++) plane.noteSuccess();
    expect(plane.snapshot().capacity).toBe(8);

    for (let index = 0; index < 20; index++) plane.noteRateLimited();
    expect(plane.snapshot().capacity).toBe(1);
    expect(plane.snapshot().counters.rate_limit_events).toBe(21);
  });

  it("drops speculative work first when the provider pushes back", async () => {
    const plane = new RpcReadPlane({
      initialCapacity: 1,
      maxCapacity: 1,
      maxQueueDepth: 20,
      serviceTimeMs: 10,
    });

    const hold = await plane.acquire(undefined, context("bulk", 30_000));
    const speculative = plane.acquire(undefined, context("speculative", 60_000));
    const real = plane.acquire(undefined, context("bulk", 30_000));

    expect(plane.getQueueDepth()).toBe(2);
    plane.noteRateLimited();

    await expect(speculative).rejects.toMatchObject({
      kind: "deadline_exceeded",
      message: expect.stringContaining("Speculative"),
    });
    expect(plane.getQueueDepth()).toBe(1);
    expect(plane.snapshot().counters.rate_limit_drops).toBe(1);

    hold();
    (await real)();
  });
});

describe("attention field", () => {
  it("scores demand in a sliding window and forgets stale entities", () => {
    const field = new AttentionField(60_000, 4);
    field.note("wallet-a", 1_000);
    field.note("wallet-a", 1_001);

    expect(field.score("wallet-a", 1_002)).toBe(0.5);
    expect(field.score("wallet-a", 90_000)).toBe(0);
    expect(field.size()).toBe(0);
  });

  it("orders a hotter entity ahead of a colder one in the same lane", async () => {
    const plane = new RpcReadPlane({
      initialCapacity: 1,
      maxCapacity: 1,
      maxQueueDepth: 10,
      serviceTimeMs: 10,
    });

    const hold = await plane.acquire(undefined, context("bulk", 30_000));
    const order: string[] = [];

    const cold = plane
      .acquire(undefined, context("refresh", 30_000, { entityKey: "cold", attention: 0 }))
      .then((release) => {
        order.push("cold");
        return release;
      });

    const hot = plane
      .acquire(undefined, context("refresh", 30_000, { entityKey: "hot", attention: 1 }))
      .then((release) => {
        order.push("hot");
        return release;
      });

    await flushMicrotasks();
    expect(ATTENTION_MAX_BOOST_MS).toBeGreaterThan(0);

    hold();
    const hotRelease = await hot;
    expect(order).toEqual(["hot"]);
    hotRelease();

    const coldRelease = await cold;
    expect(order).toEqual(["hot", "cold"]);
    coldRelease();
  });
});

describe("snapshot", () => {
  it("is aggregate-only and reports every lane", () => {
    const plane = new RpcReadPlane({ initialCapacity: 3, maxCapacity: 5 });
    const snapshot = plane.snapshot();

    expect(snapshot.capacity).toBe(3);
    expect(snapshot.capacity_exact).toBe(3);
    expect(Object.keys(snapshot.lanes).sort()).toEqual([
      "bulk",
      "interactive",
      "refresh",
      "speculative",
    ]);
    expect(snapshot.lanes.interactive.weight).toBeGreaterThan(snapshot.lanes.bulk.weight);
    expect(snapshot.attention_entities).toBe(0);
    expect(snapshot.counters.admitted).toBe(0);
    // No entity key, address, or operation label is ever exposed here.
    expect(JSON.stringify(snapshot)).not.toContain("entityKey");
    expect(JSON.stringify(snapshot)).not.toContain("wallet");
  });
});
