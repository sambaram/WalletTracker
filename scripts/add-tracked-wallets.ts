#!/usr/bin/env node
/**
 * Bulk-add tracked wallets to ONE account (operator tool).
 *
 * WHY THIS EXISTS: the UI adds wallets one at a time, so filling a 100-wallet
 * tier for a demo or a quota test takes ~100 round trips. This script does it in
 * one bounded batch and refuses to invent data silently.
 *
 * SOURCES
 *   --source=test                (default) deterministic, VALID-format addresses
 *                                derived from the owner address. They are empty
 *                                accounts: no activity, no alerts, and paused by
 *                                default so the cron spends no RPC credits.
 *   --source=curated             the five curated smart-money wallets
 *                                (src/lib/curated-wallets.ts).
 *   --source=file:<path>         newline/comma separated addresses you own.
 *   --source=token:<mint>        top on-chain holder wallets of a mint (public
 *                                chain data; max 20 per mint).
 *
 * SAFETY
 *   - Dry run by default. Nothing is written without `--apply`.
 *   - Every address passes the product's own guard (`validateTrackableWallet`),
 *     so DEX pools / system programs are rejected.
 *   - `--paused` (default for generated test wallets) writes is_paused = true:
 *     they still count against the plan quota but never hit the RPC firehose.
 *   - `--grant-pro` upserts a 30-day Pro subscription for that user, which is
 *     required when the plan limit is below the requested count.
 *
 * USAGE (needs a real service key; the committed env files are redacted):
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   npx tsx scripts/add-tracked-wallets.ts \
 *     --address=A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw --count=96 \
 *     --source=test --paused --apply --grant-pro
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { formatWalletUuid } from "../src/lib/wallet-id.server";
import { CURATED_WHALE_WALLETS } from "../src/lib/curated-wallets";
import { validateTrackableWallet } from "../src/lib/solana";
import { callRpc, readRpcConfig } from "../src/lib/solana-rpc.server";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const INSERT_CHUNK = 50;
const MAX_COUNT = 100;

type Args = {
  address: string;
  count: number;
  source: string;
  apply: boolean;
  grantPro: boolean;
  paused: boolean | null;
  labelPrefix: string;
};

function readEnvFile(filename: string): Record<string, string> {
  const values: Record<string, string> = {};
  try {
    for (const line of readFileSync(filename, "utf8").split(/\r?\n/)) {
      const match = line.match(/^\s*([^#=\s][^=]*)\s*=\s*(.*)$/);
      if (!match) continue;
      const value = match[2]!.trim().replace(/^["']|["']$/g, "");
      // Committed env files carry redacted placeholders; never treat them as keys.
      if (!value || value === "[SENSITIVE]") continue;
      values[match[1]!.trim()] = value;
    }
  } catch {
    // ignore
  }
  return values;
}

function parseArgs(argv: readonly string[]): Args {
  const get = (name: string): string | undefined => {
    const hit = argv.find((arg) => arg === `--${name}` || arg.startsWith(`--${name}=`));
    if (!hit) return undefined;
    if (hit === `--${name}`) return "true";
    return hit.slice(name.length + 3);
  };

  const address = (get("address") ?? "").trim();
  if (!address) throw new Error("--address=<owner wallet or user uuid> is required");

  const rawCount = Number(get("count") ?? 96);
  if (!Number.isInteger(rawCount) || rawCount < 1 || rawCount > MAX_COUNT) {
    throw new Error(`--count must be an integer between 1 and ${MAX_COUNT}`);
  }

  const pausedRaw = get("paused");
  return {
    address,
    count: rawCount,
    source: (get("source") ?? "test").trim(),
    apply: argv.includes("--apply"),
    grantPro: argv.includes("--grant-pro"),
    paused: pausedRaw === undefined ? null : pausedRaw !== "false",
    labelPrefix: (get("label-prefix") ?? "Test Wallet").trim(),
  };
}

/** Base58-encodes arbitrary bytes (used only for the deterministic test set). */
function base58Encode(bytes: Uint8Array): string {
  const digits: number[] = [0];
  for (const byte of bytes) {
    let carry = byte;
    for (let i = 0; i < digits.length; i++) {
      const value = digits[i]! * 256 + carry;
      digits[i] = value % 58;
      carry = Math.floor(value / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let output = "";
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) output += ALPHABET[0];
  for (let i = digits.length - 1; i >= 0; i--) output += ALPHABET[digits[i]!]!;
  return output;
}

/**
 * Deterministic test addresses: sha256(owner + index) truncated to 32 bytes.
 * Reproducible, collision-free for a given owner, valid base58/32 bytes, so every
 * product-side validator accepts them. They are empty accounts on mainnet.
 */
function buildTestAddresses(owner: string, count: number): string[] {
  const output: string[] = [];
  for (let i = 0; i < count; i++) {
    const digest = createHash("sha256").update(`cadelyt-test-wallet:${owner}:${i}`).digest();
    output.push(base58Encode(digest.subarray(0, 32)));
  }
  return output;
}

/** Real, public on-chain holder wallets for one mint. */
async function fetchTokenHolderWallets(mint: string, limit: number): Promise<string[]> {
  const config = readRpcConfig();
  if (!config) throw new Error("Solana RPC is not configured; cannot resolve token holders.");

  const largest = (await callRpc(
    config,
    "getTokenLargestAccounts",
    [mint, { commitment: "confirmed" }],
    fetch,
  )) as { value?: Array<{ address?: string }> } | null;
  const accounts = (largest?.value ?? [])
    .map((row) => (typeof row?.address === "string" ? row.address : ""))
    .filter(Boolean)
    .slice(0, limit);
  if (accounts.length === 0) return [];

  const owners = (await callRpc(
    config,
    "getMultipleAccounts",
    [accounts, { encoding: "jsonParsed", commitment: "confirmed" }],
    fetch,
  )) as { value?: Array<{ data?: { parsed?: { info?: { owner?: string } } } } | null> } | null;

  const wallets = new Set<string>();
  for (const entry of owners?.value ?? []) {
    const owner = entry?.data?.parsed?.info?.owner;
    if (typeof owner === "string" && owner) wallets.add(owner);
  }
  return Array.from(wallets).slice(0, limit);
}

async function buildSourceAddresses(args: Args): Promise<string[]> {
  if (args.source === "curated") {
    return CURATED_WHALE_WALLETS.map((wallet) => wallet.address).slice(0, args.count);
  }

  if (args.source.startsWith("file:")) {
    const path = args.source.slice("file:".length);
    return readFileSync(path, "utf8")
      .split(/[\s,;]+/)
      .map((value) => value.trim())
      .filter(Boolean)
      .slice(0, args.count);
  }

  if (args.source.startsWith("token:")) {
    return fetchTokenHolderWallets(args.source.slice("token:".length).trim(), args.count);
  }

  if (args.source === "test") {
    return buildTestAddresses(args.address, args.count);
  }

  throw new Error(
    `Unknown --source "${args.source}". Use test | curated | file:<path> | token:<mint>.`,
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const env = {
    ...readEnvFile(".env.production.local"),
    ...readEnvFile(".env.local"),
    ...process.env,
  };

  const url = env["SUPABASE_URL"]?.trim();
  const key = (env["SUPABASE_SECRET_KEY"] || env["SUPABASE_SERVICE_ROLE_KEY"])?.trim();
  const userId = formatWalletUuid(args.address);

  console.log(`owner address : ${args.address}`);
  console.log(`resolved user : ${userId}`);
  console.log(`source        : ${args.source}`);
  console.log(`requested     : ${args.count}`);
  console.log(`mode          : ${args.apply ? "APPLY (writes)" : "DRY RUN (no writes)"}`);

  const candidates = await buildSourceAddresses(args);
  const accepted: string[] = [];
  const rejected: string[] = [];
  for (const candidate of candidates) {
    const check = validateTrackableWallet(candidate);
    if (check.ok) accepted.push(candidate);
    else rejected.push(`${candidate}: ${check.error ?? "rejected"}`);
  }

  console.log(`valid         : ${accepted.length}`);
  console.log(`rejected      : ${rejected.length}`);
  for (const line of rejected.slice(0, 5)) console.log(`  - ${line}`);
  console.log(`first 5       : ${accepted.slice(0, 5).join(", ")}`);

  if (!url || !key) {
    console.log(
      "\nNO CREDENTIALS: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (the committed env files are redacted).",
    );
    return;
  }

  const db = createClient(url, key, { auth: { persistSession: false } });

  const existing = await db.from("tracked_wallets").select("address").eq("user_id", userId);
  if (existing.error) {
    console.log(`\nREAD FAILED: ${existing.error.message}`);
    return;
  }
  const existingAddresses = new Set(
    (existing.data ?? []).map((row) => String((row as { address: string }).address)),
  );
  const fresh = accepted.filter((address) => !existingAddresses.has(address));
  const already = accepted.length - fresh.length;

  const plan = await db
    .from("subscriptions")
    .select("plan_id, status, current_period_end")
    .eq("user_id", userId)
    .maybeSingle();

  console.log(`already there : ${already}`);
  console.log(`to insert     : ${fresh.length}`);
  console.log(
    `current plan  : ${plan.error ? `unknown (${plan.error.message})` : JSON.stringify(plan.data ?? null)}`,
  );
  console.log(`total after   : ${existingAddresses.size + fresh.length}`);

  if (!args.apply) {
    console.log(
      "\nDry run complete. Re-run with --apply (add --grant-pro if the plan limit is lower).",
    );
    return;
  }

  if (args.grantPro) {
    const periodEnd = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const upsert = await db.from("subscriptions").upsert(
      {
        user_id: userId,
        plan_id: "pro",
        status: "active",
        provider: "operator_script",
        current_period_end: periodEnd,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
    console.log(
      upsert.error ? `GRANT PRO FAILED: ${upsert.error.message}` : `granted Pro until ${periodEnd}`,
    );
  }

  const paused = args.paused ?? args.source === "test";
  const rows = fresh.map((address, index) => ({
    user_id: userId,
    address,
    label: `${args.labelPrefix} ${String(index + 1).padStart(3, "0")}`,
    tags: [],
    is_paused: paused,
  }));

  let inserted = 0;
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    const chunk = rows.slice(i, i + INSERT_CHUNK);
    const res = await db
      .from("tracked_wallets")
      .upsert(chunk, { onConflict: "user_id,address", ignoreDuplicates: true })
      .select("id");
    if (res.error) {
      console.log(`INSERT FAILED at ${i}: ${res.error.message}`);
      console.log(
        "Hint: WALLET_LIMIT_REACHED means the plan limit is below this batch; add --grant-pro or lower --count.",
      );
      break;
    }
    inserted += res.data?.length ?? 0;
    console.log(`inserted ${inserted}/${rows.length}`);
  }

  const after = await db
    .from("tracked_wallets")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);
  console.log(`DONE. inserted=${inserted} total=${after.count ?? "?"} paused=${paused}`);
}

main().catch((error) => {
  console.error("FAILED:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
});
