import { describe, expect, it } from "vitest";
import {
  MIGRATION_MANIFEST,
  auditMigrationsDirectory,
  computeNormalizedSha256,
  normalizeMigrationContent,
} from "./migration-manifest";
import { isAcceptedMigrationHash } from "./safe-migration-runner";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";

describe("migration-manifest", () => {
  it("normalizes CRLF to LF consistently", () => {
    const crlf = "CREATE TABLE test (\r\n  id int\r\n);\r\n";
    const lf = "CREATE TABLE test (\n  id int\n);\n";
    expect(normalizeMigrationContent(crlf)).toBe(lf);
    expect(computeNormalizedSha256(crlf)).toBe(computeNormalizedSha256(lf));
  });

  it("contains ordered migrations 0000 through 0029", () => {
    expect(MIGRATION_MANIFEST).toHaveLength(30);
    for (let i = 0; i <= 29; i++) {
      const entry = MIGRATION_MANIFEST[i];
      expect(entry?.sequence).toBe(i);
      const prefix = i.toString().padStart(4, "0");
      expect(entry?.filename.startsWith(prefix)).toBe(true);
    }
  });

  it("matches real migration files on disk in drizzle/migrations without discrepancies", () => {
    const dir = resolve(process.cwd(), "drizzle/migrations");
    const audit = auditMigrationsDirectory(dir, MIGRATION_MANIFEST);
    expect(audit.valid).toBe(true);
    expect(audit.errors).toEqual([]);
    expect(audit.auditedEntries).toHaveLength(30);
  });

  it("accepts only explicitly documented legacy hashes for applied migrations", () => {
    const billing = MIGRATION_MANIFEST.find(
      (entry) => entry.filename === "0006_billing_invoices_and_payments.sql",
    );
    expect(billing).toBeDefined();
    expect(isAcceptedMigrationHash(billing!, billing!.sha256)).toBe(true);
    expect(
      isAcceptedMigrationHash(
        billing!,
        "31b582ff83eb6f4b49914e17a79552efe362110533d5f1a66b73e07260cd2acc",
      ),
    ).toBe(true);
    expect(isAcceptedMigrationHash(billing!, "0".repeat(64))).toBe(false);
  });

  it("detects missing files when auditing a corrupted list", () => {
    const badManifest = [
      ...MIGRATION_MANIFEST,
      {
        sequence: 13,
        filename: "0013_missing_file.sql",
        sha256: "0000000000000000000000000000000000000000000000000000000000000000",
      },
    ];
    const audit = auditMigrationsDirectory(undefined, badManifest);
    expect(audit.valid).toBe(false);
    expect(audit.errors.some((e) => e.includes("Manifest migration file missing"))).toBe(true);
  });

  it("detects altered migration hashes", () => {
    const badManifest = [
      {
        sequence: 0,
        filename: "0000_migration.sql",
        sha256: "0000000000000000000000000000000000000000000000000000000000000000",
      },
    ];
    const audit = auditMigrationsDirectory(undefined, badManifest);
    expect(audit.valid).toBe(false);
    expect(audit.errors.some((e) => e.includes("Manifest hash mismatch"))).toBe(true);
  });
});
