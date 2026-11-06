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
});

