import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

describe("Supabase Client Configuration Safety & Validation", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("throws clear error when SUPABASE_URL is missing", async () => {
    delete process.env["VITE_SUPABASE_URL"];
    delete process.env["SUPABASE_URL"];
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] = "test-key-123";

    const { supabase } = await import("@/integrations/supabase/client");
    expect(() => supabase.auth).toThrow(
      /Missing required Supabase client configuration.*VITE_SUPABASE_URL/,
    );
  });

  it("throws clear error when SUPABASE_PUBLISHABLE_KEY is missing", async () => {
    process.env["VITE_SUPABASE_URL"] = "https://zafbemoqtnhtbccubfgu.supabase.co";
    delete process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
    delete process.env["SUPABASE_PUBLISHABLE_KEY"];

    const { supabase } = await import("@/integrations/supabase/client");
    expect(() => supabase.auth).toThrow(
      /Missing required Supabase client configuration.*VITE_SUPABASE_PUBLISHABLE_KEY/,
    );
  });

  it("throws clear error when URL is malformed or invalid", async () => {
    process.env["VITE_SUPABASE_URL"] = "not-a-valid-url";
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] = "test-key-123";

    const { supabase } = await import("@/integrations/supabase/client");
    expect(() => supabase.auth).toThrow(/Invalid Supabase URL/);
  });

  it("treats whitespace-only environment variables as missing", async () => {
    process.env["VITE_SUPABASE_URL"] = "   ";
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] = "   ";

    const { supabase } = await import("@/integrations/supabase/client");
    expect(() => supabase.auth).toThrow(/Missing required Supabase client configuration/);
  });

  it("initializes without throwing when both URL and publishable key are provided", async () => {
    process.env["VITE_SUPABASE_URL"] = "https://zafbemoqtnhtbccubfgu.supabase.co";
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] = "sb_publishable_valid_test_key";

    const { supabase } = await import("@/integrations/supabase/client");
    expect(() => supabase.auth).not.toThrow();
    expect(supabase.auth).toBeDefined();
  });

  it("normalizes the retired project URL and key as a matched canonical pair", async () => {
    const { normalizeSupabaseClientConfig } = await import("@/integrations/supabase/client");

    const normalized = normalizeSupabaseClientConfig(
      "https://jlocpfuhffavjrnqirnb.supabase.co",
      "legacy-publishable-key",
    );

    expect(normalized.url).toBe("https://zafbemoqtnhtbccubfgu.supabase.co");
    expect(normalized.key).toMatch(/^sb_publishable_/);
    expect(normalized.key).not.toBe("legacy-publishable-key");
  });
});
