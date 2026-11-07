import { describe, it, expect, vi, beforeEach } from "vitest";
import { isRedirect } from "@tanstack/react-router";

// Hoist mock for supabase client
const supabaseMock = vi.hoisted(() => ({
  auth: {
    getUser: vi.fn(),
    getSession: vi.fn(),
  },
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: supabaseMock,
}));

// Import the actual Route object from _authenticated/route
import { Route } from "@/routes/_authenticated/route";

describe("Authenticated Route Guard (_authenticated/route.tsx)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    supabaseMock.auth.getSession.mockResolvedValue({
      data: { session: null },
      error: null,
    });
  });

  it("1. Redirects unauthenticated user (user is null) to /auth", async () => {
    supabaseMock.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: null,
    });

    const beforeLoad = Route.options.beforeLoad;
    expect(beforeLoad).toBeDefined();

    let thrownError: unknown;
    try {
      await beforeLoad!({} as any);
    } catch (err) {
      thrownError = err;
    }

    expect(thrownError).toBeDefined();
    expect(isRedirect(thrownError)).toBe(true);
    expect((thrownError as any).options).toMatchObject({
      to: "/auth",
    });
  });

  it("2. Allows navigation when a valid user is returned by supabase.auth.getUser()", async () => {
    const mockUser = {
      id: "user-12345",
      email: "trader@cadelyt.local",
      app_metadata: {},
      user_metadata: {},
      aud: "authenticated",
      created_at: new Date().toISOString(),
    };

    supabaseMock.auth.getUser.mockResolvedValue({
      data: { user: mockUser },
      error: null,
    });

    const beforeLoad = Route.options.beforeLoad;
    expect(beforeLoad).toBeDefined();

    // Calling beforeLoad with authenticated user should complete cleanly without throwing redirect
    await expect(beforeLoad!({} as any)).resolves.toBeUndefined();
    expect(supabaseMock.auth.getUser).toHaveBeenCalledTimes(1);
  });

  it("3. Redirects safely to /auth when getUser() returns an authentication error with no user", async () => {
    supabaseMock.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "Invalid JWT token", status: 401 },
    });

    const beforeLoad = Route.options.beforeLoad;
    expect(beforeLoad).toBeDefined();

    let thrownError: unknown;
    try {
      await beforeLoad!({} as any);
    } catch (err) {
      thrownError = err;
    }

    expect(thrownError).toBeDefined();
    expect(isRedirect(thrownError)).toBe(true);
    expect((thrownError as any).options).toMatchObject({
      to: "/auth",
    });
  });

  it("4. Configures ssr: false to prevent leaking authenticated markup in initial SSR HTML", () => {
    expect(Route.options.ssr).toBe(false);
  });

  it("5. Allows access via fallback session when getUser() has transient network failure but session exists", async () => {
    supabaseMock.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "Network timeout", status: 504 },
    });
    supabaseMock.auth.getSession.mockResolvedValue({
      data: { session: { user: { id: "u_fallback_1" } } },
      error: null,
    });

    const beforeLoad = Route.options.beforeLoad;
    await expect(beforeLoad!({} as any)).resolves.toBeUndefined();
    expect(supabaseMock.auth.getSession).toHaveBeenCalled();
  });
});
