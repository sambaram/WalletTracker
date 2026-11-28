import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const SQL = readFileSync(
  resolve(process.cwd(), "drizzle/migrations/0029_smart_money_per_wallet_feed.sql"),
  "utf8",
).replace(/\r\n/g, "\n");

describe("per-wallet smart-money feed SQL (0029)", () => {
  it("scopes the compact feed to one active curated address", () => {
    expect(SQL).toMatch(/c\.address = p_address/i);
    expect(SQL).toMatch(/c\.is_active/i);
    expect(SQL).toMatch(/limit \(select n from params\)/i);
  });

  it("stays below the PostgREST row ceiling", () => {
    expect(SQL).toMatch(/least\(greatest\(coalesce\(p_limit, 1000\), 1\), 1000\)/i);
  });

  it("is executable by anon/authenticated but returns no tenant identifiers", () => {
    expect(SQL).toMatch(
      /grant execute on function public\.list_curated_smart_money_activity\(text, integer\)\s+to anon, authenticated, service_role/i,
    );
    const returnsStart = SQL.indexOf("returns table (");
    const returnsEnd = SQL.indexOf("language sql", returnsStart);
    const returns = SQL.slice(returnsStart, returnsEnd);
    expect(returns).not.toMatch(/user_id|wallet_id|owner/i);
  });
});
