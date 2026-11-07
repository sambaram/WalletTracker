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

describe("Authenticated Route Guard (_authenticated/route.tsx) — Security Hardening", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
      await beforeLoad!({ location: { href: "/dashboard" } } as any);
    } catch (err) {
      thrownError = err;
    }

    expect(thrownError).toBeDefined();
    expect(isRedirect(thrownError)).toBe(true);
    expect((thrownError as any).options).toMatchObject({
      to: "/auth",
      search: { redirect: "/dashboard" },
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

    await expect(beforeLoad!({ location: { href: "/dashboard" } } as any)).resolves.toBeUndefined();
    expect(supabaseMock.auth.getUser).toHaveBeenCalledTimes(1);
  });

  it("3. Redirects safely to /auth when getUser() returns an authentication error (SEC-01 Fail Closed)", async () => {
    supabaseMock.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "Invalid or expired JWT token", status: 401 },
    });

    const beforeLoad = Route.options.beforeLoad;
    expect(beforeLoad).toBeDefined();

    let thrownError: unknown;
    try {
      await beforeLoad!({ location: { href: "/dashboard" } } as any);
    } catch (err) {
      thrownError = err;
    }

    expect(thrownError).toBeDefined();
    expect(isRedirect(thrownError)).toBe(true);
    expect((thrownError as any).options).toMatchObject({
      to: "/auth",
      search: { redirect: "/dashboard" },
    });
  });

  it("4. SEC-01 Regression: Does NOT trust unverified local session when getUser() fails", async () => {
    // Attack scenario: User is banned or session revoked on server, but local storage has a stale session
    supabaseMock.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "Session revoked", status: 401 },
    });
    supabaseMock.auth.getSession.mockResolvedValue({
      data: { session: { user: { id: "stale-revoked-user" } } },
      error: null,
    });

    const beforeLoad = Route.options.beforeLoad;

    let thrownError: unknown;
    try {
      await beforeLoad!({ location: { href: "/dashboard" } } as any);
    } catch (err) {
      thrownError = err;
    }

    // Must fail closed and redirect to /auth despite local session existence!
    expect(thrownError).toBeDefined();
    expect(isRedirect(thrownError)).toBe(true);
    expect((thrownError as any).options).toMatchObject({
      to: "/auth",
    });
    // getSession must not even be used to bypass authentication
    expect(supabaseMock.auth.getSession).not.toHaveBeenCalled();
  });

  it("5. Configures ssr: false to prevent leaking authenticated markup in initial SSR HTML", () => {
    expect(Route.options.ssr).toBe(false);
  });
});
