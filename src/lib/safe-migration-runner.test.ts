import { describe, expect, it } from "vitest";
import {
  planMigrations,
  executeMigrations,
  inspectDatabaseIdentity,
  validateTargetAllowList,
  validatePreConnectionTarget,
  validateBackupAttestation,
  verifyPostMigrationSchema,
  MIGRATION_HISTORY_TABLE_DDL,
  EXPECTED_PRODUCTION_PROJECT_REF,
  EXPECTED_PUBLIC_TABLES,
  EXPECTED_RLS_POLICIES,
  EXPECTED_TRIGGERS,
  EXPECTED_SECURITY_FUNCTIONS,
  EXPECTED_INDEX_NAMES,
  EXPECTED_INDEX_DEFINITIONS,
  type TargetDatabaseIdentity,
  type TargetAllowListConfig,
  type BackupAttestation,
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

  it("manifest exports migrations through 0022", () => {
    expect(MIGRATION_MANIFEST.length).toBe(23);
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
      expect(res.reason).toContain(
        "Target host (other-staging.example.com:5432) is not permitted by allow-list",
      );
    });

    it("rejects unapproved port on allowed host", () => {
      const res = validateTargetAllowList(
        validStagingIdentity,
        { host: "db.zafbemoqtnhtbccubfgu.supabase.co", port: 6543 }, // e.g. transaction pooler port when only 5432 is allowed
        validStagingConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain(
        "Target host (db.zafbemoqtnhtbccubfgu.supabase.co:6543) is not permitted by allow-list",
      );
    });

    it("rejects unauthorized database name", () => {
      const wrongDbIdentity = { ...validStagingIdentity, databaseName: "production_db" };
      const res = validateTargetAllowList(
        wrongDbIdentity,
        { host: "db.zafbemoqtnhtbccubfgu.supabase.co", port: 5432 },
        validStagingConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain(
        "Target database (production_db) is not permitted by allow-list",
      );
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
      expect(res.reason).toContain(
        "Target database server IP (198.51.100.99) does not match allowed server IPs allow-list",
      );
    });
  });

  describe("validatePreConnectionTarget local pure unit checks", () => {
    const validStagingConfig: TargetAllowListConfig = {
      environment: "staging",
      allowedHosts: [
        "aws-0-ap-southeast-1.pooler.supabase.com:5432",
        "aws-0-ap-southeast-1.pooler.supabase.com",
        "db.zafbemoqtnhtbccubfgu.supabase.co:5432",
      ],
      allowedDatabases: ["postgres"],
      allowedUsers: ["postgres"],
    };

    const validProdConfig: TargetAllowListConfig = {
      environment: "production",
      projectRef: EXPECTED_PRODUCTION_PROJECT_REF,
      allowedHosts: ["db.jlocpfuhffavjrnqirnb.supabase.co:5432"],
      allowedDatabases: ["postgres"],
      allowedUsers: ["postgres"],
      prohibitedHosts: ["aws-0-ap-southeast-1.pooler.supabase.com"],
    };

    it("accepts valid staging session pooler target locally", () => {
      const res = validatePreConnectionTarget(
        {
          host: "aws-0-ap-southeast-1.pooler.supabase.com",
          port: 5432,
          database: "postgres",
          user: "postgres.zafbemoqtnhtbccubfgu",
        },
        validStagingConfig,
      );
      expect(res.valid).toBe(true);
    });

    it("rejects unauthorized staging host before connection", () => {
      const res = validatePreConnectionTarget(
        {
          host: "malicious-host.com",
          port: 5432,
          database: "postgres",
          user: "postgres",
        },
        validStagingConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain("is not permitted by allow-list");
    });

    it("rejects unauthorized port before connection", () => {
      const res = validatePreConnectionTarget(
        {
          host: "aws-0-ap-southeast-1.pooler.supabase.com",
          port: 6543,
          database: "postgres",
          user: "postgres",
        },
        validStagingConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain("is not permitted by allow-list");
    });

    it("rejects unauthorized database name before connection", () => {
      const res = validatePreConnectionTarget(
        {
          host: "aws-0-ap-southeast-1.pooler.supabase.com",
          port: 5432,
          database: "wrong_db",
          user: "postgres",
        },
        validStagingConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain("Target database (wrong_db) is not permitted by allow-list");
    });

    it("rejects unauthorized user before connection", () => {
      const res = validatePreConnectionTarget(
        {
          host: "aws-0-ap-southeast-1.pooler.supabase.com",
          port: 5432,
          database: "postgres",
          user: "unauthorized_user",
        },
        validStagingConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain(
        "Connected database role (unauthorized_user) is not permitted by allow-list",
      );
    });

    it("strictly prevents staging mode from targeting production", () => {
      const res = validatePreConnectionTarget(
        {
          host: "db.jlocpfuhffavjrnqirnb.supabase.co",
          port: 5432,
          database: "postgres",
          user: "postgres",
        },
        validStagingConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain("matches prohibited production endpoint");
    });

    it("strictly prevents production mode from targeting staging or pooler", () => {
      const res = validatePreConnectionTarget(
        {
          host: "aws-0-ap-southeast-1.pooler.supabase.com",
          port: 5432,
          database: "postgres",
          user: "postgres",
        },
        validProdConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain("does not contain the expected Production project reference");
    });

    it("enforces production direct port 5432 and rejects transaction pooler port 6543 locally", () => {
      const res = validatePreConnectionTarget(
        {
          host: "db.jlocpfuhffavjrnqirnb.supabase.co",
          port: 6543,
          database: "postgres",
          user: "postgres",
        },
        validProdConfig,
      );
      expect(res.valid).toBe(false);
      expect(res.reason).toContain("Port 6543 (transaction pooler) is strictly prohibited");
    });

    it("passes valid direct production target locally", () => {
      const res = validatePreConnectionTarget(
        {
          host: "db.jlocpfuhffavjrnqirnb.supabase.co",
          port: 5432,
          database: "postgres",
          user: "postgres",
        },
        validProdConfig,
      );
      expect(res.valid).toBe(true);
    });

    it("fails closed when allow-list configuration is missing or empty", () => {
      const resEmpty = validatePreConnectionTarget(
        {
          host: "db.zafbemoqtnhtbccubfgu.supabase.co",
          port: 5432,
          database: "postgres",
          user: "postgres",
        },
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

  describe("Production Profile & Safety Architecture Tests", () => {
    const validProdIdentity: TargetDatabaseIdentity = {
      databaseName: "postgres",
      currentUser: "postgres",
      serverAddr: "203.0.113.10",
      serverVersion: "PostgreSQL 15.6 on aarch64",
      hasAuthSchema: true,
      hasAuthUid: true,
      hasMigrationHistoryTable: false,
    };

    const validProdConfig: TargetAllowListConfig = {
      environment: "production",
      projectRef: EXPECTED_PRODUCTION_PROJECT_REF,
      allowedHosts: [
        `db.${EXPECTED_PRODUCTION_PROJECT_REF}.supabase.co:5432`,
        `db.${EXPECTED_PRODUCTION_PROJECT_REF}.supabase.co`,
      ],
      allowedDatabases: ["postgres"],
      allowedUsers: ["postgres"],
    };

    const validBackupAttestation: BackupAttestation = {
      projectRef: EXPECTED_PRODUCTION_PROJECT_REF,
      backupType: "PITR",
      recoveryWindowOrSnapshotTime: "2026-11-01T10:00:00Z",
      operatorIdentity: "infra-operator-alice",
      changeTicket: "CADELYT-PROD-MIGRATE-001",
      attestedAt: Date.now() - 5 * 60 * 1000, // 5 minutes ago
    };

    describe("Production validateTargetAllowList", () => {
      it("approves direct port 5432 with valid production projectRef and allowed host", () => {
        const res = validateTargetAllowList(
          validProdIdentity,
          { host: `db.${EXPECTED_PRODUCTION_PROJECT_REF}.supabase.co`, port: 5432 },
          validProdConfig,
        );
        expect(res.valid).toBe(true);
      });

      it("strictly refuses transaction pooler port 6543 in production mode", () => {
        const poolerConfig: TargetAllowListConfig = {
          ...validProdConfig,
          allowedHosts: [
            ...validProdConfig.allowedHosts!,
            `db.${EXPECTED_PRODUCTION_PROJECT_REF}.supabase.co:6543`,
          ],
        };
        const res = validateTargetAllowList(
          validProdIdentity,
          { host: `db.${EXPECTED_PRODUCTION_PROJECT_REF}.supabase.co`, port: 6543 },
          poolerConfig,
        );
        expect(res.valid).toBe(false);
        expect(res.reason).toContain("transaction pooler) is strictly prohibited");
      });

      it("fails closed when projectRef is missing or mismatched in production mode", () => {
        const wrongRefConfig: TargetAllowListConfig = {
          ...validProdConfig,
          projectRef: "otherprojectref123",
        };
        const res = validateTargetAllowList(
          validProdIdentity,
          { host: `db.${EXPECTED_PRODUCTION_PROJECT_REF}.supabase.co`, port: 5432 },
          wrongRefConfig,
        );
        expect(res.valid).toBe(false);
        expect(res.reason).toContain(
          "Production profile requires projectRef 'jlocpfuhffavjrnqirnb'",
        );
      });

      it("fails closed when host does not contain production project reference", () => {
        const spoofedHostConfig: TargetAllowListConfig = {
          ...validProdConfig,
          allowedHosts: ["db.spoofed-prod.supabase.co:5432"],
        };
        const res = validateTargetAllowList(
          validProdIdentity,
          { host: "db.spoofed-prod.supabase.co", port: 5432 },
          spoofedHostConfig,
        );
        expect(res.valid).toBe(false);
        expect(res.reason).toContain("does not contain the expected Production project reference");
      });

      it("refuses staging host in production mode", () => {
        const stagingInProdConfig: TargetAllowListConfig = {
          ...validProdConfig,
          allowedHosts: ["db.zafbemoqtnhtbccubfgu.supabase.co:5432"],
        };
        const res = validateTargetAllowList(
          validProdIdentity,
          { host: "db.zafbemoqtnhtbccubfgu.supabase.co", port: 5432 },
          stagingInProdConfig,
        );
        expect(res.valid).toBe(false);
        expect(res.reason).toContain("does not contain the expected Production project reference");
      });

      it("fails closed when production allow-list is empty", () => {
        const res = validateTargetAllowList(
          validProdIdentity,
          { host: `db.${EXPECTED_PRODUCTION_PROJECT_REF}.supabase.co`, port: 5432 },
          { environment: "production", projectRef: EXPECTED_PRODUCTION_PROJECT_REF },
        );
        expect(res.valid).toBe(false);
        expect(res.reason).toContain(
          "Production target allow-list configuration is incomplete or missing",
        );
      });
    });

    describe("validateBackupAttestation", () => {
      it("passes valid fresh PITR attestation", () => {
        const res = validateBackupAttestation(validBackupAttestation);
        expect(res.valid).toBe(true);
      });

      describe("LOGICAL backup attestation hardening", () => {
        const now = Date.now();
        const validLogicalAttestation: BackupAttestation = {
          projectRef: EXPECTED_PRODUCTION_PROJECT_REF,
          backupType: "LOGICAL",
          recoveryWindowOrSnapshotTime: new Date(now - 30 * 60 * 1000).toISOString(), // 30m ago
          operatorIdentity: "infra-operator-alice",
          changeTicket: "CADELYT-LAUNCH-001",
          attestedAt: now - 5 * 60 * 1000, // 5m ago
          backupStatus: "COMPLETED",
          evidenceSource: "LOCAL_PG_DUMP",
          artifactSha256: "da379ffac7f706543d2c663d2290374c29888d55c4bafd82d0d85b4d7a28f08d",
          artifactSizeBytes: 40960,
          dumpVersion: "17.11",
          restoreTestStatus: "PASSED",
          restoreTestTimestamp: new Date(now - 15 * 60 * 1000).toISOString(), // 15m ago
        };

        it("passes valid complete LOGICAL backup attestation", () => {
          const res = validateBackupAttestation(validLogicalAttestation, now);
          expect(res.valid).toBe(true);
        });

        it("passes with alternate permitted sources (SUPABASE_CLI_EXPORT, ENCRYPTED_LOGICAL_ARCHIVE)", () => {
          const res1 = validateBackupAttestation(
            { ...validLogicalAttestation, evidenceSource: "SUPABASE_CLI_EXPORT" },
            now,
          );
          expect(res1.valid).toBe(true);

          const res2 = validateBackupAttestation(
            { ...validLogicalAttestation, evidenceSource: "ENCRYPTED_LOGICAL_ARCHIVE" },
            now,
          );
          expect(res2.valid).toBe(true);
        });

        it("fails closed when LOGICAL backupStatus is missing or invalid", () => {
          const missingRes = validateBackupAttestation(
            { ...validLogicalAttestation, backupStatus: undefined },
            now,
          );
          expect(missingRes.valid).toBe(false);
          expect(missingRes.reason).toContain("requires backupStatus to be explicitly provided");

          const failedRes = validateBackupAttestation(
            { ...validLogicalAttestation, backupStatus: "FAILED" },
            now,
          );
          expect(failedRes.valid).toBe(false);
          expect(failedRes.reason).toContain("requires backupStatus to be 'COMPLETED'");
        });

        it("fails closed when LOGICAL evidenceSource is missing or unpermitted", () => {
          const missingRes = validateBackupAttestation(
            { ...validLogicalAttestation, evidenceSource: undefined },
            now,
          );
          expect(missingRes.valid).toBe(false);
          expect(missingRes.reason).toContain("requires evidenceSource to be explicitly provided");

          const unpermittedRes = validateBackupAttestation(
            { ...validLogicalAttestation, evidenceSource: "UNVERIFIED_S3_BUCKET" },
            now,
          );
          expect(unpermittedRes.valid).toBe(false);
          expect(unpermittedRes.reason).toContain(
            "evidenceSource 'UNVERIFIED_S3_BUCKET' is not permitted",
          );
        });

        it("fails closed when LOGICAL timestamp is invalid or PREFLIGHT-CHECK", () => {
          const preflightRes = validateBackupAttestation(
            { ...validLogicalAttestation, recoveryWindowOrSnapshotTime: "PREFLIGHT-CHECK" },
            now,
          );
          expect(preflightRes.valid).toBe(false);
          expect(preflightRes.reason).toContain("must be a valid ISO-8601 timestamp");
        });

        it("fails closed when LOGICAL timestamp is in the future", () => {
          const futureRes = validateBackupAttestation(
            {
              ...validLogicalAttestation,
              recoveryWindowOrSnapshotTime: new Date(now + 2 * 60 * 60 * 1000).toISOString(),
              attestedAt: now + 3 * 60 * 60 * 1000,
            },
            now,
          );
          expect(futureRes.valid).toBe(false);
          expect(futureRes.reason).toContain("completion timestamp cannot be in the future");
        });

        it("fails closed when LOGICAL backup is stale (> 6 hours old)", () => {
          const staleRes = validateBackupAttestation(
            {
              ...validLogicalAttestation,
              recoveryWindowOrSnapshotTime: new Date(now - 7 * 60 * 60 * 1000).toISOString(), // 7h ago
            },
            now,
          );
          expect(staleRes.valid).toBe(false);
          expect(staleRes.reason).toContain("LOGICAL backup is stale");
        });

        it("fails closed when LOGICAL backup timestamp is after attestation timestamp", () => {
          const sequenceRes = validateBackupAttestation(
            {
              ...validLogicalAttestation,
              recoveryWindowOrSnapshotTime: new Date(now - 5 * 60 * 1000).toISOString(), // 5m ago
              attestedAt: now - 10 * 60 * 1000, // 10m ago
            },
            now,
          );
          expect(sequenceRes.valid).toBe(false);
          expect(sequenceRes.reason).toContain("must precede the attestation timestamp");
        });

        it("fails closed when LOGICAL artifactSha256 is missing or not 64-hex", () => {
          const missingShaRes = validateBackupAttestation(
            { ...validLogicalAttestation, artifactSha256: undefined },
            now,
          );
          expect(missingShaRes.valid).toBe(false);
          expect(missingShaRes.reason).toContain(
            "requires artifactSha256 to be explicitly provided",
          );

          const invalidShaRes = validateBackupAttestation(
            { ...validLogicalAttestation, artifactSha256: "not-a-valid-sha256-hash" },
            now,
          );
          expect(invalidShaRes.valid).toBe(false);
          expect(invalidShaRes.reason).toContain(
            "must be a valid 64-character hexadecimal SHA-256 digest",
          );
        });

        it("fails closed when LOGICAL artifactSizeBytes is missing, zero, or negative", () => {
          const missingSizeRes = validateBackupAttestation(
            { ...validLogicalAttestation, artifactSizeBytes: undefined },
            now,
          );
          expect(missingSizeRes.valid).toBe(false);
          expect(missingSizeRes.reason).toContain("requires a positive non-zero artifactSizeBytes");

          const zeroSizeRes = validateBackupAttestation(
            { ...validLogicalAttestation, artifactSizeBytes: 0 },
            now,
          );
          expect(zeroSizeRes.valid).toBe(false);
          expect(zeroSizeRes.reason).toContain("requires a positive non-zero artifactSizeBytes");
        });

        it("fails closed when LOGICAL dumpVersion is missing or not PG 17", () => {
          const missingVerRes = validateBackupAttestation(
            { ...validLogicalAttestation, dumpVersion: undefined },
            now,
          );
          expect(missingVerRes.valid).toBe(false);
          expect(missingVerRes.reason).toContain("requires dumpVersion to be explicitly provided");

          const wrongVerRes = validateBackupAttestation(
            { ...validLogicalAttestation, dumpVersion: "15.4" },
            now,
          );
          expect(wrongVerRes.valid).toBe(false);
          expect(wrongVerRes.reason).toContain("must match PostgreSQL 17 engine version");
        });

        it("fails closed when LOGICAL restoreTestStatus is missing or not PASSED", () => {
          const missingStatusRes = validateBackupAttestation(
            { ...validLogicalAttestation, restoreTestStatus: undefined },
            now,
          );
          expect(missingStatusRes.valid).toBe(false);
          expect(missingStatusRes.reason).toContain(
            "requires restoreTestStatus to be explicitly provided",
          );

          const failedStatusRes = validateBackupAttestation(
            { ...validLogicalAttestation, restoreTestStatus: "FAILED" },
            now,
          );
          expect(failedStatusRes.valid).toBe(false);
          expect(failedStatusRes.reason).toContain("requires restoreTestStatus to be 'PASSED'");
        });

        it("fails closed when LOGICAL restoreTestTimestamp is invalid, future, or out of sequence", () => {
          const missingTimeRes = validateBackupAttestation(
            { ...validLogicalAttestation, restoreTestTimestamp: undefined },
            now,
          );
          expect(missingTimeRes.valid).toBe(false);
          expect(missingTimeRes.reason).toContain(
            "requires restoreTestTimestamp to be explicitly provided",
          );

          const futureRestoreRes = validateBackupAttestation(
            {
              ...validLogicalAttestation,
              restoreTestTimestamp: new Date(now + 2 * 60 * 60 * 1000).toISOString(),
              attestedAt: now + 3 * 60 * 60 * 1000,
            },
            now,
          );
          expect(futureRestoreRes.valid).toBe(false);
          expect(futureRestoreRes.reason).toContain("cannot be in the future");

          const restoreBeforeBackupRes = validateBackupAttestation(
            {
              ...validLogicalAttestation,
              recoveryWindowOrSnapshotTime: new Date(now - 20 * 60 * 1000).toISOString(), // 20m ago
              restoreTestTimestamp: new Date(now - 30 * 60 * 1000).toISOString(), // 30m ago (before backup was created)
            },
            now,
          );
          expect(restoreBeforeBackupRes.valid).toBe(false);
          expect(restoreBeforeBackupRes.reason).toContain(
            "cannot precede the backup completion timestamp",
          );
        });

        it("fails closed when LOGICAL projectRef does not match production", () => {
          const wrongProjRes = validateBackupAttestation(
            { ...validLogicalAttestation, projectRef: "staging-project" },
            now,
          );
          expect(wrongProjRes.valid).toBe(false);
          expect(wrongProjRes.reason).toContain("projectRef mismatch");
        });
      });

      describe("DAILY backup attestation hardening", () => {
        const now = Date.now();
        const validDailyAttestation: BackupAttestation = {
          projectRef: EXPECTED_PRODUCTION_PROJECT_REF,
          backupType: "DAILY",
          recoveryWindowOrSnapshotTime: new Date(now - 2 * 60 * 60 * 1000).toISOString(), // 2h ago
          operatorIdentity: "infra-operator-alice",
          changeTicket: "CADELYT-PROD-MIGRATE-001",
          attestedAt: now - 5 * 60 * 1000, // 5m ago
          backupStatus: "COMPLETED",
          evidenceSource: "SUPABASE_DASHBOARD",
        };

        it("passes valid completed DAILY backup", () => {
          const res = validateBackupAttestation(validDailyAttestation, now);
          expect(res.valid).toBe(true);
        });

        it("passes valid completed DAILY backup with lowercase completed and SUPABASE_MANAGEMENT_API source", () => {
          const res = validateBackupAttestation(
            {
              ...validDailyAttestation,
              backupStatus: "completed",
              evidenceSource: "supabase_management_api",
            },
            now,
          );
          expect(res.valid).toBe(true);
        });

        it("fails closed when DAILY backupStatus is missing", () => {
          const res = validateBackupAttestation(
            {
              ...validDailyAttestation,
              backupStatus: undefined,
            },
            now,
          );
          expect(res.valid).toBe(false);
          expect(res.reason).toContain("requires backupStatus to be explicitly provided");

          const emptyRes = validateBackupAttestation(
            {
              ...validDailyAttestation,
              backupStatus: "   ",
            },
            now,
          );
          expect(emptyRes.valid).toBe(false);
          expect(emptyRes.reason).toContain("requires backupStatus to be explicitly provided");
        });

        it("fails closed when DAILY backupStatus is FAILED", () => {
          const res = validateBackupAttestation(
            {
              ...validDailyAttestation,
              backupStatus: "FAILED",
            },
            now,
          );
          expect(res.valid).toBe(false);
          expect(res.reason).toContain("requires backupStatus to be 'COMPLETED'");
        });

        it("fails closed when DAILY backupStatus is IN_PROGRESS", () => {
          const res = validateBackupAttestation(
            {
              ...validDailyAttestation,
              backupStatus: "IN_PROGRESS",
            },
            now,
          );
          expect(res.valid).toBe(false);
          expect(res.reason).toContain("requires backupStatus to be 'COMPLETED'");
        });

        it("fails closed when DAILY evidenceSource is missing", () => {
          const res = validateBackupAttestation(
            {
              ...validDailyAttestation,
              evidenceSource: undefined,
            },
            now,
          );
          expect(res.valid).toBe(false);
          expect(res.reason).toContain("requires evidenceSource to be explicitly provided");

          const emptyRes = validateBackupAttestation(
            {
              ...validDailyAttestation,
              evidenceSource: "  ",
            },
            now,
          );
          expect(emptyRes.valid).toBe(false);
          expect(emptyRes.reason).toContain("requires evidenceSource to be explicitly provided");
        });

        it("fails closed when DAILY evidenceSource is unsupported", () => {
          const res = validateBackupAttestation(
            {
              ...validDailyAttestation,
              evidenceSource: "EXTERNAL_BLOG_POST",
            },
            now,
          );
          expect(res.valid).toBe(false);
          expect(res.reason).toContain("evidenceSource 'EXTERNAL_BLOG_POST' is not permitted");
        });

        it("fails closed when DAILY timestamp is invalid or PREFLIGHT-CHECK", () => {
          const preflightRes = validateBackupAttestation(
            {
              ...validDailyAttestation,
              recoveryWindowOrSnapshotTime: "PREFLIGHT-CHECK",
            },
            now,
          );
          expect(preflightRes.valid).toBe(false);
          expect(preflightRes.reason).toContain("must be a valid ISO-8601 timestamp");

          const arbitraryRes = validateBackupAttestation(
            {
              ...validDailyAttestation,
              recoveryWindowOrSnapshotTime: "yesterday-morning",
            },
            now,
          );
          expect(arbitraryRes.valid).toBe(false);
          expect(arbitraryRes.reason).toContain("must be a valid ISO-8601 timestamp");
        });

        it("fails closed when DAILY timestamp is in the future", () => {
          const futureRes = validateBackupAttestation(
            {
              ...validDailyAttestation,
              recoveryWindowOrSnapshotTime: new Date(now + 2 * 60 * 60 * 1000).toISOString(),
              attestedAt: now + 3 * 60 * 60 * 1000,
            },
            now,
          );
          expect(futureRes.valid).toBe(false);
          expect(futureRes.reason).toContain("completion timestamp cannot be in the future");
        });

        it("fails closed when DAILY backup is stale (> 36 hours old)", () => {
          const staleBackupTime = new Date(now - 40 * 60 * 60 * 1000).toISOString(); // 40h ago
          const staleRes = validateBackupAttestation(
            {
              ...validDailyAttestation,
              recoveryWindowOrSnapshotTime: staleBackupTime,
              attestedAt: now - 10 * 60 * 1000,
            },
            now,
          );
          expect(staleRes.valid).toBe(false);
          expect(staleRes.reason).toContain("DAILY backup is stale");
        });

        it("fails closed when DAILY backup timestamp is after attestation timestamp", () => {
          const invalidSequenceRes = validateBackupAttestation(
            {
              ...validDailyAttestation,
              recoveryWindowOrSnapshotTime: new Date(now - 5 * 60 * 1000).toISOString(), // 5m ago
              attestedAt: now - 10 * 60 * 1000, // 10m ago (before backup was supposedly taken)
            },
            now,
          );
          expect(invalidSequenceRes.valid).toBe(false);
          expect(invalidSequenceRes.reason).toContain("must precede the attestation timestamp");
        });

        it("fails closed when DAILY projectRef does not match production", () => {
          const wrongProjectRes = validateBackupAttestation(
            {
              ...validDailyAttestation,
              projectRef: "staging-project-ref",
            },
            now,
          );
          expect(wrongProjectRes.valid).toBe(false);
          expect(wrongProjectRes.reason).toContain("projectRef mismatch");
        });
      });

      it("fails closed when attestation is omitted", () => {
        const res = validateBackupAttestation(undefined);
        expect(res.valid).toBe(false);
        expect(res.reason).toContain("Missing backup attestation");
      });

      it("fails closed when projectRef does not match production", () => {
        const res = validateBackupAttestation({
          ...validBackupAttestation,
          projectRef: "staging-project-ref",
        });
        expect(res.valid).toBe(false);
        expect(res.reason).toContain("Backup attestation projectRef mismatch");
      });

      it("fails closed when attestation is older than 60 minutes", () => {
        const staleAttestation: BackupAttestation = {
          ...validBackupAttestation,
          attestedAt: Date.now() - 65 * 60 * 1000, // 65 minutes ago
        };
        const res = validateBackupAttestation(staleAttestation);
        expect(res.valid).toBe(false);
        expect(res.reason).toContain("Backup attestation is stale");
      });

      it("fails closed when ticket or operator is missing", () => {
        const noTicketRes = validateBackupAttestation({
          ...validBackupAttestation,
          changeTicket: "   ",
        });
        expect(noTicketRes.valid).toBe(false);
        expect(noTicketRes.reason).toContain("requires a change ticket reference");

        const noOpRes = validateBackupAttestation({
          ...validBackupAttestation,
          operatorIdentity: "",
        });
        expect(noOpRes.valid).toBe(false);
        expect(noOpRes.reason).toContain("requires an identifiable operator identity");
      });
    });

    describe("verifyPostMigrationSchema exact catalog verification", () => {
      const mockValidPolicies = EXPECTED_RLS_POLICIES.map((p) => ({
        tablename: p.tablename,
        policyname: p.policyname,
        cmd: p.cmd,
        roles: [...p.roles],
        qual: p.usingQual ?? null,
        with_check: p.withCheckQual ?? null,
      }));

      const mockValidTriggers = EXPECTED_TRIGGERS.map((t) => ({
        trigger_name: t.triggerName,
        event_object_table: t.tableName,
        action_statement: `EXECUTE FUNCTION public.${t.functionName}()`,
      }));

      const mockValidFunctions = EXPECTED_SECURITY_FUNCTIONS.map((f) => ({
        proname: f.name,
        prosecdef: f.isSecurityDefiner,
        proconfig: [`search_path=${f.expectedSearchPath}`],
        proacl: f.allowedExecuteRoles.map((r) => `${r}=X/postgres`),
      }));

      const mockValidIndexes = [
        {
          indexname: "wallet_activity_wallet_time_idx",
          tablename: "wallet_activity",
          indexdef:
            "CREATE INDEX wallet_activity_wallet_time_idx ON public.wallet_activity USING btree (wallet_id, block_time DESC NULLS LAST)",
        },
        {
          indexname: "wallet_activity_user_time_idx",
          tablename: "wallet_activity",
          indexdef:
            "CREATE INDEX wallet_activity_user_time_idx ON public.wallet_activity USING btree (user_id, block_time DESC NULLS LAST)",
        },
        {
          indexname: "wallet_activity_signature_idx",
          tablename: "wallet_activity",
          indexdef:
            "CREATE INDEX wallet_activity_signature_idx ON public.wallet_activity USING btree (signature)",
        },
        {
          indexname: "wallet_activity_repair_candidates_idx",
          tablename: "wallet_activity",
          indexdef:
            "CREATE INDEX wallet_activity_repair_candidates_idx ON public.wallet_activity USING btree (wallet_id, block_time DESC NULLS LAST) WHERE ((status = 'unknown'::text) AND (fee_lamports IS NULL) AND (attempts < 3))",
        },
        {
          indexname: "invoices_user_id_idx",
          tablename: "invoices",
          indexdef: "CREATE INDEX invoices_user_id_idx ON public.invoices USING btree (user_id)",
        },
        {
          indexname: "invoices_status_idx",
          tablename: "invoices",
          indexdef: "CREATE INDEX invoices_status_idx ON public.invoices USING btree (status)",
        },
        {
          indexname: "invoices_signature_idx",
          tablename: "invoices",
          indexdef:
            "CREATE INDEX invoices_signature_idx ON public.invoices USING btree (payment_signature)",
        },
        {
          indexname: "billing_payment_signatures_user_idx",
          tablename: "billing_payment_signatures",
          indexdef:
            "CREATE INDEX billing_payment_signatures_user_idx ON public.billing_payment_signatures USING btree (user_id)",
        },
        {
          indexname: "telegram_link_tokens_user_idx",
          tablename: "telegram_link_tokens",
          indexdef:
            "CREATE INDEX telegram_link_tokens_user_idx ON public.telegram_link_tokens USING btree (user_id)",
        },
        {
          indexname: "telegram_alert_deliveries_claim_idx",
          tablename: "telegram_alert_deliveries",
          indexdef:
            "CREATE INDEX telegram_alert_deliveries_claim_idx ON public.telegram_alert_deliveries USING btree (user_id, wallet_id, status, attempts)",
        },
        // Migration 0013
        {
          indexname: "tracked_wallets_cron_fairness_idx",
          tablename: "tracked_wallets",
          indexdef:
            "CREATE INDEX tracked_wallets_cron_fairness_idx ON public.tracked_wallets USING btree (last_synced_at ASC NULLS FIRST) WHERE (is_paused = false)",
        },
        // Migration 0018
        {
          indexname: "wallet_activity_address_time_idx",
          tablename: "wallet_activity",
          indexdef:
            "CREATE INDEX wallet_activity_address_time_idx ON public.wallet_activity USING btree (address, block_time DESC NULLS LAST)",
        },
        // Migration 0019
        {
          indexname: "curated_wallets_display_rank_idx",
          tablename: "curated_wallets",
          indexdef:
            "CREATE INDEX curated_wallets_display_rank_idx ON public.curated_wallets USING btree (display_rank, address) WHERE is_active",
        },
      ];

      function createExactMockSql(customizations?: {
        publicTables?: string[];
        historyCount?: number;
        rlsAllEnabled?: boolean;
        policies?: any[];
        triggers?: any[];
        functions?: any[];
        indexes?: any[];
        auditWritePrivileges?: any[];
      }) {
        const publicTables = customizations?.publicTables ?? [...EXPECTED_PUBLIC_TABLES];
        const historyCount = customizations?.historyCount ?? MIGRATION_MANIFEST.length;
        const rlsAllEnabled = customizations?.rlsAllEnabled ?? true;
        const policies = customizations?.policies ?? mockValidPolicies;
        const triggers = customizations?.triggers ?? mockValidTriggers;
        const functions = customizations?.functions ?? mockValidFunctions;
        const indexes = customizations?.indexes ?? mockValidIndexes;
        const auditWritePrivileges = customizations?.auditWritePrivileges ?? [];

        return ((strings: TemplateStringsArray, ...values: any[]) => {
          const q = strings.join(" ").replace(/\s+/g, " ");

          if (q.includes("tablename, rowsecurity")) {
            return Promise.resolve(
              publicTables.map((t) => ({
                tablename: t,
                rowsecurity: rlsAllEnabled,
              })),
            );
          }

          if (q.includes("SELECT tablename FROM pg_tables")) {
            return Promise.resolve(publicTables.map((t) => ({ tablename: t })));
          }

          if (q.includes("cadelyt_meta.migration_history")) {
            return Promise.resolve([{ count: historyCount.toString() }]);
          }

          if (q.includes("FROM pg_policies")) {
            return Promise.resolve(policies);
          }

          if (q.includes("information_schema.triggers")) {
            return Promise.resolve(triggers);
          }

          if (q.includes("information_schema.table_privileges")) {
            return Promise.resolve(auditWritePrivileges);
          }

          if (q.includes("FROM pg_proc")) {
            return Promise.resolve(functions);
          }

          if (q.includes("FROM pg_indexes")) {
            return Promise.resolve(indexes);
          }

          return Promise.resolve([]);
        }) as any;
      }

      it("passes verification when all exact catalog objects match definitions", async () => {
        const mockSql = createExactMockSql();
        const res = await verifyPostMigrationSchema(mockSql, MIGRATION_MANIFEST);
        expect(res.valid).toBe(true);
        expect(res.errors).toEqual([]);
        expect(res.tablesVerified.length).toBe(EXPECTED_PUBLIC_TABLES.length);
        expect(res.rlsAllEnabled).toBe(true);
      });

      it("detects missing expected RLS policy", async () => {
        const missingPolicy = mockValidPolicies.filter(
          (p) => p.policyname !== "own wallets delete",
        );
        const mockSql = createExactMockSql({ policies: missingPolicy });
        const res = await verifyPostMigrationSchema(mockSql, MIGRATION_MANIFEST);
        expect(res.valid).toBe(false);
        expect(
          res.errors.some((e) => e.includes("Missing expected RLS policy: 'own wallets delete'")),
        ).toBe(true);
      });

      it("detects altered RLS policy command, roles, or predicates", async () => {
        const alteredPolicies = mockValidPolicies.map((p) => {
          if (p.policyname === "plans readable") {
            return { ...p, cmd: "ALL", roles: ["anon"] };
          }
          return p;
        });
        const mockSql = createExactMockSql({ policies: alteredPolicies });
        const res = await verifyPostMigrationSchema(mockSql, MIGRATION_MANIFEST);
        expect(res.valid).toBe(false);
        expect(
          res.errors.some((e) => e.includes("command mismatch: expected SELECT, got ALL")),
        ).toBe(true);
        expect(
          res.errors.some((e) =>
            e.includes("roles mismatch: expected [anon, authenticated], got [anon]"),
          ),
        ).toBe(true);
      });

      it("detects duplicate or unexpected RLS policy", async () => {
        const withUnexpected = [
          ...mockValidPolicies,
          {
            tablename: "plans",
            policyname: "rogue_backdoor_policy",
            cmd: "ALL",
            roles: ["public"],
            qual: "true",
            with_check: "true",
          },
        ];
        const mockSql = createExactMockSql({ policies: withUnexpected });
        const res = await verifyPostMigrationSchema(mockSql, MIGRATION_MANIFEST);
        expect(res.valid).toBe(false);
        expect(
          res.errors.some((e) =>
            e.includes("Unexpected RLS policy detected in 'public': 'rogue_backdoor_policy'"),
          ),
        ).toBe(true);
      });

      it("detects missing or altered triggers", async () => {
        const badTriggers = mockValidTriggers.filter(
          (t) => t.trigger_name !== "tracked_wallets_limit",
        );
        const mockSql = createExactMockSql({ triggers: badTriggers });
        const res = await verifyPostMigrationSchema(mockSql, MIGRATION_MANIFEST);
        expect(res.valid).toBe(false);
        expect(
          res.errors.some((e) => e.includes("Missing expected trigger: 'tracked_wallets_limit'")),
        ).toBe(true);
      });

      it("detects incorrect SECURITY DEFINER or missing search_path", async () => {
        const badFunctions = mockValidFunctions.map((f) => {
          if (f.proname === "enforce_wallet_limit") {
            return { ...f, prosecdef: false, proconfig: [] };
          }
          return f;
        });
        const mockSql = createExactMockSql({ functions: badFunctions });
        const res = await verifyPostMigrationSchema(mockSql, MIGRATION_MANIFEST);
        expect(res.valid).toBe(false);
        expect(
          res.errors.some((e) => e.includes("enforce_wallet_limit' SECURITY DEFINER mismatch")),
        ).toBe(true);
        expect(res.errors.some((e) => e.includes("has no search_path configuration"))).toBe(true);
      });

      it("detects unauthorized PUBLIC EXECUTE grants on SECURITY DEFINER functions", async () => {
        const badFunctions = mockValidFunctions.map((f) => {
          if (f.proname === "billing_apply_invoice_payment") {
            return { ...f, proacl: ["=X/postgres", "service_role=X/postgres"] };
          }
          return f;
        });
        const mockSql = createExactMockSql({ functions: badFunctions });
        const res = await verifyPostMigrationSchema(mockSql, MIGRATION_MANIFEST);
        expect(res.valid).toBe(false);
        expect(
          res.errors.some((e) => e.includes("grants default EXECUTE privileges to PUBLIC")),
        ).toBe(true);
      });

      it("detects missing expected indexes", async () => {
        const missingIdx = mockValidIndexes.filter(
          (i) => i.indexname !== "wallet_activity_signature_idx",
        );
        const mockSql = createExactMockSql({ indexes: missingIdx });
        const res = await verifyPostMigrationSchema(mockSql, MIGRATION_MANIFEST);
        expect(res.valid).toBe(false);
        expect(
          res.errors.some((e) =>
            e.includes("Missing expected index: 'wallet_activity_signature_idx'"),
          ),
        ).toBe(true);
      });

      it("detects wrong indexed columns, order, or missing partial predicate", async () => {
        const alteredIdx = mockValidIndexes.map((i) => {
          if (i.indexname === "wallet_activity_repair_candidates_idx") {
            // Missing partial predicate WHERE clause
            return {
              ...i,
              indexdef:
                "CREATE INDEX wallet_activity_repair_candidates_idx ON public.wallet_activity USING btree (wallet_id, block_time ASC)",
            };
          }
          return i;
        });
        const mockSql = createExactMockSql({ indexes: alteredIdx });
        const res = await verifyPostMigrationSchema(mockSql, MIGRATION_MANIFEST);
        expect(res.valid).toBe(false);
        expect(
          res.errors.some((e) =>
            e.includes("Index 'wallet_activity_repair_candidates_idx' definition mismatch"),
          ),
        ).toBe(true);
      });

      it("detects incorrect own activity insert policy with check expression", async () => {
        const badPolicy = mockValidPolicies.map((p) => {
          if (p.policyname === "own activity insert") {
            return {
              ...p,
              with_check:
                "((auth.uid() = user_id) AND (public.is_trusted_writer_session() IS TRUE))",
            };
          }
          return p;
        });
        const mockSql = createExactMockSql({ policies: badPolicy });
        const res = await verifyPostMigrationSchema(mockSql, MIGRATION_MANIFEST);
        expect(res.valid).toBe(false);
        expect(
          res.errors.some((e) =>
            e.includes(
              "RLS policy 'own activity insert' on 'public.wallet_activity' WITH CHECK expression mismatch",
            ),
          ),
        ).toBe(true);
      });
    });

    describe("executeMigrations production gate & ambiguous commit reconnect handling", () => {
      it("refuses production execution without valid backup attestation in dryRun and apply modes", async () => {
        const mockSql = ((strings: TemplateStringsArray) => {
          if (strings.join("").includes("current_database() AS db_name")) {
            return Promise.resolve([
              {
                db_name: "postgres",
                curr_user: "postgres",
                srv_addr: "203.0.113.10",
                srv_ver: "PostgreSQL 15.6 on aarch64",
                has_auth: true,
                has_uid: true,
                has_history: false,
              },
            ]);
          }
          return Promise.resolve([]);
        }) as any;

        const result = await executeMigrations(mockSql, {
          dryRun: true,
          skipDirectoryAudit: true,
          targetConfig: {
            environment: "production",
            resolvedTarget: {
              host: `db.${EXPECTED_PRODUCTION_PROJECT_REF}.supabase.co`,
              port: 5432,
            },
            allowList: validProdConfig,
            // backupAttestation is omitted
          },
        });

        expect(result.success).toBe(false);
        expect(result.error).toContain("Production backup attestation refused");
      });

      it("handles ambiguous COMMIT when history record is verified present on reconnect", async () => {
        let commitAttempted = false;

        const reservedSession = ((strings: TemplateStringsArray, ...values: any[]) => {
          const q = strings.join(" ");
          if (q.includes("current_database() AS db_name")) {
            return Promise.resolve([
              {
                db_name: "postgres",
                curr_user: "postgres",
                srv_addr: "203.0.113.10",
                srv_ver: "PostgreSQL 15.6 on aarch64",
                has_auth: true,
                has_uid: true,
                has_history: true,
              },
            ]);
          }
          if (q.includes("pg_try_advisory_lock")) {
            return Promise.resolve([{ acquired: true }]);
          }
          if (q.includes("pg_advisory_unlock")) {
            return Promise.resolve([{ unlocked: true }]);
          }
          if (q.includes("information_schema.tables") && q.includes("migration_history")) {
            return Promise.resolve([{ exists: true }]);
          }
          if (q.includes("FROM cadelyt_meta.migration_history")) {
            return Promise.resolve([]);
          }
          if (q.includes("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")) {
            return Promise.resolve([]);
          }
          return Promise.resolve([]);
        }) as any;

        reservedSession.unsafe = (sqlText: string) => {
          if (sqlText === "COMMIT;") {
            commitAttempted = true;
            throw new Error("Connection dropped during COMMIT");
          }
          return Promise.resolve([]);
        };
        reservedSession.release = () => {};

        // Recovery session mock
        const recoverySession = ((strings: TemplateStringsArray, ...values: any[]) => {
          const q = strings.join(" ");
          if (q.includes("current_database() AS db_name")) {
            return Promise.resolve([
              {
                db_name: "postgres",
                curr_user: "postgres",
                srv_addr: "203.0.113.10",
                srv_ver: "PostgreSQL 15.6 on aarch64",
                has_auth: true,
                has_uid: true,
                has_history: true,
              },
            ]);
          }
          if (q.includes("pg_try_advisory_lock")) {
            return Promise.resolve([{ acquired: true }]);
          }
          if (q.includes("pg_advisory_unlock")) {
            return Promise.resolve([{ unlocked: true }]);
          }
          if (q.includes("cadelyt_meta.migration_history")) {
            return Promise.resolve([
              {
                sequence: 0,
                filename: "0000_migration.sql",
                sha256: MIGRATION_MANIFEST[0]?.sha256,
              },
            ]);
          }
          return Promise.resolve([]);
        }) as any;
        recoverySession.unsafe = () => Promise.resolve([]);
        recoverySession.release = () => {};

        let reserveCalls = 0;
        const mockSql = {
          reserve: () => {
            reserveCalls++;
            return Promise.resolve(reserveCalls === 1 ? reservedSession : recoverySession);
          },
        } as any;

        await expect(
          executeMigrations(mockSql, {
            dryRun: false,
            skipDirectoryAudit: true,
            targetConfig: {
              environment: "staging",
              resolvedTarget: { host: "127.0.0.1", port: 5432 },
              bypassAllowListForTesting: true,
            },
          }),
        ).rejects.toThrow(
          "Ambiguous COMMIT resolved: migration '0000_migration.sql' was successfully committed to database history before disconnect. Execution halted safely without retry.",
        );

        expect(commitAttempted).toBe(true);
      });

      it("handles ambiguous COMMIT when history record is absent on reconnect and refuses retry", async () => {
        const reservedSession = ((strings: TemplateStringsArray) => {
          const q = strings.join(" ");
          if (q.includes("current_database() AS db_name")) {
            return Promise.resolve([
              {
                db_name: "postgres",
                curr_user: "postgres",
                srv_addr: "203.0.113.10",
                srv_ver: "PostgreSQL 15.6 on aarch64",
                has_auth: true,
                has_uid: true,
                has_history: true,
              },
            ]);
          }
          if (q.includes("pg_try_advisory_lock")) return Promise.resolve([{ acquired: true }]);
          if (q.includes("pg_advisory_unlock")) return Promise.resolve([{ unlocked: true }]);
          if (q.includes("information_schema.tables")) return Promise.resolve([{ exists: true }]);
          if (q.includes("FROM cadelyt_meta.migration_history")) return Promise.resolve([]);
          if (q.includes("pg_tables")) return Promise.resolve([]);
          return Promise.resolve([]);
        }) as any;

        reservedSession.unsafe = (sqlText: string) => {
          if (sqlText === "COMMIT;") {
            throw new Error("Connection dropped during COMMIT");
          }
          return Promise.resolve([]);
        };
        reservedSession.release = () => {};

        // Recovery session reports empty history (transaction did NOT commit)
        const recoverySession = ((strings: TemplateStringsArray) => {
          const q = strings.join(" ");
          if (q.includes("current_database() AS db_name")) {
            return Promise.resolve([
              {
                db_name: "postgres",
                curr_user: "postgres",
                srv_addr: "203.0.113.10",
                srv_ver: "PostgreSQL 15.6 on aarch64",
                has_auth: true,
                has_uid: true,
                has_history: true,
              },
            ]);
          }
          if (q.includes("pg_try_advisory_lock")) return Promise.resolve([{ acquired: true }]);
          if (q.includes("pg_advisory_unlock")) return Promise.resolve([{ unlocked: true }]);
          if (q.includes("FROM cadelyt_meta.migration_history WHERE filename =")) {
            return Promise.resolve([]);
          }
          return Promise.resolve([]);
        }) as any;
        recoverySession.unsafe = () => Promise.resolve([]);
        recoverySession.release = () => {};

        let reserveCalls = 0;
        const mockSql = {
          reserve: () => {
            reserveCalls++;
            return Promise.resolve(reserveCalls === 1 ? reservedSession : recoverySession);
          },
        } as any;

        await expect(
          executeMigrations(mockSql, {
            dryRun: false,
            skipDirectoryAudit: true,
            targetConfig: {
              environment: "staging",
              resolvedTarget: { host: "127.0.0.1", port: 5432 },
              bypassAllowListForTesting: true,
            },
          }),
        ).rejects.toThrow(
          "Ambiguous COMMIT outcome: COMMIT failed and migration '0000_migration.sql' is absent from migration_history. OUTCOME_UNKNOWN — no automatic retry permitted.",
        );
      });

      it("handles failure to re-acquire advisory lock during ambiguous COMMIT recovery", async () => {
        const reservedSession = ((strings: TemplateStringsArray) => {
          const q = strings.join(" ");
          if (q.includes("current_database() AS db_name")) {
            return Promise.resolve([
              {
                db_name: "postgres",
                curr_user: "postgres",
                srv_addr: "203.0.113.10",
                srv_ver: "PostgreSQL 15.6 on aarch64",
                has_auth: true,
                has_uid: true,
                has_history: true,
              },
            ]);
          }
          if (q.includes("pg_try_advisory_lock")) return Promise.resolve([{ acquired: true }]);
          if (q.includes("pg_advisory_unlock")) return Promise.resolve([{ unlocked: true }]);
          if (q.includes("information_schema.tables")) return Promise.resolve([{ exists: true }]);
          if (q.includes("FROM cadelyt_meta.migration_history")) return Promise.resolve([]);
          if (q.includes("pg_tables")) return Promise.resolve([]);
          return Promise.resolve([]);
        }) as any;

        reservedSession.unsafe = (sqlText: string) => {
          if (sqlText === "COMMIT;") {
            throw new Error("Connection dropped during COMMIT");
          }
          return Promise.resolve([]);
        };
        reservedSession.release = () => {};

        // Recovery session fails to acquire advisory lock
        const recoverySession = ((strings: TemplateStringsArray) => {
          const q = strings.join(" ");
          if (q.includes("current_database() AS db_name")) {
            return Promise.resolve([
              {
                db_name: "postgres",
                curr_user: "postgres",
                srv_addr: "203.0.113.10",
                srv_ver: "PostgreSQL 15.6 on aarch64",
                has_auth: true,
                has_uid: true,
                has_history: true,
              },
            ]);
          }
          if (q.includes("pg_try_advisory_lock")) {
            return Promise.resolve([{ acquired: false }]); // Contention / lock held by another process
          }
          return Promise.resolve([]);
        }) as any;
        recoverySession.unsafe = () => Promise.resolve([]);
        recoverySession.release = () => {};

        let reserveCalls = 0;
        const mockSql = {
          reserve: () => {
            reserveCalls++;
            return Promise.resolve(reserveCalls === 1 ? reservedSession : recoverySession);
          },
        } as any;

        await expect(
          executeMigrations(mockSql, {
            dryRun: false,
            skipDirectoryAudit: true,
            targetConfig: {
              environment: "staging",
              resolvedTarget: { host: "127.0.0.1", port: 5432 },
              bypassAllowListForTesting: true,
              lockTimeoutMs: 200,
            },
          }),
        ).rejects.toThrow(
          "Ambiguous COMMIT recovery failed to re-acquire PostgreSQL advisory lock",
        );
      });
    });
  });
});
