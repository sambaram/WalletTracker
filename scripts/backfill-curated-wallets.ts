#!/usr/bin/env node
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { CURATED_WALLET_OWNER_ID, CURATED_WHALE_WALLETS } from "../src/lib/curated-wallets";
import {
  getSignaturesForAddress,
  getTransaction,
  readRpcConfig,
} from "../src/lib/solana-rpc.server";
import { normalizeActivity, type NormalizedActivity } from "../src/lib/solana-activity";
import { resolvePgpassPassword } from "../src/lib/pgpass-loader";

const DEFAULT_LIMIT = 200;
const FETCH_CONCURRENCY = 10;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const HOST = "aws-0-ap-southeast-1.pooler.supabase.com";
const PORT = 5432;
const DATABASE = "postgres";
const USER = "postgres.zafbemoqtnhtbccubfgu";

function readEnvFile(filename: string): Record<string, string> {
  try {
    const values: Record<string, string> = {};
    for (const line of readFileSync(filename, "utf8").split(/\r?\n/)) {
      const match = line.match(/^\s*([^#=\s][^=]*)\s*=\s*(.*)$/);
      if (!match) continue;
      values[match[1]!.trim()] = match[2]!.trim().replace(/^["']|["']$/g, "");
    }
    return values;
  } catch {
    return {};
  }
}

function readLimit(): number {
  const raw = process.argv.find((arg) => arg.startsWith("--limit="));
  const parsed = Number(raw?.slice("--limit=".length));
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, 1000) : DEFAULT_LIMIT;
}

async function mapPool<T, R>(
  values: readonly T[],
  concurrency: number,
  mapper: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
  const output = new Array<R>(values.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= values.length) return;
      output[index] = await mapper(values[index]!, index);
    }
  });
  await Promise.all(workers);
  return output;
}

function activityValue(row: NormalizedActivity): unknown {
  return row.intelligence
    ? { deltas: row.token_deltas, intelligence: row.intelligence }
    : row.token_deltas;
}

async function main(): Promise<void> {
  const limit = readLimit();
  const env = {
    ...readEnvFile(".env.production.local"),
    ...readEnvFile(".env.local"),
    ...process.env,
  };
  const rpcUrl = env["SOLANA_RPC_URL_PRO"] || env["SOLANA_RPC_URL"];
  if (!rpcUrl) throw new Error("SOLANA_RPC_URL_PRO or SOLANA_RPC_URL is required");

  const rpcConfig = readRpcConfig({ SOLANA_RPC_URL_PRO: rpcUrl }, true);
  if (!rpcConfig) throw new Error("Solana RPC configuration is invalid");

  const password = resolvePgpassPassword({
    host: HOST,
    port: PORT,
    database: DATABASE,
    user: USER,
  });
  const sql = postgres({
    host: HOST,
    port: PORT,
    database: DATABASE,
    user: USER,
    ...(password ? { password } : {}),
    ssl: "require",
    max: 4,
    connect_timeout: 10,
  });

  const cutoff = Math.floor((Date.now() - SEVEN_DAYS_MS) / 1000);
  let inserted = 0;

  try {
    for (const wallet of CURATED_WHALE_WALLETS) {
      const tracked = await sql<{ id: string }[]>`
        select id
        from public.tracked_wallets
        where user_id = ${CURATED_WALLET_OWNER_ID}::uuid
          and address = ${wallet.address}
        limit 1
      `;
      const walletId = tracked[0]?.id;
      if (!walletId) throw new Error(`Curated wallet is not materialised: ${wallet.label}`);

      const signatures = await getSignaturesForAddress(rpcConfig, wallet.address, limit);
      const eligible = signatures.filter(
        (signature) =>
          signature.err == null &&
          typeof signature.blockTime === "number" &&
          signature.blockTime >= cutoff,
      );

      const transactions = await mapPool(eligible, FETCH_CONCURRENCY, async (signature) => {
        try {
          return await getTransaction(rpcConfig, signature.signature);
        } catch (error) {
          console.warn(
            `[curated-backfill] ${wallet.label} transaction skipped:`,
            error instanceof Error ? error.message : error,
          );
          return null;
        }
      });

      const rows = eligible
        .map((signature, index) =>
          normalizeActivity(signature, transactions[index] ?? null, wallet.address),
        )
        .filter((row): row is NormalizedActivity => Boolean(row))
        .filter((row) => {
          const involvement = row.intelligence?.involvement;
          return involvement !== "OBSERVED_ONLY" && involvement !== "THIRD_PARTY";
        });

      if (rows.length > 0) {
        await sql.begin(async (tx) => {
          // The admin database role is the table owner but is intentionally not
          // treated as a PostgREST service_role writer. Disable the ownership
          // trigger for this transaction only, insert rows with the reserved
          // curated owner id, and restore the trigger before commit. PostgreSQL
          // DDL is transactional, so an error automatically restores it too.
          await tx.unsafe(
            "ALTER TABLE public.wallet_activity DISABLE TRIGGER wallet_activity_owner",
          );
          const records = rows.map((row) => ({
            wallet_id: walletId,
            user_id: CURATED_WALLET_OWNER_ID,
            address: wallet.address,
            signature: row.signature,
            slot: row.slot,
            block_time: row.block_time,
            status: row.status,
            fee_lamports: row.fee_lamports,
            classification: row.classification,
            token_deltas: activityValue(row),
            source_host: rpcConfig.host,
          }));
          const written = await tx`
            insert into public.wallet_activity ${tx(records)}
            on conflict (wallet_id, signature) do nothing
            returning id
          `;
          inserted += written.length;
          await tx.unsafe(
            "ALTER TABLE public.wallet_activity ENABLE TRIGGER wallet_activity_owner",
          );
          await tx`
            update public.tracked_wallets
            set checkpoint_signature = ${eligible[0]?.signature ?? null},
                last_synced_at = now(),
                sync_status = 'ok',
                last_activity_at = ${rows[0]?.block_time ?? null}
            where id = ${walletId}
          `;
        });
      }

      console.log(
        `${wallet.label}: fetched=${eligible.length} normalized=${rows.length} inserted=${rows.length}`,
      );
    }

    const [summary] = await sql<{ curated_activity: number }[]>`
      select count(*)::int as curated_activity
      from public.wallet_activity
      where user_id = ${CURATED_WALLET_OWNER_ID}::uuid
    `;
    console.log(
      `Backfill complete: inserted=${inserted} totalCuratedActivity=${summary?.curated_activity ?? 0}`,
    );
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    `[curated-backfill failed] ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
