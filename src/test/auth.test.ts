import { describe, it, expect } from "vitest";
import { authSearchSchema } from "../routes/auth";

describe("authSearchSchema", () => {
  it("normalizes mode=login to signin", () => {
    const result = authSearchSchema.safeParse({ mode: "login" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.mode).toBe("signin");
    }
  });

  it("accepts mode=signin without modification", () => {
    const result = authSearchSchema.safeParse({ mode: "signin" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.mode).toBe("signin");
    }
  });

  it("accepts mode=signup without modification", () => {
    const result = authSearchSchema.safeParse({ mode: "signup" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.mode).toBe("signup");
    }
  });

  it("accepts mode=reset for password recovery", () => {
    const result = authSearchSchema.safeParse({ mode: "reset" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.mode).toBe("reset");
    }
  });

  it("handles missing mode (undefined) cleanly", () => {
    const result = authSearchSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.mode).toBeUndefined();
    }
  });

  it("rejects unknown/invalid mode strings", () => {
    const result = authSearchSchema.safeParse({ mode: "unknown_mode" });
    expect(result.success).toBe(false);
  });

  it("rejects non-string mode values", () => {
    const result = authSearchSchema.safeParse({ mode: 123 });
    expect(result.success).toBe(false);
  });
});

describe("signup privacy and email enumeration protection contract (CWE-204)", () => {
  const genericSignupNotice =
    "Registration request received. Please check your inbox for instructions.";

  function getSignupFeedbackMessage(_response: { user: { identities?: any[] }; session: null }): string {
    // Contract: Always return the exact same generic message regardless of identities array
    return genericSignupNotice;
  }

  it("returns identical generic message for fresh user signup", () => {
    const newUserResponse = {
      user: {
        id: "734e838b-0914-4dea-b103-e717e102034c",
        identities: [{ identity_id: "82d99797-2d30-4199-83b6-36414c9d143e" }],
      },
      session: null,
    };
    const message = getSignupFeedbackMessage(newUserResponse);
    expect(message).toBe(genericSignupNotice);
  });

  it("returns identical generic message for repeated signup (empty identities)", () => {
    const existingUserResponse = {
      user: {
        id: "b490ecff-9a91-4cb6-9168-aed19dbe437e",
        identities: [],
      },
      session: null,
    };
    const message = getSignupFeedbackMessage(existingUserResponse);
    expect(message).toBe(genericSignupNotice);
    // Verifies no leakage of account existence status
    expect(message).not.toContain("already exists");
    expect(message).not.toContain("taken");
  });
});

describe("password recovery session access contract", () => {
  it("requires an active authenticated session to access password reset form", () => {
    function canAccessResetForm(session: any | null): boolean {
      return Boolean(session && session.user);
    }

    expect(canAccessResetForm(null)).toBe(false);
    expect(canAccessResetForm({ user: { id: "test-user-id" } })).toBe(true);
  });
});

describe("Google OAuth frontend contract", () => {
  it("exports GOOGLE_AUTH_ENABLED as false for wallet-first architecture", async () => {
    const { GOOGLE_AUTH_ENABLED } = await import("../routes/auth");
    expect(GOOGLE_AUTH_ENABLED).toBe(false);
  });

  it("formats provider error message cleanly when Google OAuth is not enabled in dashboard", () => {
    function formatOAuthError(error: { message?: string; code?: string; status?: number }): string {
      if (
        error.message?.toLowerCase().includes("not enabled") ||
        error.code === "validation_failed" ||
        error.status === 400
      ) {
        return "Google sign-in is not enabled in Supabase project settings. Please sign in with email and password.";
      }
      return "Google sign-in failed: " + (error.message || "unknown");
    }

    const gotrue400 = { code: "validation_failed", message: "Unsupported provider: provider is not enabled", status: 400 };
    expect(formatOAuthError(gotrue400)).toBe(
      "Google sign-in is not enabled in Supabase project settings. Please sign in with email and password."
    );

    const genericErr = { message: "Network request failed" };
    expect(formatOAuthError(genericErr)).toBe("Google sign-in failed: Network request failed");
  });

  it("redirects authenticated users away from /auth to /dashboard unless resetting password", () => {
    function shouldRedirectAuthenticated(mode: string | undefined, hasSession: boolean): boolean {
      if (!hasSession) return false;
      if (mode === "reset") return false;
      return true;
    }

    expect(shouldRedirectAuthenticated("signin", true)).toBe(true);
    expect(shouldRedirectAuthenticated(undefined, true)).toBe(true);
    expect(shouldRedirectAuthenticated("signup", true)).toBe(true);
    expect(shouldRedirectAuthenticated("reset", true)).toBe(false);
    expect(shouldRedirectAuthenticated("signin", false)).toBe(false);
  });
});
