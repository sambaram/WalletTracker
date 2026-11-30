#!/usr/bin/env node
/**
 * Applies a SQL file to a Postgres URL from inside a machine that has IPv6
 * (Supabase's direct db.<ref>.supabase.co host is IPv6-only).
 *
 * Usage: node scripts/apply-prod-sql.cjs "<postgres-url>" docs/sql/file.sql
 */
const fs = require("node:fs");
const { Client } = require("pg");

async function main() {
  const url = process.argv[2];
  const file = process.argv[3] || "docs/sql/unlock-bot-production.sql";
  if (!url) {
    console.error("missing postgres url");
    process.exit(1);
  }
  const sql = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  const client = new Client({
    connectionString: url,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 15000,
  });
  await client.connect();
  console.log("connected");

  await client.query(sql);
  console.log("applied:", file);

  const cols = await client.query(
    `select count(*)::int as n from information_schema.columns
      where table_schema='public' and table_name='telegram_links'
        and column_name in ('min_trade_usd','max_trade_usd','display_mode','quick_links',
                            'quiet_hours_start_hour','quiet_hours_end_hour','jito_tip_min_sol')`,
  );
  console.log("pref columns:", cols.rows[0].n, "/ 7");

  const plans = await client.query("select id from public.plans order by id");
  console.log("plans:", plans.rows.map((r) => r.id).join(","));

  const tables = await client.query(
    `select table_name from information_schema.tables
      where table_schema='public' and table_name in ('telegram_token_mutes','telegram_wallet_alert_overrides')`,
  );
  console.log("bot tables:", tables.rows.map((r) => r.table_name).join(",") || "NONE");

  const counts = await client.query(
    "select (select count(*) from public.telegram_links)::int as links, (select count(*) from public.tracked_wallets)::int as wallets",
  );
  console.log("rows:", JSON.stringify(counts.rows[0]));

  await client.end();
}

main().catch((error) => {
  console.error("FAILED:", error.message);
  process.exit(1);
});
