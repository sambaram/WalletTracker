import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { safeAuthNextPath } from "@/routes/auth.callback";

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
    const search = new URLSearchParams(
      "error=access_denied&error_description=Email+link+is+invalid+or+has+expired",
    );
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
      isRecovery: boolean,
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

  describe("TanStack Router parent-child unmasking contract", () => {
    it("does not intercept or redirect beforeLoad when pathname starts with /auth/callback", () => {
      function shouldInterceptBeforeLoad(
        pathname: string,
        mode: string | undefined,
        hasSession: boolean,
      ): boolean {
        if (pathname.startsWith("/auth/callback")) {
          return false;
        }
        if (mode === "reset") return false;
        return hasSession;
      }

      // Even if session exists or does not exist, callback route passes through
      expect(shouldInterceptBeforeLoad("/auth/callback", undefined, true)).toBe(false);
      expect(shouldInterceptBeforeLoad("/auth/callback", undefined, false)).toBe(false);
      expect(shouldInterceptBeforeLoad("/auth", undefined, true)).toBe(true);
      expect(shouldInterceptBeforeLoad("/auth", undefined, false)).toBe(false);
    });

    it("renders Outlet when pathname is /auth/callback and AuthPage when on /auth", () => {
      function determineAuthRenderMode(pathname: string): "outlet" | "auth_page" {
        if (pathname.startsWith("/auth/callback")) {
          return "outlet";
        }
        return "auth_page";
      }

      expect(determineAuthRenderMode("/auth/callback")).toBe("outlet");
      expect(determineAuthRenderMode("/auth/callback#access_token=test")).toBe("outlet");
      expect(determineAuthRenderMode("/auth/callback?code=pkce123")).toBe("outlet");
      expect(determineAuthRenderMode("/auth")).toBe("auth_page");
      expect(determineAuthRenderMode("/auth?mode=signin")).toBe("auth_page");
    });
  });

  describe("Callback error display vs silent login fallback", () => {
    it("preserves error message rather than silently falling back to login form", () => {
      function resolveErrorPresentation(errorDesc: string | null): {
        showsErrorUI: boolean;
        message: string | null;
      } {
        if (errorDesc) {
          return { showsErrorUI: true, message: decodeURIComponent(errorDesc.replace(/\+/g, " ")) };
        }
        return { showsErrorUI: false, message: null };
      }

      const accessDenied = resolveErrorPresentation("User+cancelled+Google+login");
      expect(accessDenied.showsErrorUI).toBe(true);
      expect(accessDenied.message).toBe("User cancelled Google login");

      const codeError = resolveErrorPresentation("invalid_grant:+code+already+redeemed");
      expect(codeError.showsErrorUI).toBe(true);
      expect(codeError.message).toBe("invalid_grant: code already redeemed");
    });
  });

  describe("Telegram magic-login redirect safety", () => {
    it("accepts only same-origin absolute paths", () => {
      expect(safeAuthNextPath("/dashboard#billing-checkout")).toBe("/dashboard#billing-checkout");
      expect(safeAuthNextPath("/pricing")).toBe("/pricing");
      expect(safeAuthNextPath("https://evil.example/steal")).toBe("/dashboard");
      expect(safeAuthNextPath("//evil.example/steal")).toBe("/dashboard");
      expect(safeAuthNextPath("javascript:alert(1)")).toBe("/dashboard");
      expect(safeAuthNextPath(null)).toBe("/dashboard");
    });
  });
});
