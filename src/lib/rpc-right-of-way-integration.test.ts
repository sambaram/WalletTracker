import { describe, expect, it, vi } from "vitest";
import { callRpc, isRetryableRpcError, SolanaRpcError, type RpcConfig } from "./solana-rpc.server";
import { withRpcReadContext } from "./rpc-read-context.server";

const config: RpcConfig = {
  url: "https://rpc.invalid",
  host: "rpc.invalid",
  timeoutMs: 12_000,
};

function hangingFetchMock() {
  return vi.fn(
    (_url: string, init: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        const abort = () => {
          const error = new Error("The operation was aborted");
          error.name = "AbortError";
          reject(error);
        };
        if (init.signal?.aborted) {
          abort();
          return;
        }
        init.signal?.addEventListener("abort", abort, { once: true });
      }),
  );
}

describe("Right-of-Way transport wiring", () => {
  it("caps the HTTP timeout at the inherited human deadline", async () => {
    const fetchMock = hangingFetchMock();
    const startedAt = Date.now();

    await expect(
      withRpcReadContext({ lane: "interactive", budgetMs: 1_200 }, () =>
        callRpc(config, "getSlot", [], fetchMock as unknown as typeof fetch),
      ),
    ).rejects.toMatchObject({ kind: "timeout" });

    const elapsed = Date.now() - startedAt;
    // The provider timeout is 12s; the inherited deadline must win.
    expect(elapsed).toBeLessThan(3_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("treats a scheduling refusal as non-retryable", () => {
    expect(isRetryableRpcError(new SolanaRpcError("deadline_exceeded", "refused"))).toBe(false);
  });
});
