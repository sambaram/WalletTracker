/**
 * CADELYT — Telegram group mode (server-only).
 *
 * The growth model from the strategy: one admin adds the bot to a group and the
 * whole group receives that admin's zero-noise alert feed. The group never gets
 * its own billing entity and never gets its own wallet list — it inherits the
 * admin's plan limit, which is exactly what makes upgrading the admin's plan
 * worthwhile for the community.
 *
 * RULES:
 *  - Only the account that added the bot, or a current Telegram group admin,
 *    may change group settings.
 *  - Members can never mute, re-filter or re-route the owner's feed.
 *  - Mirrored alerts keep only URL / copy buttons; callback buttons that mutate
 *    the owner's private settings are stripped before a group sees them.
 *
 * Server-only: reads `telegram_groups` with the service-role client.
 */

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { TelegramActionUpdate } from "./telegram-link-webhook";
import {
  answerTelegramCallbackQuery,
  sendTelegramMessage,
  type TelegramSendOptions,
} from "./telegram.server";
import { ensureTelegramUser } from "./telegram-identity.server";
import { resolveUserPlanAccess } from "./plan-entitlement.server";

export const TELEGRAM_GROUP_MIN_TRADE_USD = 0;
export const TELEGRAM_GROUP_MAX_TRADE_USD = 5_000;
export const TELEGRAM_GROUP_ADMIN_CACHE_MS = 5 * 60 * 1000;
export const MAX_MIRROR_GROUPS_PER_ALERT = 20;

export type TelegramGroupRow = {
  chat_id: string;
  title: string | null;
  owner_user_id: string;
  owner_telegram_user_id: string;
  is_active: boolean;
  min_trade_usd: number;
};

export type TelegramGroupPlanSummary = {
  planLabel: string;
  walletCount: number;
  walletLimit: number;
};

/** PostgREST query: thenable for lists, `maybeSingle()` for one row. */
type GroupQuery = PromiseLike<{ data: TelegramGroupRow[] | null; error: unknown }> & {
  maybeSingle: () => PromiseLike<{ data: TelegramGroupRow | null; error: unknown }>;
};

type GroupClient = {
  from: (table: "telegram_groups") => {
    select: (columns: string) => {
      eq: (column: string, value: unknown) => GroupQuery;
    };
    upsert: (
      row: Record<string, unknown>,
      options: { onConflict: string },
    ) => PromiseLike<{ error: unknown }>;
    update: (patch: Record<string, unknown>) => {
      eq: (column: string, value: unknown) => PromiseLike<{ error: unknown }>;
    };
  };
};

function asGroupDb(client: unknown): GroupClient {
  return client as GroupClient;
}

/** Group and supergroup ids are always negative in Telegram. */
export function isTelegramGroupChatId(chatId: unknown): chatId is string {
  return typeof chatId === "string" && /^-[0-9]{1,20}$/.test(chatId.trim());
}

export function isTelegramGroupChatType(chatType: unknown): boolean {
  return chatType === "group" || chatType === "supergroup";
}

function stripTelegramTitleChars(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    out += code < 0x20 || code === 0x7f || char === "<" || char === ">" ? " " : char;
  }
  return out;
}

export function normalizeTelegramGroupTitle(value: unknown): string {
  const clean =
    typeof value === "string" ? stripTelegramTitleChars(value).replace(/\s+/g, " ").trim() : "";
  if (!clean) return "Telegram group";
  return clean.length > 200 ? `${clean.slice(0, 199)}…` : clean;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function planLabelFor(planId: string): string {
  return planId === "pro" ? "Pro" : planId === "starter" ? "Starter" : "Free";
}

function formatUsdFloor(value: number): string {
  const safe = Number.isFinite(value)
    ? Math.max(0, Math.min(value, TELEGRAM_GROUP_MAX_TRADE_USD))
    : 0;
  return safe > 0 ? `$${Math.round(safe)}` : "off";
}

// ---------------------------------------------------------------------------
// Copy (pure)
// ---------------------------------------------------------------------------

export function formatTelegramGroupWelcome(input: {
  title: string;
  planLabel: string;
  walletCount: number;
  walletLimit: number;
  minTradeUsd: number;
  botUsername?: string | null;
}): string {
  const title = escapeHtml(normalizeTelegramGroupTitle(input.title));
  const limit = Math.max(1, Math.floor(input.walletLimit));
  const count = Math.max(0, Math.floor(input.walletCount));
  const handle = (input.botUsername ?? "").trim().replace(/^@/, "");
  const dm = /^[A-Za-z0-9_]{3,32}$/.test(handle) ? `https://t.me/${handle}` : "https://cadelyt.com";
  return [
    "🛰 <b>CADELYT Group Mode is on</b>",
    "",
    `<b>${title}</b> now mirrors the zero-noise alert feed of the admin's <b>${escapeHtml(input.planLabel)}</b> plan (${count}/${limit} wallets).`,
    "",
    "<b>Admin controls</b>",
    "/group — status and current noise floor",
    "/group min 500 — only alerts worth at least $500",
    "/group off — pause the group feed",
    "/group on — resume the group feed",
    "",
    "Only group admins can change these settings. Wallets are added by the admin in a private chat with the bot.",
    "To raise the group cap, the admin upgrades their own plan — the group inherits it instantly.",
    `Track your own wallets: ${dm}`,
  ].join("\n");
}

export function formatTelegramGroupStatus(input: {
  title: string;
  planLabel: string;
  walletCount: number;
  walletLimit: number;
  minTradeUsd: number;
  isActive: boolean;
  canManage: boolean;
}): string {
  const title = escapeHtml(normalizeTelegramGroupTitle(input.title));
  const lines = [
    `🛰 <b>CADELYT Group · ${title}</b>`,
    "",
    `<b>Feed:</b> ${input.isActive ? "🟢 live" : "⏸ paused"}`,
    `<b>Plan:</b> ${escapeHtml(input.planLabel)} · ${Math.max(0, Math.floor(input.walletCount))}/${Math.max(1, Math.floor(input.walletLimit))} wallets`,
    `<b>Noise floor:</b> ${escapeHtml(formatUsdFloor(input.minTradeUsd))}`,
  ];
  if (input.canManage) {
    lines.push(
      "",
      "/group min 500 · /group off · /group on",
      "Mirrored alerts keep only chart, copy and trade links; member taps can never change the owner's settings.",
    );
  } else {
    lines.push("", "Only group admins can change these settings.");
  }
  return lines.join("\n");
}

export function formatTelegramGroupDenied(): string {
  return [
    "🔒 <b>Admins only</b>",
    "",
    "Only the account that added the bot or a current group admin can change CADELYT settings for this group.",
  ].join("\n");
}

export function formatTelegramGroupNotLinked(): string {
  return [
    "🛰 <b>CADELYT is not registered in this group yet</b>",
    "",
    "A group admin must send /start here once to activate the alert mirror.",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

export async function loadTelegramGroup(
  chatId: string,
  client: unknown = supabaseAdmin,
): Promise<TelegramGroupRow | null> {
  if (!isTelegramGroupChatId(chatId)) return null;
  try {
    const db = asGroupDb(client);
    const { data, error } = await db
      .from("telegram_groups")
      .select("chat_id, title, owner_user_id, owner_telegram_user_id, is_active, min_trade_usd")
      .eq("chat_id", chatId)
      .maybeSingle();
    if (error || !data) return null;
    return data as TelegramGroupRow;
  } catch {
    return null;
  }
}

export async function registerTelegramGroup(input: {
  chatId: string;
  title: string | null;
  ownerUserId: string;
  ownerTelegramUserId: string;
  client?: unknown;
  now?: Date;
}): Promise<TelegramGroupRow | null> {
  if (!isTelegramGroupChatId(input.chatId)) return null;
  if (!/^[0-9]{1,20}$/.test(input.ownerTelegramUserId)) return null;
  const now = (input.now ?? new Date()).toISOString();
  const client = input.client ?? supabaseAdmin;
  try {
    // Ownership hijack guard: an active group keeps its original owner. A
    // different admin promoting the bot cannot silently replace the feed with
    // their own account. Re-registration after the bot was removed (inactive)
    // is allowed, which is the legitimate handover path.
    const existing = await loadTelegramGroup(input.chatId, client);
    if (existing && existing.is_active && existing.owner_user_id !== input.ownerUserId) {
      const db = asGroupDb(client);
      await db
        .from("telegram_groups")
        .update({
          title: normalizeTelegramGroupTitle(input.title),
          updated_at: now,
        })
        .eq("chat_id", input.chatId);
      return loadTelegramGroup(input.chatId, client);
    }

    const db = asGroupDb(client);
    const { error } = await db.from("telegram_groups").upsert(
      {
        chat_id: input.chatId,
        title: normalizeTelegramGroupTitle(input.title),
        owner_user_id: input.ownerUserId,
        owner_telegram_user_id: input.ownerTelegramUserId,
        is_active: true,
        updated_at: now,
      },
      { onConflict: "chat_id" },
    );
    if (error) return null;
    return loadTelegramGroup(input.chatId, client);
  } catch {
    return null;
  }
}

export async function updateTelegramGroup(
  chatId: string,
  patch: { is_active?: boolean; min_trade_usd?: number },
  client: unknown = supabaseAdmin,
): Promise<boolean> {
  if (!isTelegramGroupChatId(chatId)) return false;
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (typeof patch.is_active === "boolean") row["is_active"] = patch.is_active;
  if (typeof patch.min_trade_usd === "number" && Number.isFinite(patch.min_trade_usd)) {
    row["min_trade_usd"] = Math.max(
      TELEGRAM_GROUP_MIN_TRADE_USD,
      Math.min(TELEGRAM_GROUP_MAX_TRADE_USD, Math.floor(patch.min_trade_usd)),
    );
  }
  try {
    const db = asGroupDb(client);
    const { error } = await db.from("telegram_groups").update(row).eq("chat_id", chatId);
    return !error;
  } catch {
    return false;
  }
}

export async function deactivateTelegramGroup(
  chatId: string,
  client: unknown = supabaseAdmin,
): Promise<boolean> {
  return updateTelegramGroup(chatId, { is_active: false }, client);
}

export async function loadActiveGroupsForOwner(
  ownerUserId: string,
  client: unknown = supabaseAdmin,
): Promise<TelegramGroupRow[]> {
  try {
    const db = asGroupDb(client);
    const { data, error } = await db
      .from("telegram_groups")
      .select("chat_id, title, owner_user_id, owner_telegram_user_id, is_active, min_trade_usd")
      .eq("owner_user_id", ownerUserId);
    if (error || !Array.isArray(data)) return [];
    return (data as TelegramGroupRow[])
      .filter((row) => row.is_active === true)
      .slice(0, MAX_MIRROR_GROUPS_PER_ALERT);
  } catch {
    return [];
  }
}

export async function loadTelegramGroupPlanSummary(
  ownerUserId: string,
): Promise<TelegramGroupPlanSummary> {
  try {
    const [countResult, access] = await Promise.all([
      supabaseAdmin
        .from("tracked_wallets")
        .select("id", { count: "exact", head: true })
        .eq("user_id", ownerUserId),
      resolveUserPlanAccess(ownerUserId),
    ]);
    return {
      planLabel: planLabelFor(access.planId),
      walletCount: countResult.count ?? 0,
      walletLimit: access.walletLimit,
    };
  } catch {
    // Group status must still render when the ledger is briefly unavailable.
    return { planLabel: "Free", walletCount: 0, walletLimit: 5 };
  }
}

// ---------------------------------------------------------------------------
// Telegram admin proof
// ---------------------------------------------------------------------------

const adminCache = new Map<string, { allowed: boolean; expiresAt: number }>();

export function _resetTelegramGroupAdminCache(): void {
  adminCache.clear();
}

async function callBotApi(
  botToken: string,
  method: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<unknown> {
  try {
    const response = await fetchImpl(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { ok?: boolean; result?: unknown } | null;
    return data?.ok ? data.result : null;
  } catch {
    return null;
  }
}

/**
 * Proves the sender currently holds admin rights in the group. A network or API
 * failure returns false: without Telegram's answer, the bot must not grant
 * configuration power. The registered owner is allowed separately.
 */
export async function isTelegramGroupAdmin(input: {
  botToken: string | null | undefined;
  chatId: string;
  telegramUserId: string | null | undefined;
  fetchImpl?: typeof fetch;
  now?: number;
}): Promise<boolean> {
  const botToken = input.botToken?.trim();
  const userId = input.telegramUserId?.trim();
  if (!botToken || !userId || !isTelegramGroupChatId(input.chatId)) return false;

  const cacheKey = `${input.chatId}:${userId}`;
  const now = input.now ?? Date.now();
  const cached = adminCache.get(cacheKey);
  if (cached && cached.expiresAt > now) return cached.allowed;

  const result = await callBotApi(
    botToken,
    "getChatMember",
    { chat_id: input.chatId, user_id: Number(userId) },
    input.fetchImpl ?? fetch,
  );
  const status = (result as { status?: unknown } | null)?.status;
  const allowed = status === "creator" || status === "administrator";
  adminCache.set(cacheKey, { allowed, expiresAt: now + TELEGRAM_GROUP_ADMIN_CACHE_MS });
  return allowed;
}

export async function canManageTelegramGroup(input: {
  group: TelegramGroupRow;
  telegramUserId: string | null | undefined;
  botToken: string | null | undefined;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  const userId = input.telegramUserId?.trim();
  if (!userId) return false;
  if (userId === input.group.owner_telegram_user_id) return true;
  return isTelegramGroupAdmin({
    botToken: input.botToken,
    chatId: input.group.chat_id,
    telegramUserId: userId,
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
  });
}

// ---------------------------------------------------------------------------
// Group-safe alert mirroring
// ---------------------------------------------------------------------------

type GroupMarkupButton =
  { text: string; url: string } | { text: string; copy_text: { text: string } };
type GroupMarkup = { inline_keyboard: GroupMarkupButton[][] };

/**
 * Removes every callback button before an alert is mirrored into a group. A
 * group member tapping "Mute Token" or "Min $500+" must never mutate the
 * owner's private alert settings.
 */
export function sanitizeGroupReplyMarkup(markup: unknown): GroupMarkup | undefined {
  if (!markup || typeof markup !== "object") return undefined;
  const rows = (markup as { inline_keyboard?: unknown }).inline_keyboard;
  if (!Array.isArray(rows)) return undefined;

  const safeRows: GroupMarkupButton[][] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const safeRow: GroupMarkupButton[] = [];
    for (const button of row) {
      if (!button || typeof button !== "object") continue;
      const text = (button as { text?: unknown }).text;
      if (typeof text !== "string" || !text.trim()) continue;
      const url = (button as { url?: unknown }).url;
      const copy = (button as { copy_text?: { text?: unknown } }).copy_text;
      if (typeof url === "string" && /^https:\/\//.test(url)) {
        safeRow.push({ text: text.slice(0, 64), url });
      } else if (copy && typeof copy.text === "string" && copy.text.trim()) {
        safeRow.push({ text: text.slice(0, 64), copy_text: { text: copy.text.slice(0, 256) } });
      }
    }
    if (safeRow.length > 0) safeRows.push(safeRow);
  }
  return safeRows.length > 0 ? { inline_keyboard: safeRows } : undefined;
}

export async function mirrorTelegramAlertToGroups(input: {
  userId: string;
  text: string;
  valueUsd?: number | null;
  replyMarkup?: unknown;
  /** `"HTML"` for the live-stream formatter; omitted for plain-text outbox copy. */
  parseMode?: "HTML" | null;
  botToken?: string | null;
  fetchImpl?: typeof fetch;
  client?: unknown;
}): Promise<{ sent: number; skipped: number }> {
  const botToken = input.botToken?.trim() || process.env["TELEGRAM_BOT_TOKEN"]?.trim();
  if (!botToken || !input.userId || !input.text) return { sent: 0, skipped: 0 };

  const groups = await loadActiveGroupsForOwner(input.userId, input.client ?? supabaseAdmin);
  if (groups.length === 0) return { sent: 0, skipped: 0 };

  const replyMarkup = sanitizeGroupReplyMarkup(input.replyMarkup);
  const valueUsd =
    typeof input.valueUsd === "number" && Number.isFinite(input.valueUsd) && input.valueUsd > 0
      ? input.valueUsd
      : null;

  let sent = 0;
  let skipped = 0;
  for (const group of groups) {
    const floor = Number.isFinite(group.min_trade_usd) ? Math.max(0, group.min_trade_usd) : 0;
    if (floor > 0 && (valueUsd === null || valueUsd < floor)) {
      skipped += 1;
      continue;
    }
    const options: TelegramSendOptions = {
      disable_web_page_preview: true,
      ...(input.parseMode === "HTML" ? { parse_mode: "HTML" } : {}),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    };
    const result = await sendTelegramMessage(
      input.text,
      { botToken, chatId: group.chat_id, timeoutMs: 8000 },
      input.fetchImpl ?? fetch,
      options,
    );
    if (result.ok) sent += 1;
    else skipped += 1;
  }
  return { sent, skipped };
}

// ---------------------------------------------------------------------------
// Update orchestration
// ---------------------------------------------------------------------------

async function sendGroupMessage(
  text: string,
  chatId: string,
  botToken: string | null,
  fetchImpl?: typeof fetch,
): Promise<void> {
  if (!botToken) return;
  await sendTelegramMessage(text, { botToken, chatId, timeoutMs: 8000 }, fetchImpl ?? fetch, {
    parse_mode: "HTML",
    disable_web_page_preview: true,
  });
}

/**
 * Handles a group/supergroup membership change for the bot itself. Returns true
 * when the update was consumed. Registration is denied unless the actor is a
 * current Telegram admin; the bot never joins a group "silently" as a feed.
 */
export async function handleTelegramGroupMembershipChange(input: {
  chatId: string | null;
  chatType: string | null;
  chatTitle: string | null;
  fromId: string | null;
  botMembershipStatus: string | null;
  botToken: string | null;
  botUsername?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  if (!isTelegramGroupChatId(input.chatId) || !isTelegramGroupChatType(input.chatType)) {
    return false;
  }
  const status = input.botMembershipStatus;
  if (status === "left" || status === "kicked") {
    await deactivateTelegramGroup(input.chatId);
    return true;
  }
  if (status !== "member" && status !== "administrator") return true;

  const allowed = await isTelegramGroupAdmin({
    botToken: input.botToken,
    chatId: input.chatId,
    telegramUserId: input.fromId,
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
  });
  if (!allowed || !input.fromId) {
    await sendGroupMessage(
      "🔒 <b>An admin must add CADELYT</b>\n\nAsk a group admin to add the bot, then send /start.",
      input.chatId,
      input.botToken,
      input.fetchImpl,
    );
    return true;
  }

  const account = await ensureTelegramUser(input.fromId, supabaseAdmin);
  if (!account.ok) {
    await sendGroupMessage(
      "⚠️ Could not create the CADELYT account for this group. Please try again.",
      input.chatId,
      input.botToken,
      input.fetchImpl,
    );
    return true;
  }

  const group = await registerTelegramGroup({
    chatId: input.chatId,
    title: input.chatTitle,
    ownerUserId: account.userId,
    ownerTelegramUserId: input.fromId,
  });
  if (!group) {
    await sendGroupMessage(
      "⚠️ Could not register this group. Please try again.",
      input.chatId,
      input.botToken,
      input.fetchImpl,
    );
    return true;
  }

  // The group may already belong to a different account (ownership hijack
  // guard). Advertise the plan that actually powers the feed.
  const summary = await loadTelegramGroupPlanSummary(group.owner_user_id);
  await sendGroupMessage(
    formatTelegramGroupWelcome({
      title: group.title ?? input.chatTitle ?? "Telegram group",
      planLabel: summary.planLabel,
      walletCount: summary.walletCount,
      walletLimit: summary.walletLimit,
      minTradeUsd: group.min_trade_usd,
      botUsername: input.botUsername ?? null,
    }),
    input.chatId,
    input.botToken,
    input.fetchImpl,
  );
  return true;
}

type GroupHandlerDeps = {
  chatId: string;
  chatType: string | null;
  chatTitle: string | null;
  fromId: string | null;
  botToken: string | null;
  botUsername?: string | null;
  fetchImpl?: typeof fetch;
  client?: unknown;
};

/**
 * Consumes group-specific messages and callbacks. Returns a 200 Response when
 * handled, or null so the private-chat flow can continue.
 */
export async function handleTelegramGroupUpdate(
  parsed: TelegramActionUpdate,
  deps: GroupHandlerDeps,
): Promise<Response | null> {
  if (!isTelegramGroupChatId(deps.chatId)) return null;
  if (deps.chatType !== null && !isTelegramGroupChatType(deps.chatType)) return null;

  const handled = (action: string) =>
    new Response(JSON.stringify({ ok: true, action }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  const reply = (text: string) =>
    sendGroupMessage(text, deps.chatId, deps.botToken, deps.fetchImpl);

  // Alert action buttons are stripped from group mirrors, but a forwarded
  // message could still carry them. Never let a tap change the owner's config.
  if (parsed.kind === "callback_mute" || parsed.kind === "callback_min") {
    if (deps.botToken) {
      await answerTelegramCallbackQuery(parsed.callbackQueryId, deps.botToken, {
        text: "Group members cannot change the owner's alert settings.",
        showAlert: true,
      });
    }
    return handled(parsed.kind);
  }

  if (parsed.kind === "callback_menu" || parsed.kind === "callback_filter") {
    if (deps.botToken) {
      await answerTelegramCallbackQuery(parsed.callbackQueryId, deps.botToken, {
        text: "Use /group to see the group feed settings.",
      });
    }
    if (parsed.kind === "callback_menu" && parsed.action === "upgrade") {
      await reply(
        "💎 <b>Upgrade CADELYT</b>\n\nOpen a private chat with the bot and tap Upgrade Plan to keep your own wallet list and billing separate from this group.",
      );
    }
    return handled(parsed.kind);
  }

  if (parsed.kind === "paste_wallet") {
    await reply(
      "👥 <b>Wallets are added by the group admin</b>\n\nOpen a private chat with the bot to track your own wallets without sharing them with the group.",
    );
    return handled("group_paste_wallet");
  }

  if (parsed.kind === "group_command") {
    const group = await loadTelegramGroup(deps.chatId, deps.client ?? supabaseAdmin);
    if (!group) {
      await reply(formatTelegramGroupNotLinked());
      return handled("group_not_linked");
    }
    const canManage = await canManageTelegramGroup({
      group,
      telegramUserId: deps.fromId,
      botToken: deps.botToken,
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    });

    if (parsed.action !== "status") {
      if (!canManage) {
        await reply(formatTelegramGroupDenied());
        return handled("group_denied");
      }
      const patch =
        parsed.action === "min"
          ? { min_trade_usd: parsed.minTradeUsd ?? 0 }
          : { is_active: parsed.action === "on" };
      const saved = await updateTelegramGroup(group.chat_id, patch, deps.client ?? supabaseAdmin);
      if (!saved) {
        await reply("⚠️ Could not save that group setting. Please try again.");
        return handled("group_update_failed");
      }
    }

    const fresh =
      parsed.action === "status"
        ? group
        : ((await loadTelegramGroup(deps.chatId, deps.client ?? supabaseAdmin)) ?? group);
    const summary = await loadTelegramGroupPlanSummary(fresh.owner_user_id);
    await reply(
      formatTelegramGroupStatus({
        title: fresh.title ?? deps.chatTitle ?? "Telegram group",
        planLabel: summary.planLabel,
        walletCount: summary.walletCount,
        walletLimit: summary.walletLimit,
        minTradeUsd: fresh.min_trade_usd,
        isActive: fresh.is_active,
        canManage,
      }),
    );
    return handled(`group_${parsed.action}`);
  }

  if (parsed.kind === "command") {
    if (parsed.command === "/start" || parsed.command === "/menu") {
      // Fallback registration for groups where the bot was added before the
      // membership handler could see it (or updates were missed).
      const allowed = await isTelegramGroupAdmin({
        botToken: deps.botToken,
        chatId: deps.chatId,
        telegramUserId: deps.fromId,
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      });
      if (!allowed || !deps.fromId) {
        await reply(formatTelegramGroupDenied());
        return handled("group_start_denied");
      }
      const account = await ensureTelegramUser(deps.fromId, supabaseAdmin);
      if (!account.ok) {
        await reply("⚠️ Could not create the CADELYT account for this group.");
        return handled("group_start_failed");
      }
      const group = await registerTelegramGroup({
        chatId: deps.chatId,
        title: deps.chatTitle,
        ownerUserId: account.userId,
        ownerTelegramUserId: deps.fromId,
      });
      if (!group) {
        await reply("⚠️ Could not register this group. Please try again.");
        return handled("group_register_failed");
      }
      const summary = await loadTelegramGroupPlanSummary(group.owner_user_id);
      await reply(
        formatTelegramGroupWelcome({
          title: group.title ?? deps.chatTitle ?? "Telegram group",
          planLabel: summary.planLabel,
          walletCount: summary.walletCount,
          walletLimit: summary.walletLimit,
          minTradeUsd: group.min_trade_usd,
          botUsername: deps.botUsername ?? null,
        }),
      );
      return handled("group_registered");
    }

    if (parsed.command === "/wallets" || parsed.command === "/status") {
      const group = await loadTelegramGroup(deps.chatId, deps.client ?? supabaseAdmin);
      if (!group) {
        await reply(formatTelegramGroupNotLinked());
        return handled("group_not_linked");
      }
      const canManage = await canManageTelegramGroup({
        group,
        telegramUserId: deps.fromId,
        botToken: deps.botToken,
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      });
      const summary = await loadTelegramGroupPlanSummary(group.owner_user_id);
      await reply(
        formatTelegramGroupStatus({
          title: group.title ?? deps.chatTitle ?? "Telegram group",
          planLabel: summary.planLabel,
          walletCount: summary.walletCount,
          walletLimit: summary.walletLimit,
          minTradeUsd: group.min_trade_usd,
          isActive: group.is_active,
          canManage,
        }),
      );
      return handled("group_status");
    }

    if (parsed.command === "/help") {
      await reply(
        "🛰 <b>CADELYT in this group</b>\n\n/group — group feed settings\n/status — live status\n/help — this guide\n\nWallets and billing are managed in a private chat with the bot; group members cannot change the owner's settings.",
      );
      return handled("group_help");
    }
  }

  return null;
}
