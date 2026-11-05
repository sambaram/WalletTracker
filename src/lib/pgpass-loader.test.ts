import { describe, expect, it } from "vitest";
import {
  findMatchingPgpassEntry,
  parsePgpassLine,
  PgpassResolutionError,
  resolvePgpassPassword,
} from "./pgpass-loader.js";

describe("pgpass-loader", () => {
  describe("parsePgpassLine", () => {
    it("correctly parses a standard five-field entry", () => {
      const line = "aws-0-ap-southeast-1.pooler.supabase.com:5432:postgres:postgres.zafbemoqtnhtbccubfgu:secretPass123";
      const entry = parsePgpassLine(line, 1);
      expect(entry).toEqual({
        host: "aws-0-ap-southeast-1.pooler.supabase.com",
        port: "5432",
        database: "postgres",
        user: "postgres.zafbemoqtnhtbccubfgu",
        password: "secretPass123",
        lineNumber: 1,
      });
    });

    it("ignores comments and blank lines", () => {
      expect(parsePgpassLine("# this is a comment", 1)).toBeNull();
      expect(parsePgpassLine("   # indented comment", 2)).toBeNull();
      expect(parsePgpassLine("", 3)).toBeNull();
      expect(parsePgpassLine("    ", 4)).toBeNull();
    });

    it("handles passwords containing escaped colons", () => {
      const line = "myhost:5432:mydb:myuser:pass\\:with\\:colons";
      const entry = parsePgpassLine(line, 1);
      expect(entry).not.toBeNull();
      expect(entry?.password).toBe("pass:with:colons");
    });

    it("handles passwords containing escaped backslashes", () => {
      const line = "myhost:5432:mydb:myuser:pass\\\\with\\\\backslashes";
      const entry = parsePgpassLine(line, 1);
      expect(entry).not.toBeNull();
      expect(entry?.password).toBe("pass\\with\\backslashes");
    });

    it("handles combined escaped colons and backslashes in password", () => {
      const line = "myhost:5432:mydb:myuser:p\\:a\\\\s\\:s";
      const entry = parsePgpassLine(line, 1);
      expect(entry).not.toBeNull();
      expect(entry?.password).toBe("p:a\\s:s");
    });

    it("throws PgpassResolutionError on malformed lines with fewer than 5 fields", () => {
      const line = "myhost:5432:mydb:myuser";
      expect(() => parsePgpassLine(line, 5)).toThrowError(PgpassResolutionError);
      expect(() => parsePgpassLine(line, 5)).toThrowError(
        /Malformed entry in pgpass file at line 5: expected 5 colon-separated fields, found 4/,
      );
    });

    it("throws PgpassResolutionError on malformed lines with unescaped extra colons", () => {
      const line = "myhost:5432:mydb:myuser:pass:extra";
      expect(() => parsePgpassLine(line, 10)).toThrowError(PgpassResolutionError);
      expect(() => parsePgpassLine(line, 10)).toThrowError(
        /Malformed entry in pgpass file at line 10: expected 5 colon-separated fields, found 6/,
      );
    });
  });

  describe("findMatchingPgpassEntry", () => {
    const sampleContent = `
# PostgreSQL pgpass configuration
localhost:5432:*:localuser:localpass
aws-0-ap-southeast-1.pooler.supabase.com:5432:postgres:postgres.zafbemoqtnhtbccubfgu:secretPass123
db.staging.example.com:*:stagingdb:staginguser:stagingPass
*.internal.net:5432:*:admin:adminPass
`;

    it("matches exact target entry", () => {
      const match = findMatchingPgpassEntry(sampleContent, {
        host: "aws-0-ap-southeast-1.pooler.supabase.com",
        port: 5432,
        database: "postgres",
        user: "postgres.zafbemoqtnhtbccubfgu",
      });
      expect(match).not.toBeNull();
      expect(match?.password).toBe("secretPass123");
      expect(match?.lineNumber).toBe(4);
    });

    it("matches entry with wildcard port and database", () => {
      const match = findMatchingPgpassEntry(sampleContent, {
        host: "localhost",
        port: 5432,
        database: "custom_db",
        user: "localuser",
      });
      expect(match).not.toBeNull();
      expect(match?.password).toBe("localpass");
    });

    it("returns null when no entry matches", () => {
      const match = findMatchingPgpassEntry(sampleContent, {
        host: "unknown-host.supabase.co",
        port: 5432,
        database: "postgres",
        user: "postgres",
      });
      expect(match).toBeNull();
    });

    it("rejects ambiguous multiple matching entries with explicit error", () => {
      const ambiguousContent = `
aws-0-ap-southeast-1.pooler.supabase.com:5432:postgres:postgres.zafbemoqtnhtbccubfgu:firstPass
aws-0-ap-southeast-1.pooler.supabase.com:*:postgres:postgres.zafbemoqtnhtbccubfgu:secondPass
`;
      expect(() =>
        findMatchingPgpassEntry(ambiguousContent, {
          host: "aws-0-ap-southeast-1.pooler.supabase.com",
          port: 5432,
          database: "postgres",
          user: "postgres.zafbemoqtnhtbccubfgu",
        }),
      ).toThrowError(PgpassResolutionError);

      try {
        findMatchingPgpassEntry(ambiguousContent, {
          host: "aws-0-ap-southeast-1.pooler.supabase.com",
          port: 5432,
          database: "postgres",
          user: "postgres.zafbemoqtnhtbccubfgu",
        });
      } catch (err) {
        expect(err).toBeInstanceOf(PgpassResolutionError);
        const msg = (err as Error).message;
        expect(msg).toContain("Ambiguous pgpass configuration");
        expect(msg).toContain("lines [2, 3]");
        // Verify passwords are never leaked in error output
        expect(msg).not.toContain("firstPass");
        expect(msg).not.toContain("secondPass");
      }
    });
  });

  describe("resolvePgpassPassword", () => {
    it("returns undefined when explicit path does not exist", () => {
      const pass = resolvePgpassPassword(
        {
          host: "aws-0-ap-southeast-1.pooler.supabase.com",
          port: 5432,
          database: "postgres",
          user: "postgres.zafbemoqtnhtbccubfgu",
        },
        "C:\\non_existent_directory_12345\\pgpass.conf",
      );
      expect(pass).toBeUndefined();
    });

    it("never includes the secret password in error messages", () => {
      const invalidContent = "myhost:5432:mydb:myuser:secret1\nmyhost:5432:mydb:myuser:secret2";
      expect(() =>
        findMatchingPgpassEntry(invalidContent, {
          host: "myhost",
          port: 5432,
          database: "mydb",
          user: "myuser",
        }),
      ).toThrowError(PgpassResolutionError);

      try {
        findMatchingPgpassEntry(invalidContent, {
          host: "myhost",
          port: 5432,
          database: "mydb",
          user: "myuser",
        });
      } catch (err) {
        const str = String(err);
        expect(str).not.toContain("secret1");
        expect(str).not.toContain("secret2");
      }
    });
  });
});

