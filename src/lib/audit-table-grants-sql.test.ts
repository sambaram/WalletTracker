import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const SQL = readFileSync(
  resolve(process.cwd(), "drizzle/migrations/0028_lock_audit_table_grants.sql"),
  "utf8",
).replace(/\r\n/g, "\n");

describe("audit table grant lock-down SQL (0028)", () => {
  it("removes client access from wallet_activity and restores only SELECT/INSERT", () => {
    expect(SQL).toMatch(
      /revoke all on table public\.wallet_activity from public, anon, authenticated/i,
    );
    expect(SQL).toMatch(/grant select, insert on table public\.wallet_activity to authenticated/i);
    expect(SQL).not.toMatch(/grant (update|delete|truncate|references|trigger)/i);
  });

  it("removes all direct client access to invoices", () => {
    expect(SQL).toMatch(/revoke all on table public\.invoices from public, anon, authenticated/i);
    expect(SQL).not.toMatch(/grant .* on table public\.invoices to (anon|authenticated)/i);
  });
});
