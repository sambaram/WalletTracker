import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

describe("Server-Side Supabase Client (client.server.ts)", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("throws clear error when SUPABASE_URL is missing", async () => {
    delete process.env["SUPABASE_URL"];
    process.env["SUPABASE_SECRET_KEY"] = "sb_secret_test_123456789";

    const { supabaseAdmin, _resetSupabaseAdminClient } = await import("./client.server");
    _resetSupabaseAdminClient();

    expect(() => supabaseAdmin.auth).toThrow(/Missing Supabase server environment variable\(s\):.*SUPABASE_URL/);
  });

  it("throws clear error when both SUPABASE_SECRET_KEY and SUPABASE_SERVICE_ROLE_KEY are missing", async () => {
    process.env["SUPABASE_URL"] = "https://zafbemoqtnhtbccubfgu.supabase.co";
    delete process.env["SUPABASE_SECRET_KEY"];
    delete process.env["SUPABASE_SERVICE_ROLE_KEY"];

    const { supabaseAdmin, _resetSupabaseAdminClient } = await import("./client.server");
    _resetSupabaseAdminClient();

    expect(() => supabaseAdmin.auth).toThrow(/Missing Supabase server environment variable\(s\):.*SUPABASE_SECRET_KEY/);
  });

  it("throws clear error when SUPABASE_URL is invalid", async () => {
    process.env["SUPABASE_URL"] = "not-a-valid-url";
    process.env["SUPABASE_SECRET_KEY"] = "sb_secret_test_123456789";

    const { supabaseAdmin, _resetSupabaseAdminClient } = await import("./client.server");
    _resetSupabaseAdminClient();

    expect(() => supabaseAdmin.auth).toThrow(/Invalid Supabase server URL provided/);
  });

  it("initializes successfully with modern SUPABASE_SECRET_KEY", async () => {
    process.env["SUPABASE_URL"] = "https://zafbemoqtnhtbccubfgu.supabase.co";
    process.env["SUPABASE_SECRET_KEY"] = "sb_secret_test_valid_staging_secret";
    delete process.env["SUPABASE_SERVICE_ROLE_KEY"];

    const { supabaseAdmin, _resetSupabaseAdminClient } = await import("./client.server");
    _resetSupabaseAdminClient();

    expect(() => supabaseAdmin.auth).not.toThrow();
    expect(supabaseAdmin.auth).toBeDefined();
  });

  it("falls back to legacy SUPABASE_SERVICE_ROLE_KEY when modern key is absent", async () => {
    process.env["SUPABASE_URL"] = "https://zafbemoqtnhtbccubfgu.supabase.co";
    delete process.env["SUPABASE_SECRET_KEY"];
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "legacy_jwt_service_role_key";

    const { supabaseAdmin, _resetSupabaseAdminClient } = await import("./client.server");
    _resetSupabaseAdminClient();

    expect(() => supabaseAdmin.auth).not.toThrow();
    expect(supabaseAdmin.auth).toBeDefined();
  });

  it("handles whitespace in environment variables safely", async () => {
    process.env["SUPABASE_URL"] = "   https://zafbemoqtnhtbccubfgu.supabase.co   ";
    process.env["SUPABASE_SECRET_KEY"] = "   sb_secret_trimmed_key   ";

    const { supabaseAdmin, _resetSupabaseAdminClient } = await import("./client.server");
    _resetSupabaseAdminClient();

    expect(() => supabaseAdmin.auth).not.toThrow();
    expect(supabaseAdmin.auth).toBeDefined();
  });
});
