#!/usr/bin/env node
/**
 * Applies `drizzle/migrations/0035_bot_customization_all_in_one.sql` and verifies
 * the result against a real Postgres connection.
 *
 * Usage (needs a DATABASE connection string — the publishable API key cannot run
 * DDL, so the anon/publishable pair is not enough):
 *
 *   node scripts/apply-bot-migration.cjs "postgresql://postgres:<password>@db.<project-ref>.supabase.co:5432/postgres"
 *   SUPABASE_DB_URL="postgresql://..." node scripts/apply-bot-migration.cjs
 *
 * The migration is idempotent; running it twice is safe.
 */
const fs = require("node:fs");
const path = require("node:path");

async function main() {
  const url = (process.argv[2] || process.env.SUPABASE_DB_URL || process.env.POSTGRES_URL || "").trim();
  if (!/^postgres(ql)?:\/\//.test(url)) {
    console.error(
      "Missing a Postgres connection string.\n" +
        'Pass it as the first argument or SUPABASE_DB_URL, e.g.\n' +
        '  node scripts/apply-bot-migration.cjs "postgresql://postgres:PASS@db.<ref>.supabase.co:5432/postgres"\n\n' +
        "The publishable/anon API key cannot run DDL; a DB URL (or service-role key through the\n" +
        "Supabase SQL editor) is required. You can also paste the SQL file into the SQL editor.",
    );
    process.exit(1);
  }

  let pg;
  try {
    pg = require("pg");
  } catch {
    console.error("Missing `pg`. Run: npm i -D pg");
    process.exit(1);
  }

  const file = path.join(__dirname, "..", "drizzle", "migrations", "0035_bot_customization_all_in_one.sql");
  const sql = fs.readFileSync(file, "utf8");

  const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  console.log("connected:", new URL(url).host);

  await client.query(sql);
  console.log("migration applied:", path.basename(file));

  const columns = await client.query(
    `select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'telegram_links'`,
  );
  const names = columns.rows.map((row) => row.column_name);
  const required = [
    "min_trade_usd",
    "max_trade_usd",
    "alert_action_types",
    "market_cap_filter",
    "confluence_only",
    "alert_on_transfers",
    "dca_cooldown_seconds",
    "min_conviction_multiple",
    "alert_on_first_token_buy",
    "hide_observed_only",
    "hide_micro_dust",
    "display_mode",
    "quick_links",
    "quiet_hours_start_hour",
    "quiet_hours_end_hour",
    "quiet_hours_bypass_confluence",
    "jito_tip_min_sol",
  ];
  const missing = required.filter((column) => !names.includes(column));
  console.log("telegram_links columns missing:", missing.length === 0 ? "none" : missing.join(", "));

  const tables = await client.query(
    `select table_name from information_schema.tables
      where table_schema = 'public'
        and table_name in ('telegram_token_mutes','telegram_wallet_alert_overrides')`,
  );
  console.log("bot tables:", tables.rows.map((row) => row.table_name).join(", ") || "none");

  await client.end();
  if (missing.length > 0) process.exit(1);
}

main().catch((error) => {
  console.error("FAILED:", error.message);
  process.exit(1);
});
