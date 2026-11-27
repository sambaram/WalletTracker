import { describe, expect, it } from "vitest";
import {
  getRpcReadContext,
  HUMAN_READ_BUDGET_MS,
  withBulkRead,
  withHumanRead,
  withLiveRead,
  withRpcReadContext,
  withSpeculativeRead,
} from "./rpc-read-context.server";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("RPC read context", () => {
  it("is absent outside any wrapper", () => {
    expect(getRpcReadContext()).toBeUndefined();
  });

  it("propagates the interactive lane and deadline through async work", async () => {
    const captured = await withHumanRead("sync-wallet", async () => {
      await delay(1);
      await Promise.resolve();
      return getRpcReadContext();
    });

    expect(captured?.lane).toBe("interactive");
    expect(captured?.operation).toBe("sync-wallet");
    const remaining = captured!.deadlineAt - Date.now();
    expect(remaining).toBeGreaterThan(HUMAN_READ_BUDGET_MS - 1_000);
    expect(remaining).toBeLessThanOrEqual(HUMAN_READ_BUDGET_MS);
    expect(getRpcReadContext()).toBeUndefined();
  });

  it("keeps concurrent async chains isolated", async () => {
    const [human, bulk] = await Promise.all([
      withHumanRead("human-op", async () => {
        await delay(5);
        return getRpcReadContext()?.lane;
      }),
      withBulkRead("bulk-op", async () => {
        await delay(1);
        return getRpcReadContext()?.lane;
      }),
    ]);

    expect(human).toBe("interactive");
    expect(bulk).toBe("bulk");
  });

  it("lets a nested wrapper override and then restores the outer context", async () => {
    const observations: Array<string | undefined> = [];

    await withHumanRead("outer", async () => {
      observations.push(getRpcReadContext()?.lane);
      await withLiveRead("inner", async () => {
        observations.push(getRpcReadContext()?.lane);
      });
      observations.push(getRpcReadContext()?.lane);
    });

    expect(observations).toEqual(["interactive", "refresh", "interactive"]);
  });

  it("honours a custom budget and optional fields", () => {
    withRpcReadContext(
      {
        lane: "bulk",
        budgetMs: 1_234,
        operation: "backfill",
        entityKey: "public-address",
        attention: 0.25,
      },
      () => {
        const context = getRpcReadContext();
        expect(context).toBeDefined();
        expect(context!.lane).toBe("bulk");
        expect(context!.deadlineAt - Date.now()).toBeLessThanOrEqual(1_234);
        expect(context!.entityKey).toBe("public-address");
        expect(context!.attention).toBe(0.25);
      },
    );
  });

  it("exposes explicit helpers for each clock", () => {
    withHumanRead("human", () => expect(getRpcReadContext()?.lane).toBe("interactive"));
    withLiveRead("live", () => expect(getRpcReadContext()?.lane).toBe("refresh"));
    withBulkRead("bulk", () => expect(getRpcReadContext()?.lane).toBe("bulk"));
    withSpeculativeRead("warm", () => expect(getRpcReadContext()?.lane).toBe("speculative"));
    expect(getRpcReadContext()).toBeUndefined();
  });
});
