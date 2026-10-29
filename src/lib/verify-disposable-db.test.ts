import { describe, expect, it, vi } from "vitest";
import {
  assertSafeLocalHost,
  assertValidDisposableDbName,
  DISPOSABLE_DB_PREFIX,
  MIGRATIONS,
  pgQuoteIdent,
  withTemporaryRole,
} from "../../scripts/verify-disposable-db";

describe("verify-disposable-db safety guards", () => {
  describe("assertSafeLocalHost", () => {
    it("allows loopback hosts", () => {
      expect(() => assertSafeLocalHost("127.0.0.1")).not.toThrow();
      expect(() => assertSafeLocalHost("localhost")).not.toThrow();
      expect(() => assertSafeLocalHost("::1")).not.toThrow();
      expect(() => assertSafeLocalHost("  127.0.0.1  ")).not.toThrow();
    });

    it("refuses remote, staging, and production hosts", () => {
      expect(() => assertSafeLocalHost("db.noisjkuyysmwyqlgurpk.supabase.co")).toThrow(
        /SAFETY REFUSAL/,
      );
      expect(() => assertSafeLocalHost("192.168.1.100")).toThrow(/SAFETY REFUSAL/);
      expect(() => assertSafeLocalHost("supabase.co")).toThrow(/SAFETY REFUSAL/);
      expect(() => assertSafeLocalHost("aws.rds.amazonaws.com")).toThrow(/SAFETY REFUSAL/);
      expect(() => assertSafeLocalHost("")).toThrow(/SAFETY REFUSAL/);
    });
  });

  describe("assertValidDisposableDbName", () => {
    it("accepts valid disposable database names with strict prefix", () => {
      const validName = `${DISPOSABLE_DB_PREFIX}1730000000_12345`;
      expect(() => assertValidDisposableDbName(validName)).not.toThrow();
    });

    it("rejects non-disposable or dangerous database names", () => {
      expect(() => assertValidDisposableDbName("postgres")).toThrow(/SAFETY REFUSAL/);
      expect(() => assertValidDisposableDbName("template1")).toThrow(/SAFETY REFUSAL/);
      expect(() => assertValidDisposableDbName("cadelyt_production")).toThrow(/SAFETY REFUSAL/);
      expect(() => assertValidDisposableDbName(`${DISPOSABLE_DB_PREFIX}drop;--`)).toThrow(
        /SAFETY REFUSAL/,
      );
      expect(() => assertValidDisposableDbName("")).toThrow(/SAFETY REFUSAL/);
    });
  });

  describe("pgQuoteIdent", () => {
    it("encloses simple identifiers in double quotes", () => {
      expect(pgQuoteIdent("my_table")).toBe('"my_table"');
      expect(pgQuoteIdent("cadelyt_disposable_123")).toBe('"cadelyt_disposable_123"');
    });

    it("properly escapes embedded double quotes by doubling them", () => {
      expect(pgQuoteIdent('test"db')).toBe('"test""db"');
      expect(pgQuoteIdent('a"b"c')).toBe('"a""b""c"');
      expect(pgQuoteIdent('"""')).toBe('""""""""');
    });
  });

  describe("withTemporaryRole", () => {
    it("executes fn inside SET ROLE and resets role on success", async () => {
      const callLog: string[] = [];
      const fakeSql = Object.assign((val: string) => `"${val}"`, {
        unsafe: vi.fn(async (q: string) => {
          callLog.push(q);
        }),
      }) as unknown as import("postgres").Sql;

      const res = await withTemporaryRole(fakeSql, "authenticated", async () => {
        callLog.push("fn_executed");
        return "fn_result";
      });

      expect(res).toBe("fn_result");
      expect(callLog).toEqual(['SET ROLE "authenticated";', "fn_executed", "RESET ROLE;"]);
    });

    it("always resets role even when the inner fn throws", async () => {
      const callLog: string[] = [];
      const fakeSql = Object.assign((val: string) => `"${val}"`, {
        unsafe: vi.fn(async (q: string) => {
          callLog.push(q);
        }),
      }) as unknown as import("postgres").Sql;

      await expect(
        withTemporaryRole(fakeSql, "anon", async () => {
          callLog.push("fn_about_to_throw");
          throw new Error("test_inner_error");
        }),
      ).rejects.toThrow("test_inner_error");

      expect(callLog).toEqual(['SET ROLE "anon";', "fn_about_to_throw", "RESET ROLE;"]);
    });
  });

  describe("migration list ordering", () => {
    it("lists migrations 0000 through 0012 in exact sequential order", () => {
      expect(MIGRATIONS).toEqual([
        "0000_migration.sql",
        "0001_wallet_activity.sql",
        "0002_wallet_activity_repair_attempts.sql",
        "0003_harden_wallet_limit_and_owner_guard.sql",
        "0004_harden_service_role_trust_boundary.sql",
        "0005_fix_trigger_helper_execute_and_search_path.sql",
        "0006_billing_invoices_and_payments.sql",
        "0007_billing_payment_hardening.sql",
        "0008_atomic_telegram_linking.sql",
        "0009_telegram_alert_deliveries.sql",
        "0010_outbox_reconciliation_and_fencing.sql",
        "0011_reset_linked_at_on_relink.sql",
        "0012_enforce_lease_expiry_on_mutators.sql",
      ]);
    });
  });
});
