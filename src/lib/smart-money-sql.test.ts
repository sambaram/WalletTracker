import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CURATED_WALLET_OWNER_ID } from "./curated-wallets";

const SQL = readFileSync(
  resolve(process.cwd(), "drizzle/migrations/0027_smart_money_compact_feed.sql"),
  "utf8",
).replace(/\r\n/g, "\n");

describe("compact smart-money feed SQL (0027)", () => {
  it("returns a complete rolling 7-day window with a bounded per-wallet page", () => {
    expect(SQL).toMatch(/wa\.block_time >= now\(\) - interval '7 days'/i);
    expect(SQL).toMatch(/least\(greatest\(coalesce\(p_limit, 1000\), 1\), 1500\)/i);
    expect(SQL).toMatch(/cross join lateral/i);
    expect(SQL).toMatch(/order by wa\.block_time desc nulls last/i);
  });

  it("only reads active, system-owned curated wallets", () => {
    expect(SQL).toMatch(/join public\.curated_wallets c\s+on c\.is_active/i);
    expect(SQL).toMatch(/w\.user_id = 'cade1700-0000-4000-8000-00000000cade'::uuid/i);
    expect(SQL).toContain(CURATED_WALLET_OWNER_ID);
    expect(SQL).toMatch(/w\.address = c\.address/i);
  });

  it("does not expose tenant or private wallet identifiers", () => {
    const returnsStart = SQL.indexOf("returns table (");
    const returnsEnd = SQL.indexOf("language sql", returnsStart);
    const returns = SQL.slice(returnsStart, returnsEnd);
    expect(returns).not.toMatch(/user_id/i);
    expect(returns).not.toMatch(/wallet_id/i);
    expect(returns).not.toMatch(/owner/i);
  });

  it("is public and read-only through anon/authenticated EXECUTE only", () => {
    expect(SQL).toMatch(
      /revoke all on function public\.list_curated_smart_money_activity\(integer\)\s+from public, anon, authenticated, service_role/i,
    );
    expect(SQL).toMatch(
      /grant execute on function public\.list_curated_smart_money_activity\(integer\)\s+to anon, authenticated, service_role/i,
    );
    expect(SQL).not.toMatch(
      /grant\s+(insert|update|delete|all)[^;]*on function public\.list_curated_smart_money_activity/i,
    );
  });
});
