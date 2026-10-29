import { describe, expect, it } from "vitest";
import {
  MIGRATION_MANIFEST,
  auditMigrationsDirectory,
  computeNormalizedSha256,
  normalizeMigrationContent,
} from "./migration-manifest";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";

describe("migration-manifest", () => {
  it("normalizes CRLF to LF consistently", () => {
    const crlf = "CREATE TABLE test (\r\n  id int\r\n);\r\n";
    const lf = "CREATE TABLE test (\n  id int\n);\n";
    expect(normalizeMigrationContent(crlf)).toBe(lf);
    expect(computeNormalizedSha256(crlf)).toBe(computeNormalizedSha256(lf));
  });

  it("contains exactly 13 ordered migrations 0000 through 0012", () => {
    expect(MIGRATION_MANIFEST).toHaveLength(13);
    for (let i = 0; i <= 12; i++) {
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
    expect(audit.auditedEntries).toHaveLength(13);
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
