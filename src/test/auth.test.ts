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
