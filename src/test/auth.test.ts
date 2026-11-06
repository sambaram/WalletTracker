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

describe("signup identity handling contract", () => {
  it("detects existing user signup payload when identities is empty", () => {
    const existingUserResponse = {
      user: {
        id: "b490ecff-9a91-4cb6-9168-aed19dbe437e",
        identities: [],
      },
      session: null,
    };

    const isExistingUser =
      !existingUserResponse.session &&
      Boolean(existingUserResponse.user && (!existingUserResponse.user.identities || existingUserResponse.user.identities.length === 0));

    expect(isExistingUser).toBe(true);
  });

  it("detects fresh new user signup payload when identities has active identity", () => {
    const newUserResponse = {
      user: {
        id: "734e838b-0914-4dea-b103-e717e102034c",
        identities: [{ identity_id: "82d99797-2d30-4199-83b6-36414c9d143e" }],
      },
      session: null,
    };

    const isExistingUser =
      !newUserResponse.session &&
      Boolean(newUserResponse.user && (!newUserResponse.user.identities || newUserResponse.user.identities.length === 0));

    expect(isExistingUser).toBe(false);
  });
});
