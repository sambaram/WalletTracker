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
});
