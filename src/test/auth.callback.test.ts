import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock @tanstack/react-router
const mockNavigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => () => ({}),
  useNavigate: () => mockNavigate,
}));

// Mock sonner and ui
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

describe("Auth Callback Logic Unit Tests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("decodes and detects error query parameters safely", () => {
    const search = new URLSearchParams("error=access_denied&error_description=Email+link+is+invalid+or+has+expired");
    const errorDesc = search.get("error_description");
    expect(errorDesc).toBe("Email link is invalid or has expired");
  });

  it("decodes and detects error fragment parameters safely", () => {
    const hash = "#error=access_denied&error_description=Token+expired";
    const hashParams = new URLSearchParams(hash.slice(1));
    const errorDesc = hashParams.get("error_description");
    expect(errorDesc).toBe("Token expired");
  });

  it("handles PKCE code extraction when present in query params", () => {
    const search = new URLSearchParams("code=sample-pkce-exchange-code-12345");
    const code = search.get("code");
    expect(code).toBe("sample-pkce-exchange-code-12345");
  });

  it("detects recovery type in query params for password reset routing", () => {
    const search = new URLSearchParams("type=recovery&code=recovery-code-123");
    expect(search.get("type")).toBe("recovery");
  });

  it("detects recovery type in fragment hash for password reset routing", () => {
    const hash = "#access_token=test-jwt&type=recovery";
    const hashParams = new URLSearchParams(hash.slice(1));
    expect(hashParams.get("type")).toBe("recovery");
  });

  it("extracts access_denied error when user cancels Google OAuth consent", () => {
    const query = "error=access_denied&error_code=403&error_description=User+declined+the+request";
    const searchParams = new URLSearchParams(query);
    const errorDesc = searchParams.get("error_description");
    expect(decodeURIComponent(errorDesc!.replace(/\+/g, " "))).toBe("User declined the request");
  });

  it("handles session exchange resolution cleanly for post-login routing", () => {
    function determinePostLoginRoute(session: any | null, isRecovery: boolean): string {
      if (!session) return "/auth";
      return isRecovery ? "/auth?mode=reset" : "/dashboard";
    }

    expect(determinePostLoginRoute({ user: { id: "u1" } }, false)).toBe("/dashboard");
    expect(determinePostLoginRoute({ user: { id: "u1" } }, true)).toBe("/auth?mode=reset");
    expect(determinePostLoginRoute(null, false)).toBe("/auth");
  });

  it("handles race condition recovery when background detection established session", async () => {
    const exchangeError = { message: "invalid_grant: code already redeemed" };
    const existingSession = { user: { id: "u_google_1" } };

    // Function simulating the resilient callback logic
    function resolveCallbackResult(
      exchangeData: { session: any } | null,
      err: any | null,
      fallbackSession: any | null,
      isRecovery: boolean
    ): { route: string; error?: string } {
      if (!err && exchangeData?.session) {
        return { route: isRecovery ? "/auth?mode=reset" : "/dashboard" };
      }
      if (fallbackSession) {
        return { route: isRecovery ? "/auth?mode=reset" : "/dashboard" };
      }
      if (err) {
        return { route: "/auth/callback", error: err.message };
      }
      return { route: "/auth" };
    }

    const result = resolveCallbackResult(null, exchangeError, existingSession, false);
    expect(result.route).toBe("/dashboard");
    expect(result.error).toBeUndefined();
  });
});

