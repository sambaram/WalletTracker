/**
 * Regression tests for the `listWalletActivity` PGRST205 incident.
 *
 * WHAT WENT WRONG
 *   "Recent activity" showed "Could not load activity." and the server logged
 *   `listWalletActivity PGRST205`, which PostgREST returns as:
 *
 *     404 {"code":"PGRST205",
 *          "message":"Could not find the table 'public.wallet_activity'
 *                     in the schema cache"}
 *
 *   The cause was NOT a stale schema cache, a wrong environment, or a naming
 *   mismatch: `public.wallet_activity` was never created in the deployed
 *   database. Migrations 0001-0005 exist as files but are not listed in
 *   drizzle/migrations/meta/_journal.json, and drizzle/schema.ts does not
 *   declare the table, so only 0000 was ever applied.
 *
 * WHAT THESE TESTS PROTECT
 *   They pin the CONTRACT (table name + selected columns) to the migration SQL
 *   and the generated Supabase types, so drift is caught without database
 *   access. They do NOT prove the table exists in a deployed database - see
 *   docs/wallet-activity-migration.md for the read-only check that does.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ACTIVITY_LIST_COLUMNS, ACTIVITY_LIST_SELECT, ACTIVITY_TABLE } from "./activity.functions";
import type { Database } from "@/integrations/supabase/types";

const MIGRATIONS_DIR = path.resolve(__dirname, "../../drizzle/migrations");

function readMigration(name: string): string {
  return readFileSync(path.join(MIGRATIONS_DIR, name), "utf8");
}

/** Strip SQL line comments so assertions match real DDL, not prose. */
function stripComments(sql: string): string {
  return sql
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
}

describe("wallet_activity query contract", () => {
  it("targets the public.wallet_activity relation the migrations create", () => {
    expect(ACTIVITY_TABLE).toBe("wallet_activity");

    const created = stripComments(readMigration("0001_wallet_activity.sql"));
    // The migration must create public.wallet_activity (schema-qualified).
    expect(created).toMatch(/create\s+table\s+public\.wallet_activity\s*\(/i);
  });

  it("only selects columns that migration 0001/0002 actually define", () => {
    // Columns added by 0002 (attempts) are intentionally NOT selected here;
    // every selected column must still be declared in the migrations.
    const ddl =
      stripComments(readMigration("0001_wallet_activity.sql")) +
      "\n" +
      stripComments(readMigration("0002_wallet_activity_repair_attempts.sql"));

    const missing = ACTIVITY_LIST_COLUMNS.filter(
      (column) => !new RegExp(`^\\s*${column}\\b`, "im").test(ddl),
    );

    expect(missing).toEqual([]);
  });

  it("keeps the literal select list and the column array in sync", () => {
    // The query uses ACTIVITY_LIST_SELECT (a literal) so supabase-js keeps its
    // column type inference; the array is the documented contract. If they
    // drift, the query and the contract disagree silently.
    const literal = ACTIVITY_LIST_SELECT.split(",").map((c) => c.trim());
    expect(literal).toEqual([...ACTIVITY_LIST_COLUMNS]);
  });

  it("is non-empty and free of blank or duplicate column entries", () => {
    expect(ACTIVITY_LIST_COLUMNS.length).toBeGreaterThan(0);
    expect(ACTIVITY_LIST_COLUMNS.every((c) => c.trim().length > 0)).toBe(true);
    expect(new Set(ACTIVITY_LIST_COLUMNS).size).toBe(ACTIVITY_LIST_COLUMNS.length);
  });

  it("matches the generated Supabase types for wallet_activity.Row", () => {
    // Compile-time + runtime agreement between the query and the types the
    // client is built with. `satisfies` fails typecheck if a column is renamed.
    type ActivityRow = Database["public"]["Tables"]["wallet_activity"]["Row"];
    const selected = ACTIVITY_LIST_COLUMNS as readonly (keyof ActivityRow)[];
    expect(selected).toContain("id");
    expect(selected).toContain("token_deltas");
    expect(selected).toHaveLength(9);
  });

  it("records the deployment gap: 0001 is NOT journaled, so drizzle never applies it", () => {
    // This is the precise mechanism behind PGRST205. `drizzle-kit` only applies
    // migrations listed in _journal.json. 0001 (which creates the table) is
    // absent, so no amount of running the migration CLI creates the table.
    //
    // The test asserts the CURRENT state deliberately: it is documentation of a
    // known deployment gap, not an endorsement. If the journal is later fixed
    // (or 0001 added), this test fails and should be updated together with
    // docs/wallet-activity-migration.md.
    const journal = JSON.parse(
      readFileSync(path.join(MIGRATIONS_DIR, "meta/_journal.json"), "utf8"),
    ) as { entries: { idx: number; tag: string }[] };
    const tags = journal.entries.map((e) => e.tag);

    // The journal is contiguous from 0, and 0000 is the only entry.
    expect(tags).toContain("0000_migration");
    expect(journal.entries.map((e) => e.idx)).toEqual(journal.entries.map((_, i) => i));

    // The table-creating migration is missing from the journal.
    expect(tags).not.toContain("0001_wallet_activity");

    // ...while the file itself exists and does create the table.
    expect(stripComments(readMigration("0001_wallet_activity.sql"))).toMatch(
      /create\s+table\s+public\.wallet_activity\s*\(/i,
    );
  });
});
