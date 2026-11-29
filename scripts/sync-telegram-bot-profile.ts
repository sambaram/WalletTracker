/**
 * Synchronize Telegram Bot Description, About Text, and Menu Commands
 * Updates Telegram's "What can this bot do?" card with authentic Cadelyt features.
 *
 * Usage:
 *   npx tsx scripts/sync-telegram-bot-profile.ts <BOT_TOKEN>
 *   or:
 *   TELEGRAM_BOT_TOKEN="<BOT_TOKEN>" npx tsx scripts/sync-telegram-bot-profile.ts
 */

import fs from "node:fs";
import path from "node:path";

function loadEnvFile(filename: string): void {
  const filePath = path.resolve(process.cwd(), filename);
  if (!fs.existsSync(filePath)) return;
  try {
    const content = fs.readFileSync(filePath, "utf-8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
      const [key, ...rest] = trimmed.split("=");
      const val = rest.join("=").replace(/^["']|["']$/g, "").trim();
      if (key && !process.env[key.trim()]) {
        process.env[key.trim()] = val;
      }
    }
  } catch {
    // ignore
  }
}

loadEnvFile(".env.production.local");
loadEnvFile(".env.local");
loadEnvFile(".env");

const tokenArg = process.argv[2]?.trim();
const botToken = tokenArg || process.env.TELEGRAM_BOT_TOKEN?.trim();

if (!botToken || botToken === "[SENSITIVE]") {
  console.error("❌ Error: Missing valid TELEGRAM_BOT_TOKEN.");
  console.error("👉 Usage: npx tsx scripts/sync-telegram-bot-profile.ts <YOUR_TELEGRAM_BOT_TOKEN>");
  process.exit(1);
}

const REAL_DESCRIPTION = [
  "⚡ CADELYT — Real-Time Solana Wallet Intelligence & Security.",
  "",
  "• Sub-340ms on-chain transaction monitoring",
  "• Zero-Noise filter (blocks spam tokens & dust transfers)",
  "• Automated AML compliance & scam risk screening",
  "• Forensics & ledger inspection (Solscan, DexScreener)",
  "",
  "Dashboard: https://cadelyt.com",
].join("\n");

const REAL_SHORT_DESCRIPTION =
  "Real-time Solana wallet tracking, Zero-Noise filter & AML security screening (<340ms).";

const REAL_COMMANDS = [
  { command: "start", description: "Open bot guide and check connection" },
  { command: "wallets", description: "List your monitored wallets" },
  { command: "link", description: "Directly link wallet (<wallet_address>)" },
  { command: "settings", description: "Mutes, per-wallet minimums and filters" },
  { command: "status", description: "Check tracking & AML shield status" },
  { command: "stats", description: "View your monitored activity statistics" },
  { command: "referral", description: "Get your referral link" },
  { command: "help", description: "Show commands and instructions" },
];

async function callTelegram(method: string, body: Record<string, unknown>): Promise<any> {
  const url = `https://api.telegram.org/bot${botToken}/${method}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as any;
  if (!res.ok || !data.ok) {
    throw new Error(data?.description || `HTTP ${res.status}`);
  }
  return data.result;
}

async function main() {
  console.log("🔍 Connecting to Telegram Bot API...");

  const me = await callTelegram("getMe", {});
  console.log(`✅ Authenticated as: @${me.username} (${me.first_name}) [ID: ${me.id}]`);

  console.log("📝 Updating 'What can this bot do?' description...");
  await callTelegram("setMyDescription", { description: REAL_DESCRIPTION });

  console.log("📝 Updating short description...");
  await callTelegram("setMyShortDescription", { short_description: REAL_SHORT_DESCRIPTION });

  console.log("📝 Updating command list menu...");
  await callTelegram("setMyCommands", { commands: REAL_COMMANDS });

  console.log("");
  console.log("🎉 Successfully synchronized genuine bot description and commands!");
  console.log("👉 Open Telegram and refresh the chat to see the updated card.");
}

main().catch((err) => {
  console.error("❌ Failed to update bot profile:", err.message);
  process.exit(1);
});
