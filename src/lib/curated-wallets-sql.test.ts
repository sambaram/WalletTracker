import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CURATED_WHALE_WALLETS, CURATED_WALLET_OWNER_ID } from "./curated-wallets";

/**
 * Static regression tests for the curated whale catalog (migration 0019).
 *
 * WHY STATIC: this suite runs without a reachable PostgreSQL instance, so it
 * pins the SOURCE invariants that the database enforces once 0019 is applied.
 * It is the same pattern as cron-lease-sql.test.ts / billing-quota-sql.test.ts.
 *
 * The properties that matter:
 *   1. The five seeded addresses are exactly the ones the application exports,
 *      so the catalog and the UI can never disagree.
 *   2. The catalog is PUBLIC READ-ONLY: anon/authenticated may select active
 *      rows, and no client role can write it.
 *   3. The materialiser keeps the synthetic owner on a non-expiring Pro
 *      entitlement (0016 would otherwise drop it to Free and block seeding).
 *   4. The public feed is SECURITY DEFINER but only ever returns rows for the
 *      reserved system-owned curated wallets, and clamps the row limit.
 */

const MIGRATIONS_DIR = resolve(process.cwd(), "drizzle/migrations");
const MIGRATION_FILE = "0019_curated_whale_wallets.sql";

function readMigration(filename: string): string {
  return readFileSync(resolve(MIGRATIONS_DIR, filename), "utf8").replace(/\r\n/g, "\n");
}

/** Extracts the body of `create or replace function public.<name>(...) $$ ... $$`. */
function extractFunctionBody(sql: string, functionName: string): string {
  const start = sql.indexOf(`function public.${functionName}`);
  expect(start, `function ${functionName} not found`).toBeGreaterThan(-1);
  const bodyStart = sql.indexOf("$$", start);
  expect(bodyStart, `body for ${functionName} not found`).toBeGreaterThan(-1);
  const bodyEnd = sql.indexOf("$$", bodyStart + 2);
  expect(bodyEnd, `body terminator for ${functionName} not found`).toBeGreaterThan(-1);
  return sql.slice(bodyStart + 2, bodyEnd);
}

const SQL = readMigration(MIGRATION_FILE);

describe("curated whale catalog SQL (0019)", () => {
  describe("catalog table and public read-only boundary", () => {
    it("creates curated_wallets keyed by address with a base58 shape check", () => {
      expect(SQL).toMatch(/create table if not exists public\.curated_wallets/i);
      expect(SQL).toMatch(/address text primary key/i);
      expect(SQL).toMatch(/address ~ '\^\[1-9A-HJ-NP-Za-km-z\]\{32,44\}\$'/);
    });

    it("enables RLS and exposes only active rows to anon/authenticated", () => {
      expect(SQL).toMatch(/alter table public\.curated_wallets enable row level security/i);
      expect(SQL).toMatch(
        /create policy "curated wallets public read" on public\.curated_wallets\s+for select to anon, authenticated\s+using \(is_active\)/i,
      );
    });

    it("grants SELECT only - client roles can never write the catalog", () => {
      expect(SQL).toMatch(/grant select on table public\.curated_wallets to anon, authenticated/i);
      // No client write grants for the catalog.
      expect(SQL).not.toMatch(
        /grant\s+(insert|update|delete|all)[^;]*on table public\.curated_wallets\s+to\s+(anon|authenticated)/i,
      );
      // Writes stay with the service role.
      expect(SQL).toMatch(/grant all on table public\.curated_wallets to service_role/i);
    });
  });

  describe("seed set matches the application catalog", () => {
    it("seeds exactly the five wallets exported by curated-wallets.ts", () => {
      expect(CURATED_WHALE_WALLETS).toHaveLength(5);
      for (const wallet of CURATED_WHALE_WALLETS) {
        expect(SQL, `missing address ${wallet.address}`).toContain(`'${wallet.address}'`);
        expect(SQL, `missing label ${wallet.label}`).toContain(`'${wallet.label}'`);
      }
    });

    it("assigns a unique 1-based display rank to each wallet", () => {
      const ranks = CURATED_WHALE_WALLETS.map((wallet) => wallet.displayRank).sort((a, b) => a - b);
      expect(ranks).toEqual([1, 2, 3, 4, 5]);
    });

    it("keeps labels free of invented PnL / balance / win-rate claims", () => {
      // A frozen number in a label becomes a false claim the next day. All
      // performance figures must be computed live from wallet_activity.
      for (const wallet of CURATED_WHALE_WALLETS) {
        expect(wallet.label).not.toMatch(/pnl|win.?rate/i);
        expect(wallet.tagline).not.toMatch(/\d+([.,]\d+)?\s*(k|m)\b|\$\d/i);
      }
    });
  });

  describe("ensure_curated_tracked_wallets", () => {
    const body = extractFunctionBody(SQL, "ensure_curated_tracked_wallets");

    it("is SECURITY DEFINER with a pinned search_path and service_role-only EXECUTE", () => {
      expect(SQL).toMatch(
        /function public\.ensure_curated_tracked_wallets\(\)[\s\S]*?security definer[\s\S]*?set search_path = pg_catalog, public/i,
      );
      expect(SQL).toMatch(
        /revoke all on function public\.ensure_curated_tracked_wallets\(\)\s+from public, anon, authenticated, service_role/i,
      );
      expect(SQL).toMatch(
        /grant execute on function public\.ensure_curated_tracked_wallets\(\) to service_role/i,
      );
    });

    it("keeps the synthetic owner on a non-expiring Pro entitlement", () => {
      // 0016 grants Pro only when current_period_end is set AND in the future.
      expect(body).toMatch(/insert into public\.subscriptions/i);
      expect(body).toMatch(/now\(\) \+ interval '100 years'/);
      expect(body).toMatch(/on conflict \(user_id\) do update/i);
    });

    it("upserts one tracked_wallets row per active curated address", () => {
      expect(body).toMatch(/insert into public\.tracked_wallets/i);
      expect(body).toMatch(/from public\.curated_wallets c/i);
      expect(body).toMatch(/where c\.is_active/i);
      expect(body).toMatch(/on conflict \(user_id, address\) do update/i);
      expect(body).toMatch(/array\['curated', 'whale'\]::text\[\]/i);
      // last_synced_at must not be reset on re-run: the fairness queue owns it.
      // Ignore SQL comments, which legitimately mention the column.
      const executable = body.replace(/--[^\n]*/g, "");
      expect(executable).not.toMatch(/last_synced_at/i);
    });

    it("uses the reserved owner UUID from curated-wallets.ts", () => {
      expect(body).toContain(CURATED_WALLET_OWNER_ID);
    });
  });

  describe("list_curated_wallet_activity", () => {
    const body = extractFunctionBody(SQL, "list_curated_wallet_activity");

    it("is SECURITY DEFINER, stable, with a pinned search_path", () => {
      expect(SQL).toMatch(
        /function public\.list_curated_wallet_activity\([\s\S]*?language sql\s+stable\s+security definer\s+set search_path = pg_catalog, public/i,
      );
    });

    it("clamps the caller-supplied limit to 1..200", () => {
      expect(body).toMatch(/least\(greatest\(coalesce\(p_limit, 50\), 1\), 200\)/i);
    });

    it("only reads curated, active, system-owned wallets", () => {
      expect(body).toMatch(/c\.is_active/);
      expect(body).toContain(CURATED_WALLET_OWNER_ID);
      expect(body).toMatch(/w\.address = c\.address/);
    });

    it("emits no user_id or wallet_id column", () => {
      const fnStart = SQL.indexOf("function public.list_curated_wallet_activity");
      const returnsBlock = SQL.slice(
        SQL.indexOf("returns table (", fnStart),
        SQL.indexOf("language sql", fnStart),
      );
      expect(returnsBlock).not.toMatch(/user_id/i);
      expect(returnsBlock).not.toMatch(/wallet_id/i);
    });

    it("uses a LATERAL per-wallet newest-first read (index-backed, not a global sort)", () => {
      expect(body).toMatch(/cross join lateral/i);
      expect(body).toMatch(/order by wa\.block_time desc nulls last/i);
      expect(body).toMatch(/limit params\.n/i);
    });

    it("is executable by anon and authenticated, with no PUBLIC default grant", () => {
      expect(SQL).toMatch(
        /revoke all on function public\.list_curated_wallet_activity\(text, integer\)\s+from public, anon, authenticated, service_role/i,
      );
      expect(SQL).toMatch(
        /grant execute on function public\.list_curated_wallet_activity\(text, integer\)\s+to anon, authenticated, service_role/i,
      );
    });
  });
});
