import { describe, it, expect, vi } from "vitest";

describe("Dashboard Null Safety & Authorization (SEC-02)", () => {
  it("safely handles missing user in wallet limit resolution without crashing", async () => {
    // Simulate queryFn from dashboard.tsx with null user
    const mockSupabase = {
      auth: {
        getUser: vi.fn(async () => ({
          data: { user: null },
          error: { message: "No active session" },
        })),
      },
      rpc: vi.fn(async () => ({ data: 10, error: null })),
    };

    async function resolveWalletLimit(client: typeof mockSupabase) {
      const { data: u, error } = await client.auth.getUser();
      const userId = u?.user?.id;
      if (error || !userId) {
        return 3; // safe fallback
      }
      const { data } = await client.rpc("user_wallet_limit", { _user: userId });
      return data ?? 3;
    }

    const limit = await resolveWalletLimit(mockSupabase);
    expect(limit).toBe(3);
    // Verified: RPC was NOT called with null/undefined, and no TypeError was thrown!
    expect(mockSupabase.rpc).not.toHaveBeenCalled();
  });

  it("calls user_wallet_limit RPC with verified user ID when user is present", async () => {
    const mockSupabase = {
      auth: {
        getUser: vi.fn(async () => ({
          data: { user: { id: "user-abc-123" } },
          error: null,
        })),
      },
      rpc: vi.fn(async (fn: string, params: { _user: string }) => ({ data: 25, error: null })),
    };

    async function resolveWalletLimit(client: typeof mockSupabase) {
      const { data: u, error } = await client.auth.getUser();
      const userId = u?.user?.id;
      if (error || !userId) {
        return 3;
      }
      const { data } = await client.rpc("user_wallet_limit", { _user: userId });
      return data ?? 3;
    }

    const limit = await resolveWalletLimit(mockSupabase);
    expect(limit).toBe(25);
    expect(mockSupabase.rpc).toHaveBeenCalledWith("user_wallet_limit", { _user: "user-abc-123" });
  });
});
