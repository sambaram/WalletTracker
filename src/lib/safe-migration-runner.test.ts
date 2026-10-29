import { describe, expect, it } from "vitest";
import {
  planMigrations,
  executeMigrations,
  inspectDatabaseIdentity,
  validateTargetAllowList,
  MIGRATION_HISTORY_TABLE_DDL,
  type TargetDatabaseIdentity,
  type TargetAllowListConfig,
} from "./safe-migration-runner";
import { MIGRATION_MANIFEST } from "./migration-manifest";

describe("safe-migration-runner unit logic", () => {
  it("includes all required DDL columns and constraints in MIGRATION_HISTORY_TABLE_DDL", () => {
    expect(MIGRATION_HISTORY_TABLE_DDL).toContain("cadelyt_meta.migration_history");
    expect(MIGRATION_HISTORY_TABLE_DDL).toContain("sequence integer PRIMARY KEY");
    expect(MIGRATION_HISTORY_TABLE_DDL).toContain("filename text NOT NULL UNIQUE");
    expect(MIGRATION_HISTORY_TABLE_DDL).toContain("sha256 text NOT NULL");
    expect(MIGRATION_HISTORY_TABLE_DDL).toContain("applied_at timestamptz");
    expect(MIGRATION_HISTORY_TABLE_DDL).toContain("REVOKE ALL ON SCHEMA cadelyt_meta FROM PUBLIC");
  });

  it("manifest exports exactly 13 migrations", () => {
    expect(MIGRATION_MANIFEST.length).toBe(13);
  });

  describe("validateTargetAllowList pure unit checks", () => {
    const validStagingIdentity: TargetDatabaseIdentity = {
      databaseName: "postgres",
      currentUser: "postgres",
      serverAddr: "192.0.2.1",
      serverVersion: "PostgreSQL 15.6 on x86_64",
      hasAuthSchema: true,
      hasAuthUid: true,
      hasMigrationHistoryTable: false,
    };

    const validStagingConfig: TargetAllowListConfig = {
      allowedHosts: [
        "db.zafbemoqtnhtbccubfgu.supabase.co:5432",
        "db.zafbemoqtnhtbccubfgu.supabase.co",
      ],
      allowedDatabases: ["postgres"],
      allowedUsers: ["postgres"],
    };

    it("approves exact staging host even when connected cloud server IP is distinct", () => {
      // Supabase VPC internal IP (e.g. 10.0.1.5) should NOT cause failure when allowedServerIps is not configured
      const cloudVpcIdentity: TargetDatabaseIdentity = {
        ...validStagingIdentity,
        serverAddr: "10.0.1.5",
      };
      const res = validateTargetAllowList(
        cloudVpcIdentity,
        { host: "db.zafbemoqtnhtbccubfgu.supabase.co", port: 5432 },
        validStagingConfig,
      );
      expect(res.valid).toBe(true);
      expect(res.reason).toBeUndefined();
    });

    it("normalizes host casing and trailing dots safely", () => {
      const res = validateTargetAllowList(
        validStagingIdentity,
        { host: "DB.ZAFBEMOQTNHTBCCUBFGU.SUPABASE.CO.", port: 5432 },
        validStagingConfig,
      );
      expect(res.valid).toBe(true);
    });

    it("rejects production project reference jlocpfuhffavjrnqirnb even if added to allowedHosts", () => {
      const maliciousConfig: TargetAllowListConfig = {
        ...validStagingConfig,
        allowedHosts: [
          ...validStagingConfig.allowedHosts!,
          "db.jlocpfuhffavjrnqirnb.supabase.co:5432",
        ],
      };
      const res = validateTargetAllowList(
        validStagingIdentity,
        { host: "db.jlocpfuhffavjrnqirnb.supabase.co", port: 5432 },
        maliciousConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain("matches prohibited production endpoint");
    });

    it("rejects unapproved hostname", () => {
      const res = validateTargetAllowList(
        validStagingIdentity,
        { host: "other-staging.example.com", port: 5432 },
        validStagingConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain("Target host (other-staging.example.com:5432) is not permitted by allow-list");
    });

    it("rejects unapproved port on allowed host", () => {
      const res = validateTargetAllowList(
        validStagingIdentity,
        { host: "db.zafbemoqtnhtbccubfgu.supabase.co", port: 6543 }, // e.g. transaction pooler port when only 5432 is allowed
        validStagingConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain("Target host (db.zafbemoqtnhtbccubfgu.supabase.co:6543) is not permitted by allow-list");
    });

    it("rejects unauthorized database name", () => {
      const wrongDbIdentity = { ...validStagingIdentity, databaseName: "production_db" };
      const res = validateTargetAllowList(
        wrongDbIdentity,
        { host: "db.zafbemoqtnhtbccubfgu.supabase.co", port: 5432 },
        validStagingConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain("Target database (production_db) is not permitted by allow-list");
    });

    it("rejects unauthorized database role/user", () => {
      const wrongUserIdentity = { ...validStagingIdentity, currentUser: "anon" };
      const res = validateTargetAllowList(
        wrongUserIdentity,
        { host: "db.zafbemoqtnhtbccubfgu.supabase.co", port: 5432 },
        validStagingConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain("Connected database role (anon) is not permitted by allow-list");
    });

    it("fails closed on null serverAddr unless allowLocalSocket is explicitly enabled", () => {
      const nullAddrIdentity = { ...validStagingIdentity, serverAddr: null };
      const res = validateTargetAllowList(
        nullAddrIdentity,
        { host: "db.zafbemoqtnhtbccubfgu.supabase.co", port: 5432 },
        validStagingConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain("Connected server address is NULL (local socket/pipe)");
    });

    it("enforces allowedServerIps if explicitly configured and rejects mismatch", () => {
      const ipRestrictedConfig: TargetAllowListConfig = {
        ...validStagingConfig,
        allowedServerIps: ["192.0.2.1"],
      };
      const unexpectedIpIdentity = { ...validStagingIdentity, serverAddr: "198.51.100.99" };
      const res = validateTargetAllowList(
        unexpectedIpIdentity,
        { host: "db.zafbemoqtnhtbccubfgu.supabase.co", port: 5432 },
        ipRestrictedConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain("Target database server IP (198.51.100.99) does not match allowed server IPs allow-list");
    });

    it("fails closed when allow-list configuration is missing or empty", () => {
      const resEmpty = validateTargetAllowList(
        validStagingIdentity,
        { host: "db.zafbemoqtnhtbccubfgu.supabase.co", port: 5432 },
        { allowedHosts: [], allowedDatabases: ["postgres"], allowedUsers: ["postgres"] },
      );
      expect(resEmpty.valid).toBe(false);
      expect(resEmpty.reason).toContain("Target allow-list configuration is incomplete or missing");
    });
  });

  describe("executeMigrations dry-run execution order and mock query isolation", () => {
    function createMockSql(identityRows: any[]) {
      const executedQueries: string[] = [];

      const mockSql = ((strings: TemplateStringsArray, ...values: any[]) => {
        const queryText = strings.join("?");
        executedQueries.push(queryText);

        if (queryText.includes("current_database() AS db_name")) {
          return Promise.resolve(identityRows);
        }

        // Any secondary queries (readMigrationHistory, getExistingPublicTables, etc.)
        return Promise.resolve([]);
      }) as any;

      mockSql.unsafe = (query: string) => {
        executedQueries.push(query);
        return Promise.resolve([]);
      };

      return { mockSql, executedQueries };
    }

    const validIdentityRow = {
      db_name: "postgres",
      curr_user: "postgres",
      srv_addr: "192.0.2.1",
      srv_ver: "PostgreSQL 15.6 on x86_64",
      has_auth: true,
      has_uid: true,
      has_history: false,
    };

    const validAllowList: TargetAllowListConfig = {
      allowedHosts: [
        "db.zafbemoqtnhtbccubfgu.supabase.co:5432",
        "db.zafbemoqtnhtbccubfgu.supabase.co",
        "192.0.2.1:5432",
        "192.0.2.1",
      ],
      allowedDatabases: ["postgres"],
      allowedUsers: ["postgres"],
    };

    it("rejects unauthorized target before calling planMigrations or issuing secondary schema queries", async () => {
      const { mockSql, executedQueries } = createMockSql([validIdentityRow]);

      const result = await executeMigrations(mockSql, {
        dryRun: true,
        skipDirectoryAudit: true,
        targetConfig: {
          resolvedTarget: { host: "db.jlocpfuhffavjrnqirnb.supabase.co", port: 5432 }, // prohibited production host
          allowList: validAllowList,
        },
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("matches prohibited production endpoint");
      expect(result.plan.classification).toBe("S4_UNKNOWN_OR_INCONSISTENT");

      // Verify that ONLY the single identity query was executed and no planMigrations queries occurred
      expect(executedQueries.length).toBe(1);
      expect(executedQueries[0]).toContain("current_database() AS db_name");
      expect(executedQueries.some((q) => q.includes("cadelyt_meta.migration_history"))).toBe(false);
      expect(executedQueries.some((q) => q.includes("pg_tables"))).toBe(false);
    });

    it("fails closed when allow-list is completely omitted in dry-run", async () => {
      const { mockSql, executedQueries } = createMockSql([validIdentityRow]);

      const result = await executeMigrations(mockSql, {
        dryRun: true,
        skipDirectoryAudit: true,
        targetConfig: {
          resolvedTarget: { host: "db.zafbemoqtnhtbccubfgu.supabase.co", port: 5432 },
          // allowList is intentionally omitted to verify missing allow-list handling
        },
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("Target allow-list configuration is incomplete or missing");
      expect(executedQueries.length).toBe(1);
      expect(executedQueries[0]).toContain("current_database() AS db_name");
    });

    it("fails closed on null serverAddr even if host is allowed and allowLocalSocket is false", async () => {
      const nullAddrRow = { ...validIdentityRow, srv_addr: null };
      const { mockSql, executedQueries } = createMockSql([nullAddrRow]);

      const result = await executeMigrations(mockSql, {
        dryRun: true,
        skipDirectoryAudit: true,
        targetConfig: {
          resolvedTarget: { host: "db.zafbemoqtnhtbccubfgu.supabase.co", port: 5432 },
          allowList: {
            ...validAllowList,
            allowLocalSocket: false, // default in safe remote staging
          },
        },
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("Connected server address is NULL (local socket/pipe)");
      expect(executedQueries.length).toBe(1);
    });

    it("proceeds to planMigrations only when target allow-list validation passes", async () => {
      const { mockSql, executedQueries } = createMockSql([validIdentityRow]);

      const result = await executeMigrations(mockSql, {
        dryRun: true,
        skipDirectoryAudit: true,
        targetConfig: {
          resolvedTarget: { host: "db.zafbemoqtnhtbccubfgu.supabase.co", port: 5432 },
          allowList: validAllowList,
        },
      });

      expect(result.success).toBe(true);
      expect(result.plan.classification).toBe("S1_CLEAN");

      // Verify that after allow-list passed, secondary inspection queries (identity, history check, public tables) ran
      expect(executedQueries.length).toBeGreaterThan(1);
      expect(executedQueries.some((q) => q.includes("cadelyt_meta"))).toBe(true);
      expect(executedQueries.some((q) => q.includes("pg_tables"))).toBe(true);
    });
  });
});
