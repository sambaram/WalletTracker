import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useLiveActivity } from "./useLiveActivity";
import { supabase } from "@/integrations/supabase/client";
import { issueLiveActivityTicket } from "@/lib/live-activity-ticket.functions";

// The hook authenticates the SSE stream with a short-lived ticket, never with a
// session JWT in the URL. Mock the ticket server function accordingly.
vi.mock("@/lib/live-activity-ticket.functions", () => ({
  issueLiveActivityTicket: vi.fn(),
}));

// Mock EventSource
class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  listeners: Record<string, ((e: any) => void)[]> = {};
  closed = false;

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(event: string, cb: (e: any) => void) {
    if (!this.listeners[event]) this.listeners[event] = [];
    this.listeners[event]!.push(cb);
  }

  emit(event: string, data?: any) {
    const list = this.listeners[event] ?? [];
    list.forEach((cb) => cb(data));
  }

  close() {
    this.closed = true;
  }

  onerror: ((e: any) => void) | null = null;
}

describe("useLiveActivity Hook (useLiveActivity.ts)", () => {
  const originalEventSource = globalThis.EventSource;

  beforeEach(() => {
    process.env["VITE_SUPABASE_URL"] = "https://test.supabase.co";
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] = "sb_publishable_test_key";

    MockEventSource.instances = [];
    globalThis.EventSource = MockEventSource as any;

    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: {
        session: {
          access_token: "mock-jwt-token-xyz",
        } as any,
      },
      error: null,
    });

    // A successful ticket issuance is the normal path.
    vi.mocked(issueLiveActivityTicket).mockResolvedValue({
      ok: true,
      ticket: "mock-opaque-ticket",
      expiresAt: Date.now() + 60_000,
    } as never);
  });

  afterEach(() => {
    globalThis.EventSource = originalEventSource;
    vi.restoreAllMocks();
  });

  it("establishes SSE connection with walletId and a short-lived ticket", async () => {
    const onNewActivity = vi.fn();
    const onGapRecovery = vi.fn();

    const { result } = renderHook(() =>
      useLiveActivity({
        walletId: "bae63646-2d3d-4006-a03e-d0f63ad8ca8e",
        address: "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
        onNewActivity,
        onGapRecovery,
      }),
    );

    // Allow the async ticket exchange to settle
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(MockEventSource.instances.length).toBe(1);
    const es = MockEventSource.instances[0]!;
    expect(es.url).toContain("walletId=bae63646-2d3d-4006-a03e-d0f63ad8ca8e");
    // The URL carries only the opaque ticket.
    expect(es.url).toContain("ticket=mock-opaque-ticket");
    // SECURITY: the session JWT must never appear in the stream URL.
    expect(es.url).not.toContain("mock-jwt-token-xyz");
    expect(es.url).not.toContain("token=");

    // Simulate connected event
    await act(async () => {
      es.emit("connected", { data: JSON.stringify({ status: "live" }) });
    });

    expect(result.current.status).toBe("live");
  });

  it("delivers new activity to onNewActivity callback", async () => {
    const onNewActivity = vi.fn();
    const onGapRecovery = vi.fn();

    renderHook(() =>
      useLiveActivity({
        walletId: "bae63646-2d3d-4006-a03e-d0f63ad8ca8e",
        address: "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
        onNewActivity,
        onGapRecovery,
      }),
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const es = MockEventSource.instances[0]!;
    const mockActivity = {
      id: "row-123",
      signature: "sig1234567890",
      status: "success",
      classification: "swap",
    };

    await act(async () => {
      es.emit("activity", { data: JSON.stringify(mockActivity) });
    });

    expect(onNewActivity).toHaveBeenCalledWith(mockActivity);
  });

  it("triggers gap recovery upon reconnect after a drop", async () => {
    const onNewActivity = vi.fn();
    const onGapRecovery = vi.fn();

    const { result } = renderHook(() =>
      useLiveActivity({
        walletId: "bae63646-2d3d-4006-a03e-d0f63ad8ca8e",
        address: "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
        onNewActivity,
        onGapRecovery,
      }),
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const es1 = MockEventSource.instances[0]!;
    await act(async () => {
      es1.emit("connected", {});
    });
    expect(result.current.status).toBe("live");
    expect(onGapRecovery).not.toHaveBeenCalled();

    // Trigger error / drop
    await act(async () => {
      if (es1.onerror) es1.onerror(new Event("error"));
    });
    expect(result.current.status).toBe("reconnecting");

    // Manually trigger reconnect
    await act(async () => {
      result.current.reconnect();
      await Promise.resolve();
    });

    const es2 = MockEventSource.instances[1]!;
    await act(async () => {
      es2.emit("connected", {});
    });

    expect(result.current.status).toBe("live");
    // Gap recovery should now have fired to catch up missed transactions
    expect(onGapRecovery).toHaveBeenCalledTimes(1);
  });

  // -------------------------------------------------------------------------
  // Window 2 — automatic HTTP polling fallback when the stream is unavailable
  // -------------------------------------------------------------------------

  describe("Window 2 — HTTP polling fallback", () => {
    const WALLET_ID = "bae63646-2d3d-4006-a03e-d0f63ad8ca8e";
    const ADDRESS = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";

    async function flushPromises(times = 8) {
      await act(async () => {
        for (let i = 0; i < times; i++) {
          await Promise.resolve();
        }
      });
    }

    function setVisibility(value: "visible" | "hidden") {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => value,
      });
    }

    function renderLive(onGapRecovery: () => Promise<void>) {
      // Keep callback identities stable across re-renders, otherwise the hook's
      // connect effect tears down and re-opens the stream on every status update.
      const onNewActivity = vi.fn();
      return renderHook(() =>
        useLiveActivity({
          walletId: WALLET_ID,
          address: ADDRESS,
          onNewActivity,
          onGapRecovery,
        }),
      );
    }

    beforeEach(() => {
      vi.useFakeTimers();
      setVisibility("visible");
    });

    afterEach(() => {
      vi.useRealTimers();
      // Remove the instance override; jsdom's prototype getter reports "visible".
      delete (document as unknown as { visibilityState?: unknown }).visibilityState;
    });

    it("switches to foreground polling after the SSE retry budget and polls every 60s", async () => {
      const onGapRecovery = vi.fn().mockResolvedValue(undefined);
      const { result } = renderLive(onGapRecovery);

      await flushPromises();
      expect(MockEventSource.instances).toHaveLength(1);

      // Four consecutive stream failures cross the 3-retry budget.
      for (let failure = 1; failure <= 4; failure++) {
        const es = MockEventSource.instances[failure - 1]!;
        await act(async () => {
          es.onerror?.(new Event("error"));
        });

        if (failure < 4) {
          expect(result.current.status).toBe("reconnecting");
          await act(async () => {
            await vi.advanceTimersByTimeAsync(5_000);
          });
          await flushPromises();
          expect(MockEventSource.instances).toHaveLength(failure + 1);
        }
      }

      expect(result.current.status).toBe("polling");

      // While visible, the UI is served by a 60s HTTP poll to protect RPC credits.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(onGapRecovery).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(onGapRecovery).toHaveBeenCalledTimes(2);

      // Returning to the tab re-establishes SSE and leaves polling behind.
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await flushPromises();

      const recovered = MockEventSource.instances.at(-1)!;
      await act(async () => {
        recovered.emit("connected", {});
      });
      expect(result.current.status).toBe("live");
    }, 20_000);

    it("degrades to polling immediately when the stream ticket cannot be issued", async () => {
      vi.mocked(issueLiveActivityTicket).mockResolvedValue({ ok: false } as never);
      const onGapRecovery = vi.fn().mockResolvedValue(undefined);
      const { result } = renderLive(onGapRecovery);

      await flushPromises();

      expect(result.current.status).toBe("polling");
      // No EventSource is opened when the server refuses a ticket.
      expect(MockEventSource.instances).toHaveLength(0);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(onGapRecovery).toHaveBeenCalledTimes(1);
    }, 20_000);

    it("never polls a hidden tab and resumes once it becomes visible", async () => {
      vi.mocked(issueLiveActivityTicket).mockResolvedValue({ ok: false } as never);
      setVisibility("hidden");
      const onGapRecovery = vi.fn().mockResolvedValue(undefined);
      const { result } = renderLive(onGapRecovery);

      await flushPromises();
      expect(result.current.status).toBe("polling");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });
      expect(onGapRecovery).not.toHaveBeenCalled();

      setVisibility("visible");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(onGapRecovery).toHaveBeenCalledTimes(1);
    }, 20_000);
  });
});
