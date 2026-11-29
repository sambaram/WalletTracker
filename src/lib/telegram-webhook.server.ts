/**
 * Telegram Webhook HTTP Request Handler.
 *
 * Implements:
 * 1. Webhook Secret verification (fail closed if secret missing or header mismatch).
 * 2. Parses incoming updates using `parseTelegramLinkUpdate`.
 * 3. Consumes token and binds verified user via `consumeAndLinkTelegramChat`.
 * 4. Idempotent response: returns 200 OK to Telegram for ignored, processed, or replayed events
 *    to prevent infinite retry storms from Telegram webhook dispatcher.
 * 5. Returns 401 Unauthorized only on authentication failures (invalid secret).
 */

import {
  extractTelegramUpdateContext,
  parseTelegramActionUpdate,
  verifyWebhookSecret,
} from "./telegram-link-webhook";
import {
  handleTelegramGroupMembershipChange,
  handleTelegramGroupUpdate,
  isTelegramGroupChatType,
} from "./telegram-groups.server";
import {
  createTelegramCheckoutSession,
  formatTelegramCheckoutExpired,
  formatTelegramCheckoutMessage,
  formatTelegramCheckoutPaid,
  formatUsdcBaseUnits,
  verifyTelegramCheckout,
} from "./telegram-checkout.server";
import {
  consumeAndLinkTelegramChat,
  createSupabaseTelegramDb,
  type TelegramLinkingDb,
} from "./telegram-link.server";
import {
  answerTelegramCallbackQuery,
  sendTelegramMessage,
  type TelegramConfig,
  type TelegramInlineKeyboardMarkup,
} from "./telegram.server";
import { formatTelegramAirdropPoints, type TelegramAirdropActivity } from "./telegram-points";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  addTelegramTrackedWallet,
  buildTelegramLoginUrl,
  createTelegramLoginToken,
  ensureTelegramUser,
} from "./telegram-identity.server";
import {
  TELEGRAM_MENU_CALLBACKS,
  buildTelegramMainMenuKeyboard,
  formatTelegramAddWalletPrompt,
  formatTelegramUpgradeMessage,
  formatTelegramWebLoginMessage,
  formatTelegramWelcomeMessage,
  type TelegramMenuKeyboard,
} from "./telegram-menu";
import {
  executeLoadTelegramAlertPreferences,
  executeUpdateTelegramAlertPreferences,
} from "./telegram-settings.functions";
import { resolveEffectiveAlertFilters } from "./alert-noise";
import {
  buildMainKeyboard,
  buildUpgradeKeyboard,
  formatMainScreen,
  formatUpgradeScreen,
} from "./telegram-ux";
import { resolveUserPlanAccess } from "./plan-entitlement.server";

type TelegramCallbackDb = {
  from(table: "telegram_links"): {
    select(columns: "user_id"): {
      eq(
        column: "chat_id",
        value: string,
      ): {
        maybeSingle(): Promise<{ data: { user_id?: string } | null }>;
      };
    };
  };
};

type TelegramPointsDb = {
  from(table: "telegram_links"): {
    select(columns: "user_id"): {
      eq(
        column: "chat_id",
        value: string,
      ): {
        maybeSingle(): Promise<{ data: { user_id?: string } | null; error: unknown }>;
      };
    };
  };
  from(table: "tracked_wallets" | "wallet_activity"): {
    select(
      columns: "id",
      options: { count: "exact"; head: true },
    ): {
      eq(column: "user_id", value: string): PromiseLike<{ count: number | null; error: unknown }>;
    };
  };
};

export async function resolveTelegramAirdropActivity(
  chatId: string,
  db: TelegramPointsDb,
): Promise<
  | { ok: true; linked: boolean; activity: TelegramAirdropActivity }
  | { ok: false; error: "points_unavailable" }
> {
  try {
    const linkResult = await db
      .from("telegram_links")
      .select("user_id")
      .eq("chat_id", chatId)
      .maybeSingle();
    if (linkResult.error) return { ok: false, error: "points_unavailable" };
    if (!linkResult.data?.user_id) {
      return {
        ok: true,
        linked: false,
        activity: { trackedWallets: 0, activityEvents: 0 },
      };
    }

    const userId = linkResult.data.user_id;
    const [wallets, activity] = await Promise.all([
      db.from("tracked_wallets").select("id", { count: "exact", head: true }).eq("user_id", userId),
      db.from("wallet_activity").select("id", { count: "exact", head: true }).eq("user_id", userId),
    ]);
    if (wallets.error || activity.error) {
      return { ok: false, error: "points_unavailable" };
    }

    return {
      ok: true,
      linked: true,
      activity: {
        trackedWallets: wallets.count ?? 0,
        activityEvents: activity.count ?? 0,
      },
    };
  } catch {
    return { ok: false, error: "points_unavailable" };
  }
}

export type TelegramAlertCallbackAction =
  { kind: "mute"; tokenMint: string } | { kind: "min"; minTradeUsd: number; walletAddress: string };

type AlertCallbackWriteClient = {
  from: (table: "telegram_token_mutes" | "telegram_wallet_alert_overrides") => {
    upsert: (
      row: Record<string, unknown>,
      options: { onConflict: string },
    ) => PromiseLike<{ error: unknown }>;
  };
};

const TOKEN_MUTE_DURATION_MS = 24 * 60 * 60 * 1000;

/**
 * Persists one inline-button action for the linked chat owner.
 *
 * The two shortcuts are deliberately narrow: a 24h token mute and a per-wallet
 * minimum of $500. Amounts and mints are already validated by the update
 * parser; this function only bounds and stores them.
 */
export async function executeTelegramAlertCallback(input: {
  userId: string;
  action: TelegramAlertCallbackAction;
  client: unknown;
  now?: Date;
}): Promise<{ ok: boolean; message: string }> {
  const userId = typeof input.userId === "string" ? input.userId.trim() : "";
  if (!userId) {
    return { ok: false, message: "Link your CADELYT account first." };
  }

  const now = input.now ?? new Date();
  try {
    const db = input.client as AlertCallbackWriteClient;

    if (input.action.kind === "mute") {
      const tokenMint = input.action.tokenMint.trim();
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(tokenMint)) {
        return { ok: false, message: "That token address is not valid." };
      }
      const mutedUntil = new Date(now.getTime() + TOKEN_MUTE_DURATION_MS).toISOString();
      const { error } = await db.from("telegram_token_mutes").upsert(
        {
          user_id: userId,
          token_mint: tokenMint,
          muted_until: mutedUntil,
        },
        { onConflict: "user_id,token_mint" },
      );
      if (error) {
        return { ok: false, message: "Could not save that mute. Please try again." };
      }
      return {
        ok: true,
        message: `🔕 Muted ${tokenMint.slice(0, 4)}…${tokenMint.slice(-4)} for 24h.`,
      };
    }

    const minTradeUsd = Number(input.action.minTradeUsd);
    const walletAddress = input.action.walletAddress.trim();
    if (!Number.isFinite(minTradeUsd) || minTradeUsd < 50 || minTradeUsd > 5_000) {
      return { ok: false, message: "That minimum is outside the allowed range." };
    }
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(walletAddress)) {
      return { ok: false, message: "That wallet address is not valid." };
    }

    const { error } = await db.from("telegram_wallet_alert_overrides").upsert(
      {
        user_id: userId,
        wallet_address: walletAddress,
        min_trade_usd: minTradeUsd,
        updated_at: now.toISOString(),
      },
      { onConflict: "user_id,wallet_address" },
    );
    if (error) {
      return { ok: false, message: "Could not save that filter. Please try again." };
    }
    return {
      ok: true,
      message: `💵 ${walletAddress.slice(0, 4)}…${walletAddress.slice(-4)} now alerts at ≥ $${Math.round(minTradeUsd)}.`,
    };
  } catch {
    return { ok: false, message: "Could not save that filter. Please try again." };
  }
}
/** Base58 Solana address: 32–44 characters, same bound used by the alert buttons. */
const TELEGRAM_CONTROL_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Upper bound on rendered control rows so the hub stays one screen long. */
const MAX_CONTROL_ROWS = 8;

type AlertControlsReadClient = {
  from: (table: "telegram_token_mutes" | "telegram_wallet_alert_overrides") => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: unknown,
      ) => {
        gt: (
          column: string,
          value: unknown,
        ) => PromiseLike<{ data?: Array<Record<string, unknown>> | null; error?: unknown }>;
        order: (
          column: string,
          options: { ascending: boolean },
        ) => PromiseLike<{ data?: Array<Record<string, unknown>> | null; error?: unknown }>;
      };
    };
    delete: () => {
      eq: (
        column: string,
        value: unknown,
      ) => {
        eq: (column: string, value: unknown) => PromiseLike<{ error?: unknown }>;
      };
    };
  };
};

export type TelegramAlertControls = {
  mutes: Array<{ tokenMint: string; mutedUntil: string }>;
  overrides: Array<{ walletAddress: string; minTradeUsd: number }>;
};

export function emptyTelegramAlertControls(): TelegramAlertControls {
  return { mutes: [], overrides: [] };
}

function shortControlId(value: string): string {
  return value.length > 10 ? `${value.slice(0, 4)}…${value.slice(-4)}` : value;
}

/** `2026-11-30T12:00:00.000Z` → `2026-11-30 12:00 UTC`. */
function formatControlExpiry(value: string): string | null {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return `${parsed.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/**
 * Reads the two per-user overrides the alert quick actions can create, so the
 * settings hub can list them and offer an undo. Every failure degrades to an
 * empty list: the hub must never break alert delivery or the webhook.
 */
export async function loadTelegramAlertControls(
  client: unknown,
  userId: string,
  now: Date = new Date(),
): Promise<TelegramAlertControls> {
  const cleanUser = typeof userId === "string" ? userId.trim() : "";
  if (!cleanUser) return emptyTelegramAlertControls();

  try {
    const db = client as AlertControlsReadClient;
    const [muteResult, overrideResult] = await Promise.all([
      db
        .from("telegram_token_mutes")
        .select("token_mint, muted_until")
        .eq("user_id", cleanUser)
        .gt("muted_until", now.toISOString()),
      db
        .from("telegram_wallet_alert_overrides")
        .select("wallet_address, min_trade_usd")
        .eq("user_id", cleanUser)
        .order("updated_at", { ascending: false }),
    ]);

    const mutes: TelegramAlertControls["mutes"] = [];
    if (!muteResult.error && Array.isArray(muteResult.data)) {
      for (const row of muteResult.data) {
        const tokenMint = typeof row["token_mint"] === "string" ? row["token_mint"].trim() : "";
        if (!TELEGRAM_CONTROL_ADDRESS_RE.test(tokenMint)) continue;
        const mutedUntil = typeof row["muted_until"] === "string" ? row["muted_until"].trim() : "";
        mutes.push({ tokenMint, mutedUntil });
        if (mutes.length >= MAX_CONTROL_ROWS) break;
      }
    }

    const overrides: TelegramAlertControls["overrides"] = [];
    if (!overrideResult.error && Array.isArray(overrideResult.data)) {
      for (const row of overrideResult.data) {
        const walletAddress =
          typeof row["wallet_address"] === "string" ? row["wallet_address"].trim() : "";
        const rawMin = row["min_trade_usd"];
        const minTradeUsd =
          typeof rawMin === "number" ? rawMin : typeof rawMin === "string" ? Number(rawMin) : NaN;
        if (!TELEGRAM_CONTROL_ADDRESS_RE.test(walletAddress)) continue;
        if (!Number.isFinite(minTradeUsd) || minTradeUsd <= 0) continue;
        overrides.push({ walletAddress, minTradeUsd: Math.round(minTradeUsd) });
        if (overrides.length >= MAX_CONTROL_ROWS) break;
      }
    }

    return { mutes, overrides };
  } catch {
    return emptyTelegramAlertControls();
  }
}

/** Removes the 24h mute for one token; the next alert for it is delivered again. */
export async function executeTelegramUnmuteToken(input: {
  userId: string;
  tokenMint: string;
  client: unknown;
}): Promise<{ ok: boolean; message: string }> {
  const userId = typeof input.userId === "string" ? input.userId.trim() : "";
  if (!userId) {
    return { ok: false, message: "Link your CADELYT account first." };
  }
  const tokenMint = typeof input.tokenMint === "string" ? input.tokenMint.trim() : "";
  if (!TELEGRAM_CONTROL_ADDRESS_RE.test(tokenMint)) {
    return { ok: false, message: "That token address is not valid." };
  }

  try {
    const db = input.client as AlertControlsReadClient;
    const { error } = await db
      .from("telegram_token_mutes")
      .delete()
      .eq("user_id", userId)
      .eq("token_mint", tokenMint);
    if (error) {
      return { ok: false, message: "Could not remove that mute. Please try again." };
    }
    return { ok: true, message: `🔔 Unmuted ${shortControlId(tokenMint)}. Alerts resume now.` };
  } catch {
    return { ok: false, message: "Could not remove that mute. Please try again." };
  }
}

/** Clears one wallet's one-tap minimum so the account default applies again. */
export async function executeTelegramClearWalletMin(input: {
  userId: string;
  walletAddress: string;
  client: unknown;
}): Promise<{ ok: boolean; message: string }> {
  const userId = typeof input.userId === "string" ? input.userId.trim() : "";
  if (!userId) {
    return { ok: false, message: "Link your CADELYT account first." };
  }
  const walletAddress = typeof input.walletAddress === "string" ? input.walletAddress.trim() : "";
  if (!TELEGRAM_CONTROL_ADDRESS_RE.test(walletAddress)) {
    return { ok: false, message: "That wallet address is not valid." };
  }

  try {
    const db = input.client as AlertControlsReadClient;
    const { error } = await db
      .from("telegram_wallet_alert_overrides")
      .delete()
      .eq("user_id", userId)
      .eq("wallet_address", walletAddress);
    if (error) {
      return { ok: false, message: "Could not reset that filter. Please try again." };
    }
    return {
      ok: true,
      message: `↩️ ${shortControlId(walletAddress)} uses your account minimum again.`,
    };
  } catch {
    return { ok: false, message: "Could not reset that filter. Please try again." };
  }
}

/** `/settings` and the `menu:settings` callback render this hub. */
export function formatTelegramSettingsMessage(
  controls: TelegramAlertControls,
  options: { filterSummary?: string | null } = {},
): string {
  const lines = ["🛠 <b>Alert settings</b>", ""];

  if (controls.mutes.length === 0) {
    lines.push("<b>Muted tokens:</b> none");
  } else {
    lines.push(`<b>Muted tokens:</b> ${controls.mutes.length} (24h)`);
    for (const mute of controls.mutes) {
      const expiry = formatControlExpiry(mute.mutedUntil);
      lines.push(
        `• <code>${shortControlId(mute.tokenMint)}</code>${expiry ? ` until ${expiry}` : ""}`,
      );
    }
  }

  lines.push("");
  if (controls.overrides.length === 0) {
    lines.push("<b>Per-wallet minimums:</b> none");
  } else {
    lines.push(`<b>Per-wallet minimums:</b> ${controls.overrides.length}`);
    for (const override of controls.overrides) {
      lines.push(
        `• <code>${shortControlId(override.walletAddress)}</code> — ≥ $${override.minTradeUsd}`,
      );
    }
  }

  lines.push("", "Tap a button to undo. Account presets: /filters · Menu: /menu.");

  // Deep filters (min trade, direction, market-cap band, confluence-only, DCA
  // and conviction gates) live in the same message so a user never has to guess
  // that they exist on the web dashboard.
  const filterSummary = typeof options.filterSummary === "string" ? options.filterSummary.trim() : "";
  if (filterSummary) {
    lines.push("", filterSummary);
  }
  return lines.join("\n");
}

export function buildTelegramSettingsKeyboard(
  controls: TelegramAlertControls,
): TelegramMenuKeyboard {
  const rows: TelegramMenuKeyboard["inline_keyboard"] = [];
  for (const mute of controls.mutes) {
    rows.push([
      {
        text: `🔔 Unmute ${shortControlId(mute.tokenMint)}`,
        callback_data: `unmute:${mute.tokenMint}`,
      },
    ]);
  }
  for (const override of controls.overrides) {
    rows.push([
      {
        text: `↩️ Reset min ${shortControlId(override.walletAddress)}`,
        callback_data: `reset:${override.walletAddress}`,
      },
    ]);
  }
  rows.push([{ text: "⚙️ Alert filters", callback_data: TELEGRAM_MENU_CALLBACKS.filters }]);
  rows.push([{ text: "⬅️ Menu", callback_data: TELEGRAM_MENU_CALLBACKS.home }]);
  return { inline_keyboard: rows };
}

export function formatTelegramHelpMessage(): string {
  return [
    "<b>CADELYT Wallet Intelligence &amp; Security</b>",
    "",
    "Track wallet activity, isolate noise, and review AML/scam signals.",
    "",
    "Send a wallet address (optional name) to start tracking instantly:",
    "<code>7xKX…9pL Cá voi 1</code>",
    "",
    "<b>Available commands:</b>",
    "/start - Create your free account and open the menu",
    "/menu - Open the wallet management menu",
    "/wallets - List monitored wallets and sync state",
    "/settings - Manage token mutes and per-wallet minimums",
    "/watch &lt;wallet_address&gt; - Follow a wallet (e.g. a burner from an alert)",
    "/remove &lt;wallet_address&gt; - Stop tracking a wallet",
    "/link &lt;wallet_address&gt; - Add a wallet / activate alerts",
    "/status - Check tracking, noise-filter, and security status",
    "/stats - View monitored activity statistics",
    "/referral - View your referral link",
    "/help - Show this guide",
    "",
    "Alert buttons: Solscan / DexScreener · Copy CA · Mute Token 24h · Min $500+.",
    "Group mode: add the bot to a group and an admin can share this account's alert feed with everyone — /group shows the controls.",
  ].join("\n");
}

export function formatTelegramStatusMessage(input: {
  linked: boolean;
  activeWallets?: number | undefined;
  pausedWallets?: number | undefined;
}): string {
  const lines = [
    "<b>CADELYT Wallet Intelligence &amp; Security</b>",
    "",
    "<b>System status:</b> Operational",
    `<b>Telegram tracking:</b> ${input.linked ? "Linked and receiving alerts" : "Not linked"}`,
  ];
  if (input.linked && typeof input.activeWallets === "number") {
    const paused = input.pausedWallets ?? 0;
    lines.push(`<b>Monitored wallets:</b> ${input.activeWallets} active · ${paused} paused`);
  }
  lines.push(
    "<b>Zero-Noise filter:</b> Enabled",
    "<b>AML / Scam screening:</b> Enabled",
    "<b>Forensics controls:</b> Read-only",
    "",
    input.linked
      ? "Your alerts are active. Use /wallets to list targets or /help to review commands."
      : "Connect in Settings at https://cadelyt.com/dashboard or use /link &lt;wallet_address&gt;.",
  );
  return lines.join("\n");
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function resolveTelegramLinkedStatus(
  chatId: string,
  db: TelegramCallbackDb,
): Promise<boolean> {
  try {
    const { data } = await db
      .from("telegram_links")
      .select("user_id")
      .eq("chat_id", chatId)
      .maybeSingle();
    return Boolean(data?.user_id);
  } catch {
    return false;
  }
}

export type TelegramWalletSummary = {
  walletCount: number;
  walletLimit: number;
  planId: string;
};

export type TelegramWalletRow = {
  address: string;
  label: string | null;
  is_paused: boolean;
};

/** Counts the user's wallets and resolves the plan cap from the same catalogue. */
export async function loadTelegramWalletSummary(userId: string): Promise<TelegramWalletSummary> {
  const [countResult, access] = await Promise.all([
    supabaseAdmin
      .from("tracked_wallets")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId),
    resolveUserPlanAccess(userId),
  ]);
  return {
    walletCount: countResult.count ?? 0,
    walletLimit: access.walletLimit,
    planId: access.planId,
  };
}

export async function loadTelegramWalletRows(userId: string): Promise<TelegramWalletRow[]> {
  const { data } = await supabaseAdmin
    .from("tracked_wallets")
    .select("address, label, is_paused")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(25);
  return Array.isArray(data) ? (data as TelegramWalletRow[]) : [];
}

/** Plain HTML list shared by `/wallets` and the `My Wallets` menu button. */
export function formatTelegramWalletListText(
  rows: readonly TelegramWalletRow[],
  summary: TelegramWalletSummary,
): string {
  const lines = [`<b>Monitored Wallets (${summary.walletCount}/${summary.walletLimit})</b>`, ""];
  if (rows.length === 0) {
    lines.push(
      "No wallets yet.",
      "",
      "Send a Solana address here (optional name) to start tracking.",
    );
    return lines.join("\n");
  }

  rows.forEach((wallet, index) => {
    const name = wallet.label ? escapeHtml(wallet.label) : "Target Wallet";
    const badge = wallet.is_paused ? "⏸ Paused" : "🟢 Active";
    // Full address on its own line: a truncated 4…4 string cannot be verified
    // or copied, and <code> makes it tap-to-copy in every Telegram client.
    lines.push(
      `${index + 1}. <b>${name}</b> — ${badge}\n<code>${escapeHtml(wallet.address)}</code>`,
    );
  });
  if (summary.walletCount > rows.length) {
    lines.push("", `+${summary.walletCount - rows.length} more on the web dashboard.`);
  }
  return lines.join("\n");
}

export async function loadTelegramMenuState(userId: string): Promise<{
  summary: TelegramWalletSummary;
  keyboard: TelegramMenuKeyboard;
}> {
  const summary = await loadTelegramWalletSummary(userId);
  return {
    summary,
    keyboard: buildTelegramMainMenuKeyboard({
      walletCount: summary.walletCount,
      walletLimit: summary.walletLimit,
    }),
  };
}

export async function createTelegramOneTapLoginUrl(
  userId: string,
  nextPath?: unknown,
): Promise<string | null> {
  const token = await createTelegramLoginToken({
    userId,
    nextPath,
    client: supabaseAdmin,
  });
  return token ? buildTelegramLoginUrl(token.token) : null;
}

export type TelegramFilterView = {
  planId: string;
  isPaid: boolean;
  minTradeUsd: number;
  minTradeSol: number;
  actionTypes: "buy" | "sell" | "both";
  marketCapFilter: "any" | "under_5m" | "over_10m";
  confluenceOnly: boolean;
  alertOnTransfers: boolean;
  dcaCooldownSeconds: number;
  customAlertFilters: boolean;
};

export async function loadTelegramFilterView(userId: string): Promise<TelegramFilterView> {
  const [prefsResult, access] = await Promise.all([
    executeLoadTelegramAlertPreferences(userId, supabaseAdmin),
    resolveUserPlanAccess(userId),
  ]);
  const effective = resolveEffectiveAlertFilters(prefsResult.preferences, access.features);
  return {
    planId: access.planId,
    isPaid: access.isPaid,
    minTradeUsd: effective.minTradeUsd,
    minTradeSol: effective.minTradeSol,
    actionTypes: effective.actionTypes,
    marketCapFilter: effective.marketCapFilter,
    confluenceOnly: effective.confluenceOnly,
    alertOnTransfers: effective.alertOnTransfers,
    dcaCooldownSeconds: effective.dcaCooldownSeconds,
    customAlertFilters: access.features.customAlertFilters,
  };
}

export function formatTelegramFilterSummary(view: TelegramFilterView): string {
  const action =
    view.actionTypes === "buy"
      ? "🟢 BUY only"
      : view.actionTypes === "sell"
        ? "🔴 SELL only"
        : "🟢🔴 BUY & SELL";
  const marketCap =
    view.marketCapFilter === "under_5m"
      ? "under $5M"
      : view.marketCapFilter === "over_10m"
        ? "over $10M"
        : "any";
  const dca =
    view.dcaCooldownSeconds > 0 ? `${Math.round(view.dcaCooldownSeconds / 60)} min` : "off";
  const planLabel = view.planId === "pro" ? "Pro" : view.planId === "starter" ? "Starter" : "Free";
  const lines = [
    "⚙️ <b>Alert filters</b>",
    "",
    `<b>Plan:</b> ${planLabel}`,
    `<b>Minimum trade:</b> $${view.minTradeUsd} (fallback ${view.minTradeSol} SOL)`,
    `<b>Alert on:</b> ${action}`,
    `<b>Market cap:</b> ${marketCap}`,
    `<b>Confluence only:</b> ${view.confluenceOnly ? "on (2+ wallets / 1h)" : "off"}`,
    `<b>Transfers / fresh funding:</b> ${view.alertOnTransfers ? "on" : "off"}`,
    `<b>DCA folding:</b> ${dca}`,
  ];
  if (!view.customAlertFilters) {
    lines.push("", "Free keeps a fixed $100 minimum and BUY-only alerts.");
  }
  return lines.join("\n");
}

export function buildTelegramFilterKeyboard(): TelegramMenuKeyboard {
  return {
    inline_keyboard: [
      [
        { text: "$100 min", callback_data: "fset:min:100" },
        { text: "$500 min", callback_data: "fset:min:500" },
        { text: "$1k min", callback_data: "fset:min:1000" },
      ],
      [
        { text: "🟢 Buy only", callback_data: "fset:action:buy" },
        { text: "🟢🔴 Buy & Sell", callback_data: "fset:action:both" },
      ],
      [
        { text: "Transfers off", callback_data: "fset:transfers:off" },
        { text: "Transfers on", callback_data: "fset:transfers:on" },
      ],
      [
        { text: "💎 Upgrade", callback_data: "menu:upgrade" },
        { text: "🌐 Web filters", callback_data: "menu:web" },
      ],
    ],
  };
}

/**
 * Reads the chat type from any update shape (message, callback query or bot
 * membership change), so a callback in a private chat is not mistaken for a
 * group and vice versa.
 */
export function extractTelegramChatType(body: unknown): string | null {
  return extractTelegramUpdateContext(body).chatType;
}

export async function handleTelegramWebhookRequest(
  request: Request,
  customDb?: TelegramLinkingDb,
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Method not allowed" }), {
      status: 405,
      headers: { "content-type": "application/json" },
    });
  }

  const configuredSecret = process.env["TELEGRAM_WEBHOOK_SECRET"]?.trim();
  if (!configuredSecret) {
    return new Response(JSON.stringify({ ok: false, error: "Server configuration error" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }

  const secretHeader = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  const isValidSecret = verifyWebhookSecret(secretHeader, configuredSecret);

  if (!isValidSecret) {
    return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "Invalid JSON" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  }

  return handleTrustedTelegramUpdate(body, customDb);
}

/**
 * Handles an update whose authenticity has already been established: the HTTP
 * webhook verified Telegram's secret header, or the Fly daemon received it
 * through `getUpdates`.
 *
 * This is the single implementation of every command, menu callback, filter,
 * zero-friction onboarding step, group action and checkout action. Keeping the
 * webhook and the long-polling daemon on the same function is what prevents the
 * bot from behaving differently depending on how it is deployed.
 */
export async function handleTrustedTelegramUpdate(
  body: unknown,
  customDb?: TelegramLinkingDb,
): Promise<Response> {
  const parsed = parseTelegramActionUpdate(body);
  const botToken = process.env["TELEGRAM_BOT_TOKEN"]?.trim() || null;
  const botUsername = process.env["TELEGRAM_BOT_USERNAME"]?.trim() || "CADELYTbot";
  const chatType = extractTelegramChatType(body);
  const isPrivateChat = chatType === "private";
  const parsedChatId = "chatId" in parsed ? parsed.chatId : null;

  const sendReply = async (text: string, replyMarkup?: TelegramMenuKeyboard): Promise<void> => {
    if (!botToken || !parsedChatId) return;
    await sendTelegramMessage(text, { botToken, chatId: parsedChatId, timeoutMs: 8000 }, fetch, {
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
  };

  const ensureAccount = async () => {
    if (!parsedChatId) return null;
    return ensureTelegramUser(parsedChatId, supabaseAdmin);
  };

  // 0a. Native Telegram checkout: choose a plan, pay USDC to the treasury, and
  //     let the settlement ledger unlock the account. Private chats only.
  if (parsed.kind === "callback_pay" || parsed.kind === "callback_paycheck") {
    if (botToken) {
      const answer = (text: string, showAlert = false) =>
        answerTelegramCallbackQuery(parsed.callbackQueryId, botToken, { text, showAlert });
      const sendCheckoutMessage = (text: string, replyMarkup?: TelegramInlineKeyboardMarkup) =>
        sendTelegramMessage(text, { botToken, chatId: parsed.chatId, timeoutMs: 8000 }, fetch, {
          parse_mode: "HTML",
          disable_web_page_preview: true,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
      try {
        if (!isPrivateChat) {
          await answer("Open a private chat with the bot to upgrade.", true);
        } else {
          const account = await ensureAccount();
          if (!account?.ok) {
            await answer("Send /start first to create your free account.", true);
          } else if (parsed.kind === "callback_pay") {
            await answer("Creating your invoice…");
            const checkout = await createTelegramCheckoutSession({
              userId: account.userId,
              chatId: parsed.chatId,
              planId: parsed.planId,
            });
            if (!checkout.ok) {
              await sendCheckoutMessage(
                `⚠️ <b>Checkout unavailable</b>\n\n${escapeHtml(checkout.error)}`,
              );
            } else {
              await sendCheckoutMessage(
                formatTelegramCheckoutMessage({
                  planId: checkout.session.plan_id,
                  amountBaseUnits: checkout.session.amount_base_units,
                  recipientAddress: checkout.session.recipient_address,
                  expiresAt: checkout.session.expires_at,
                }),
                {
                  inline_keyboard: [
                    [
                      {
                        text: `📋 Copy amount (${formatUsdcBaseUnits(checkout.session.amount_base_units)} USDC)`,
                        copy_text: {
                          text: formatUsdcBaseUnits(checkout.session.amount_base_units),
                        },
                      },
                    ],
                    [
                      {
                        text: "📋 Copy address",
                        copy_text: { text: checkout.session.recipient_address },
                      },
                    ],
                    [
                      {
                        text: "✅ I've paid — verify",
                        callback_data: `paycheck:${checkout.session.invoice_id}`,
                      },
                    ],
                  ],
                },
              );
            }
          } else {
            await answer("Checking the payment…");
            const checked = await verifyTelegramCheckout({
              invoiceId: parsed.invoiceId,
              chatId: parsed.chatId,
              userId: account.userId,
            });
            if (checked.ok) {
              await answer(
                checked.status === "already_settled" ? "Already active" : "Payment verified",
              );
              await sendCheckoutMessage(formatTelegramCheckoutPaid(checked.session.plan_id));
            } else if (checked.status === "expired") {
              await answer("Invoice expired", true);
              await sendCheckoutMessage(formatTelegramCheckoutExpired());
            } else if (checked.status === "not_found") {
              await answer("No payment detected yet", true);
              await sendCheckoutMessage(
                "⏳ <b>Still waiting for the transfer</b>\n\nSend the exact USDC amount to the treasury address from the invoice, then tap verify again.",
              );
            } else {
              await answer("Verification unavailable", true);
              await sendCheckoutMessage(`⚠️ ${escapeHtml(checked.error)}`);
            }
          }
        }
      } catch {
        await answer("Checkout error. Please try again.", true);
      }
    }

    return new Response(JSON.stringify({ ok: true, action: parsed.kind }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // 0. Group mode. Membership changes register/deactivate the group; group
  //    messages and callbacks are consumed before any private-chat branch so a
  //    group chat can never create or mutate a private account.
  const updateContext = extractTelegramUpdateContext(body);
  if (updateContext.chatId && isTelegramGroupChatType(updateContext.chatType)) {
    if (updateContext.botMembershipStatus) {
      const consumed = await handleTelegramGroupMembershipChange({
        chatId: updateContext.chatId,
        chatType: updateContext.chatType,
        chatTitle: updateContext.chatTitle,
        fromId: updateContext.fromId,
        botMembershipStatus: updateContext.botMembershipStatus,
        botToken,
        botUsername,
      });
      if (consumed) {
        return new Response(JSON.stringify({ ok: true, action: "group_membership" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
    }

    const groupResponse = await handleTelegramGroupUpdate(parsed, {
      chatId: updateContext.chatId,
      chatType: updateContext.chatType,
      chatTitle: updateContext.chatTitle,
      fromId: updateContext.fromId,
      botToken,
      botUsername,
    });
    if (groupResponse) return groupResponse;
  }

  // 1. Inline alert-filter buttons: mute a token for 24h or raise one wallet's
  //    minimum to $500. The callback is acknowledged even on failure so the
  //    user's spinner never hangs.
  if (parsed.kind === "callback_mute" || parsed.kind === "callback_min") {
    if (botToken) {
      const answer = (text: string, showAlert = false) =>
        answerTelegramCallbackQuery(parsed.callbackQueryId, botToken, { text, showAlert });
      try {
        const { data: linkRow } = await supabaseAdmin
          .from("telegram_links")
          .select("user_id")
          .eq("chat_id", parsed.chatId)
          .maybeSingle();
        if (!linkRow?.user_id) {
          await answer("⚠️ Link your CADELYT account first, then tap again.", true);
        } else {
          const action: TelegramAlertCallbackAction =
            parsed.kind === "callback_mute"
              ? { kind: "mute", tokenMint: parsed.tokenMint }
              : {
                  kind: "min",
                  minTradeUsd: parsed.minTradeUsd,
                  walletAddress: parsed.walletAddress,
                };
          const result = await executeTelegramAlertCallback({
            userId: linkRow.user_id,
            action,
            client: supabaseAdmin,
          });
          await answer(result.message, !result.ok);
        }
      } catch {
        await answer("Could not save that filter. Please try again.", true);
      }
    }

    return new Response(JSON.stringify({ ok: true, action: parsed.kind }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // 1b. Undo actions from the settings hub: unmute a token, or drop a
  //     per-wallet minimum. Same ownership rule as the create actions — the
  //     write is scoped to the user linked to this chat.
  if (parsed.kind === "callback_unmute" || parsed.kind === "callback_reset_min") {
    if (botToken) {
      const answer = (text: string, showAlert = false) =>
        answerTelegramCallbackQuery(parsed.callbackQueryId, botToken, { text, showAlert });
      try {
        const { data: linkRow } = await supabaseAdmin
          .from("telegram_links")
          .select("user_id")
          .eq("chat_id", parsed.chatId)
          .maybeSingle();
        if (!linkRow?.user_id) {
          await answer("⚠️ Link your CADELYT account first, then tap again.", true);
        } else {
          const result =
            parsed.kind === "callback_unmute"
              ? await executeTelegramUnmuteToken({
                  userId: linkRow.user_id,
                  tokenMint: parsed.tokenMint,
                  client: supabaseAdmin,
                })
              : await executeTelegramClearWalletMin({
                  userId: linkRow.user_id,
                  walletAddress: parsed.walletAddress,
                  client: supabaseAdmin,
                });
          await answer(result.message, !result.ok);
          const [controls, view] = await Promise.all([
            loadTelegramAlertControls(supabaseAdmin, linkRow.user_id),
            loadTelegramFilterView(linkRow.user_id),
          ]);
          await sendReply(
            formatTelegramSettingsMessage(controls, {
              filterSummary: formatTelegramFilterSummary(view),
            }),
            buildTelegramSettingsKeyboard(controls),
          );
        }
      } catch {
        await answer("Could not update that setting. Please try again.", true);
      }
    }

    return new Response(JSON.stringify({ ok: true, action: parsed.kind }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // 1c. /remove <wallet> (alias /unwatch) — stop tracking a wallet right from
  //     the chat. Scoped to the user linked to this chat, so a forged address
  //     can never delete somebody else's row.
  if (parsed.kind === "remove_command") {
    if (botToken) {
      try {
        const { data: linkRow } = await supabaseAdmin
          .from("telegram_links")
          .select("user_id")
          .eq("chat_id", parsed.chatId)
          .maybeSingle();
        if (!linkRow?.user_id) {
          await sendReply("⚠️ Link your CADELYT account first with /start.");
        } else {
          const { error } = await supabaseAdmin
            .from("tracked_wallets")
            .delete()
            .eq("user_id", linkRow.user_id)
            .eq("address", parsed.walletAddress);
          const summary = await loadTelegramWalletSummary(linkRow.user_id);
          await sendReply(
            error
              ? "Could not remove that wallet. Please try again."
              : [
                  "🗑 <b>Wallet removed</b>",
                  `<code>${parsed.walletAddress}</code>`,
                  "",
                  `📋 Watchlist: ${summary.walletCount}/${summary.walletLimit}`,
                ].join("\n"),
            buildMainKeyboard({
              walletCount: summary.walletCount,
              walletLimit: summary.walletLimit,
            }),
          );
        }
      } catch {
        await sendReply("Could not remove that wallet. Please try again.");
      }
    }

    return new Response(JSON.stringify({ ok: true, action: "wallet_removed" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // 2. Management menu + quick filter callbacks.
  if (parsed.kind === "callback_menu" || parsed.kind === "callback_filter") {
    if (botToken) {
      const answer = (text: string, showAlert = false) =>
        answerTelegramCallbackQuery(parsed.callbackQueryId, botToken, { text, showAlert });
      try {
        const { data: linkRow } = await supabaseAdmin
          .from("telegram_links")
          .select("user_id")
          .eq("chat_id", parsed.chatId)
          .maybeSingle();
        if (!linkRow?.user_id) {
          await answer("Send /start first to create your free account.", true);
        } else if (parsed.kind === "callback_filter") {
          const patch =
            parsed.field === "min"
              ? { minTradeUsd: Number(parsed.value) }
              : parsed.field === "action"
                ? { alertActionTypes: parsed.value as "buy" | "both" }
                : { alertOnTransfers: parsed.value === "on" };
          const saved = await executeUpdateTelegramAlertPreferences(
            linkRow.user_id,
            patch,
            supabaseAdmin,
          );
          if (!saved.ok) {
            await answer(saved.error ?? "Could not save that filter.", true);
          } else {
            await answer("Filters updated");
            const view = await loadTelegramFilterView(linkRow.user_id);
            await sendReply(formatTelegramFilterSummary(view), buildTelegramFilterKeyboard());
          }
        } else if (String(parsed.action) === "samples") {
          // One-tap onboarding: copy the curated smart-money catalog into the
          // caller's own watchlist, never exceeding their plan limit.
          const summary = await loadTelegramWalletSummary(linkRow.user_id);
          const slots = Math.max(0, summary.walletLimit - summary.walletCount);
          const { CURATED_WHALE_WALLETS } = await import("./curated-wallets");
          const targets = CURATED_WHALE_WALLETS.slice(0, Math.min(5, slots));
          if (targets.length === 0) {
            await answer("Your watchlist is full — remove a wallet first.", true);
          } else {
            let added = 0;
            for (const whale of targets) {
              const result = await addTelegramTrackedWallet({
                userId: linkRow.user_id,
                walletAddress: whale.address,
                label: whale.label,
                client: supabaseAdmin,
              });
              if (result.ok) added += 1;
            }
            await answer(`Loaded ${added} sample whale${added === 1 ? "" : "s"}`);
            const fresh = await loadTelegramWalletSummary(linkRow.user_id);
            await sendReply(
              [
                `🔥 <b>${added} sample whale${added === 1 ? "" : "s"} added</b>`,
                "",
                "Curated repeat-winner wallets are now on your watchlist. New swaps will alert you automatically.",
                `📋 Watchlist: ${fresh.walletCount}/${fresh.walletLimit}`,
              ].join("\n"),
              buildMainKeyboard({
                walletCount: fresh.walletCount,
                walletLimit: fresh.walletLimit,
              }),
            );
          }
        } else if (parsed.action === "add") {
          await answer("Send the wallet address here");
          const summary = await loadTelegramWalletSummary(linkRow.user_id);
          await sendReply(formatTelegramAddWalletPrompt(summary.walletLimit));
        } else if (parsed.action === "wallets") {
          await answer("Opening your wallets");
          const [summary, rows] = await Promise.all([
            loadTelegramWalletSummary(linkRow.user_id),
            loadTelegramWalletRows(linkRow.user_id),
          ]);
          await sendReply(
            formatTelegramWalletListText(rows, summary),
            buildTelegramMainMenuKeyboard({
              walletCount: summary.walletCount,
              walletLimit: summary.walletLimit,
            }),
          );
        } else if (parsed.action === "filters") {
          await answer("Opening filters");
          const view = await loadTelegramFilterView(linkRow.user_id);
          await sendReply(formatTelegramFilterSummary(view), buildTelegramFilterKeyboard());
        } else if (parsed.action === "settings") {
          await answer("Opening settings");
          const [controls, view] = await Promise.all([
            loadTelegramAlertControls(supabaseAdmin, linkRow.user_id),
            loadTelegramFilterView(linkRow.user_id),
          ]);
          await sendReply(
            formatTelegramSettingsMessage(controls, {
              filterSummary: formatTelegramFilterSummary(view),
            }),
            buildTelegramSettingsKeyboard(controls),
          );
        } else if (parsed.action === "home") {
          await answer("Menu");
          const [summary, filters] = await Promise.all([
            loadTelegramWalletSummary(linkRow.user_id),
            loadTelegramFilterView(linkRow.user_id),
          ]);
          await sendReply(
            formatMainScreen({
              walletCount: summary.walletCount,
              walletLimit: summary.walletLimit,
              planLabel:
                summary.planId === "pro"
                  ? "Pro"
                  : summary.planId === "starter"
                    ? "Starter"
                    : "Free",
              minTradeUsd: filters.minTradeUsd,
            }),
            buildMainKeyboard({
              walletCount: summary.walletCount,
              walletLimit: summary.walletLimit,
            }),
          );
        } else if (parsed.action === "upgrade") {
          await answer("Choose a plan");
          const loginUrl = await createTelegramOneTapLoginUrl(
            linkRow.user_id,
            "/dashboard#billing-checkout",
          );
          // Native crypto checkout is the default; the web link stays as the
          // SOL/USDC fallback for users who prefer a browser.
          const upgrade = buildUpgradeKeyboard();
          if (loginUrl) {
            const last = upgrade.inline_keyboard.length - 1;
            upgrade.inline_keyboard[last] = [
              { text: "🌐 Pay on the web (SOL or USDC)", url: loginUrl },
              { text: "⬅️ Menu", callback_data: "menu:home" },
            ];
          }
          await sendReply(formatUpgradeScreen(), upgrade);
        } else if (parsed.action === "web") {
          await answer("Creating a secure login link…");
          const loginUrl = await createTelegramOneTapLoginUrl(linkRow.user_id, "/dashboard");
          if (!loginUrl) {
            await sendReply("🌐 Open https://cadelyt.com/dashboard on the web.");
          } else {
            await sendReply(formatTelegramWebLoginMessage("dashboard"), {
              inline_keyboard: [[{ text: "🌐 Open dashboard", url: loginUrl }]],
            });
          }
        }
      } catch {
        await answer("Could not open that menu. Please try again.", true);
      }
    }

    return new Response(JSON.stringify({ ok: true, action: parsed.kind }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // Only tracking/security commands remain active below.
  // 2. Handle Referral Onboarding via /start ref_<code_or_wallet>
  if (parsed.kind === "referral") {
    if (botToken) {
      const text = [
        "🔥 <b>Welcome to CADELYT Wallet Intelligence &amp; Security</b>",
        "",
        `You joined via Referral Code: <code>${parsed.referrerCode}</code>`,
        "",
        "💰 <b>Earn 35% Lifetime Commission:</b>",
        "Invite traders and receive 35% of all 1% platform fees they generate in pure SOL.",
        "",
        `🔗 <b>Your Referral Link:</b>`,
        `<code>https://t.me/${botUsername}?start=ref_${parsed.chatId}</code>`,
        "",
        "Type /help for command list or link your dashboard at https://cadelyt.com",
      ].join("\n");

      await sendTelegramMessage(text, { botToken, chatId: parsed.chatId, timeoutMs: 8000 }, fetch, {
        parse_mode: "HTML",
      });
    }

    return new Response(JSON.stringify({ ok: true, action: "referral_welcome" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // 3. Handle Direct Wallet Linking (/link <wallet_address>)
  if (parsed.kind === "direct_link") {
    if (botToken) {
      try {
        // A chat that already has a zero-friction account must keep it: /link
        // then means "add this wallet to my existing list", not "replace my
        // account with a wallet-derived one".
        const { data: existingLink } = await supabaseAdmin
          .from("telegram_links")
          .select("user_id")
          .eq("chat_id", parsed.chatId)
          .maybeSingle();
        if (existingLink?.user_id) {
          const added = await addTelegramTrackedWallet({
            userId: existingLink.user_id,
            walletAddress: parsed.walletAddress,
            label: "Linked wallet",
            client: supabaseAdmin,
          });
          if (!added.ok) {
            await sendReply(`⚠️ <b>Could not add wallet:</b> ${escapeHtml(added.message)}`);
          } else {
            const menu = await loadTelegramMenuState(existingLink.user_id);
            await sendReply(
              added.already
                ? `👀 <b>Already tracking</b> <code>${parsed.walletAddress}</code>.`
                : `✅ <b>Now tracking</b> <code>${parsed.walletAddress}</code>\n\nAlerts start on the next transaction.`,
              menu.keyboard,
            );
          }
          return new Response(JSON.stringify({ ok: true, action: "direct_link_wallet_added" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        const [{ formatWalletUuid }, { validateTrackableWallet }] = await Promise.all([
          import("./wallet-id.server"),
          import("./wallets.functions"),
        ]);
        const check = validateTrackableWallet(parsed.walletAddress);
        if (!check.ok) {
          await sendTelegramMessage(
            "⚠️ <b>Cannot link address:</b> " + check.error,
            { botToken, chatId: parsed.chatId, timeoutMs: 8000 },
            fetch,
            { parse_mode: "HTML" },
          );
          return new Response(JSON.stringify({ ok: true, action: "blocked_link" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        const userId = formatWalletUuid(parsed.walletAddress);

        if (supabaseAdmin.auth?.admin) {
          try {
            await supabaseAdmin.auth.admin.createUser({
              id: userId,
              email: `${parsed.walletAddress.toLowerCase()}@wallet.cadelyt.com`,
              email_confirm: true,
              user_metadata: {
                wallet_address: parsed.walletAddress,
                auth_provider: "solana",
              },
            });
          } catch {
            // Ignored if user already exists
          }
        }

        // Delete any existing link for this chatId to prevent unique constraint conflict on chat_id
        await supabaseAdmin.from("telegram_links").delete().eq("chat_id", parsed.chatId);

        await supabaseAdmin.from("telegram_links").upsert(
          {
            user_id: userId,
            chat_id: parsed.chatId,
            linked_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" },
        );

        const text = [
          "✅ <b>Telegram Alerts Successfully Activated!</b>",
          "",
          `🎯 <b>Linked Account:</b> <code>${parsed.walletAddress}</code>`,
          "⚡ <b>Real-Time Dispatch:</b> Wallet intelligence and security alerts enabled",
          "🛡 <b>Zero-Noise &amp; AML screening:</b> Active",
          "",
          "You will receive instant alerts for all transactions on your monitored wallets.",
          "Manage watchlist: https://cadelyt.com/dashboard",
        ].join("\n");

        await sendTelegramMessage(
          text,
          { botToken, chatId: parsed.chatId, timeoutMs: 8000 },
          fetch,
          { parse_mode: "HTML" },
        );
      } catch (err: unknown) {
        await sendTelegramMessage(
          `❌ Failed to link wallet: ${err instanceof Error ? err.message : "Database error"}`,
          { botToken, chatId: parsed.chatId, timeoutMs: 8000 },
          fetch,
        );
      }
    }

    return new Response(JSON.stringify({ ok: true, action: "direct_link" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // 3b. Handle /watch <address> — follow a burner wallet from an alert banner.
  if (parsed.kind === "watch_command") {
    if (botToken) {
      const reply = (text: string) =>
        sendTelegramMessage(text, { botToken, chatId: parsed.chatId, timeoutMs: 8000 }, fetch, {
          parse_mode: "HTML",
          disable_web_page_preview: true,
        });
      try {
        let watchUserId: string | null = null;
        if (isPrivateChat) {
          const account = await ensureAccount();
          if (account?.ok) watchUserId = account.userId;
        }
        if (!watchUserId) {
          const { data: link } = await supabaseAdmin
            .from("telegram_links")
            .select("user_id")
            .eq("chat_id", parsed.chatId)
            .maybeSingle();
          watchUserId = link?.user_id ?? null;
        }
        if (!watchUserId) {
          await reply(
            "⚠️ <b>Send /start first</b> to create your free CADELYT account, then send /watch again.",
          );
          return new Response(JSON.stringify({ ok: true, action: "watch_unlinked" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        const { validateTrackableWallet } = await import("./wallets.functions");
        const check = validateTrackableWallet(parsed.walletAddress);
        if (!check.ok) {
          await reply(
            `⚠️ <b>Cannot track address:</b> ${escapeHtml(check.error ?? "invalid address")}`,
          );
          return new Response(JSON.stringify({ ok: true, action: "watch_invalid" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        // A token mint passes the static Base58 check; reject it on-chain so it
        // never becomes a tracked wallet from the Telegram side either.
        const { assertTrackableWalletAddress } = await import("./token-address-guard.server");
        const addressCheck = await assertTrackableWalletAddress(parsed.walletAddress);
        if (!addressCheck.ok) {
          await reply(`⚠️ <b>Cannot track address:</b> ${escapeHtml(addressCheck.error)}`);
          return new Response(JSON.stringify({ ok: true, action: "watch_token_mint" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        const { data: existing } = await supabaseAdmin
          .from("tracked_wallets")
          .select("id")
          .eq("user_id", watchUserId)
          .eq("address", parsed.walletAddress)
          .maybeSingle();
        if (existing?.id) {
          await reply(
            `👀 <b>Already tracking</b> <code>${parsed.walletAddress}</code>.\n\nUse /wallets to review your watchlist.`,
          );
          return new Response(JSON.stringify({ ok: true, action: "watch_exists" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        const { error: insertError } = await supabaseAdmin.from("tracked_wallets").insert({
          user_id: watchUserId,
          address: parsed.walletAddress,
          label: "Burner rotation",
          tags: ["burner"],
        });
        if (insertError) {
          const limitReached = /WALLET_LIMIT_REACHED/i.test(insertError.message ?? "");
          await reply(
            limitReached
              ? "📦 <b>Watchlist limit reached.</b>\n\nPause or remove a wallet in https://cadelyt.com/dashboard before following another."
              : "❌ <b>Could not follow that wallet.</b> Please try again from the dashboard.",
          );
          return new Response(JSON.stringify({ ok: true, action: "watch_failed" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        await reply(
          [
            `✅ <b>Now tracking</b> <code>${parsed.walletAddress}</code>`,
            "",
            "This wallet was moved here from a burner rotation. Alerts start on its next transaction.",
            "Manage the list: https://cadelyt.com/dashboard",
          ].join("\n"),
        );
      } catch {
        await reply("❌ <b>Could not follow that wallet.</b> Please try again in a moment.");
      }
    }

    return new Response(JSON.stringify({ ok: true, action: "watch_command" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // 3c. Zero-friction wallet onboarding: a pasted Solana address (+ optional
  //     name) creates the Telegram-native account if needed and starts alerts
  //     immediately.
  if (parsed.kind === "paste_wallet") {
    if (!isPrivateChat) {
      await sendReply("⚠️ Open a private chat with the bot to add wallets and receive alerts.");
      return new Response(JSON.stringify({ ok: true, action: "paste_wallet_group" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    const account = await ensureAccount();
    if (!account?.ok) {
      await sendReply("⚠️ Could not create your CADELYT account. Please try /start again.");
      return new Response(JSON.stringify({ ok: true, action: "paste_wallet_failed" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    const added = await addTelegramTrackedWallet({
      userId: account.userId,
      walletAddress: parsed.walletAddress,
      label: parsed.label,
      client: supabaseAdmin,
    });

    if (!added.ok) {
      if (added.code === "wallet_limit") {
        const summary = await loadTelegramWalletSummary(account.userId);
        await sendReply(
          `📦 <b>Watchlist full (${summary.walletCount}/${summary.walletLimit}).</b>\n\n` +
            "Remove a wallet on the web, or upgrade to add more.",
          buildTelegramMainMenuKeyboard({
            walletCount: summary.walletCount,
            walletLimit: summary.walletLimit,
          }),
        );
      } else {
        await sendReply(`⚠️ <b>Could not add wallet:</b> ${escapeHtml(added.message)}`);
      }
    } else {
      const summary = await loadTelegramWalletSummary(account.userId);
      const short = `${parsed.walletAddress.slice(0, 4)}…${parsed.walletAddress.slice(-4)}`;
      await sendReply(
        added.already
          ? `👀 <b>Already tracking ${escapeHtml(added.label)}</b> (<code>${short}</code>).`
          : `✅ <b>Now tracking ${escapeHtml(added.label)}</b> (<code>${short}</code>)\n\n` +
              `Alerts start on the next transaction. Watchlist: ${summary.walletCount}/${summary.walletLimit}.`,
        buildTelegramMainMenuKeyboard({
          walletCount: summary.walletCount,
          walletLimit: summary.walletLimit,
        }),
      );
    }

    return new Response(JSON.stringify({ ok: true, action: "paste_wallet" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // 4. Handle Tracking Activity Stats (/stats or /points)
  if (parsed.kind === "points_command") {
    if (botToken) {
      const pointsDb = supabaseAdmin as unknown as TelegramPointsDb;
      const points = await resolveTelegramAirdropActivity(parsed.chatId, pointsDb);
      const text = points.ok
        ? formatTelegramAirdropPoints(points.activity, { isLinked: points.linked })
        : [
            "\u26A0\uFE0F <b>Airdrop points are temporarily unavailable.</b>",
            "",
            "Please try /points again in a moment.",
          ].join("\n");

      await sendTelegramMessage(text, { botToken, chatId: parsed.chatId, timeoutMs: 8000 }, fetch, {
        parse_mode: "HTML",
      });
    }

    return new Response(JSON.stringify({ ok: true, action: "points_checked" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // 5. Handle Bot Commands (/referral, /status, /help, /start, /menu)
  if (parsed.kind === "command") {
    if (botToken) {
      let text = "";
      let replyMarkup: TelegramMenuKeyboard | undefined;
      if (parsed.command === "/referral" || parsed.command === "/ref") {
        text = [
          "🎁 <b>CADELYT Viral Referral Program</b>",
          "",
          "Earn <b>35% of all platform fees</b> generated by traders you refer.",
          "Commissions are settled directly to your wallet in native SOL.",
          "",
          "🔗 <b>Your Personal Invite Link:</b>",
          `<code>https://t.me/CADELYTbot?start=ref_${parsed.chatId}</code>`,
          "",
          "🌐 <b>Web App:</b> https://cadelyt.com",
        ].join("\n");
      } else if (parsed.command === "/wallets") {
        try {
          let userId: string | null = null;
          if (isPrivateChat) {
            const account = await ensureAccount();
            if (account?.ok) userId = account.userId;
          } else {
            const { data: linkRow } = await supabaseAdmin
              .from("telegram_links")
              .select("user_id")
              .eq("chat_id", parsed.chatId)
              .maybeSingle();
            userId = linkRow?.user_id ?? null;
          }

          if (!userId) {
            text = [
              "<b>Monitored Wallets</b>",
              "",
              "Send /start in a private chat to create your free account.",
            ].join("\n");
          } else {
            const [summary, rows] = await Promise.all([
              loadTelegramWalletSummary(userId),
              loadTelegramWalletRows(userId),
            ]);
            text = formatTelegramWalletListText(rows, summary);
            replyMarkup = buildTelegramMainMenuKeyboard({
              walletCount: summary.walletCount,
              walletLimit: summary.walletLimit,
            });
          }
        } catch {
          text = "Unable to load wallets right now. Please try again.";
        }
      } else if (parsed.command === "/status") {
        const statusDb = supabaseAdmin as unknown as TelegramCallbackDb;
        const linked = await resolveTelegramLinkedStatus(parsed.chatId, statusDb);
        let activeWallets: number | undefined;
        let pausedWallets: number | undefined;
        if (linked) {
          try {
            const { data: linkRow } = await supabaseAdmin
              .from("telegram_links")
              .select("user_id")
              .eq("chat_id", parsed.chatId)
              .maybeSingle();
            if (linkRow?.user_id) {
              const { data: walletRows } = await supabaseAdmin
                .from("tracked_wallets")
                .select("is_paused")
                .eq("user_id", linkRow.user_id);
              if (Array.isArray(walletRows)) {
                activeWallets = walletRows.filter(
                  (w: { is_paused?: boolean }) => !w.is_paused,
                ).length;
                pausedWallets = walletRows.filter((w: { is_paused?: boolean }) =>
                  Boolean(w.is_paused),
                ).length;
              }
            }
          } catch {
            // graceful fallback to status without counts
          }
        }
        text = formatTelegramStatusMessage({ linked, activeWallets, pausedWallets });
      } else if (parsed.command === "/start" || parsed.command === "/menu") {
        if (!isPrivateChat) {
          text =
            "⚠️ <b>Open a private chat with the bot</b> to create your free account, add wallets and receive alerts.";
        } else {
          const account = await ensureAccount();
          if (!account?.ok) {
            text = "⚠️ Could not create your CADELYT account. Please try /start again.";
          } else {
            const [summary, filters] = await Promise.all([
              loadTelegramWalletSummary(account.userId),
              loadTelegramFilterView(account.userId),
            ]);
            text = formatMainScreen({
              walletCount: summary.walletCount,
              walletLimit: summary.walletLimit,
              planLabel:
                summary.planId === "pro"
                  ? "Pro"
                  : summary.planId === "starter"
                    ? "Starter"
                    : "Free",
              minTradeUsd: filters.minTradeUsd,
            });
            replyMarkup = buildMainKeyboard({
              walletCount: summary.walletCount,
              walletLimit: summary.walletLimit,
            });
          }
        }
      } else if (parsed.command === "/settings" || parsed.command === "/filters") {
        let userId: string | null = null;
        if (isPrivateChat) {
          const account = await ensureAccount();
          if (account?.ok) userId = account.userId;
        }
        if (!userId) {
          const { data: linkRow } = await supabaseAdmin
            .from("telegram_links")
            .select("user_id")
            .eq("chat_id", parsed.chatId)
            .maybeSingle();
          userId = linkRow?.user_id ?? null;
        }

        if (!userId) {
          text = "Send /start in a private chat to create your free account.";
        } else {
          const [controls, view] = await Promise.all([
            loadTelegramAlertControls(supabaseAdmin, userId),
            loadTelegramFilterView(userId),
          ]);
          text = formatTelegramSettingsMessage(controls, {
            filterSummary: formatTelegramFilterSummary(view),
          });
          replyMarkup = buildTelegramSettingsKeyboard(controls);
        }
      } else if (parsed.command === "/help") {
        text = formatTelegramHelpMessage();
        if (isPrivateChat) {
          const account = await ensureAccount();
          if (account?.ok) {
            const summary = await loadTelegramWalletSummary(account.userId);
            replyMarkup = buildTelegramMainMenuKeyboard({
              walletCount: summary.walletCount,
              walletLimit: summary.walletLimit,
            });
          }
        }
      } else {
        text = formatTelegramHelpMessage();
      }

      await sendTelegramMessage(text, { botToken, chatId: parsed.chatId, timeoutMs: 8000 }, fetch, {
        parse_mode: "HTML",
        disable_web_page_preview: true,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
    }

    return new Response(JSON.stringify({ ok: true, action: "command_handled" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  // 6. Handle Account Linking (/start <token>)
  if (parsed.kind !== "link") {
    // Return 200 to Telegram so it doesn't continually retry non-linking or ignored chatter.
    // `points_command` carries no reason; ignored/invalid do.
    const reason = "reason" in parsed ? parsed.reason : undefined;
    return new Response(JSON.stringify({ ok: true, status: parsed.kind, reason }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  const db = customDb ?? createSupabaseTelegramDb(supabaseAdmin);
  const result = await consumeAndLinkTelegramChat(parsed.token, parsed.chatId, db);

  if (!result.ok) {
    if (result.code === "db_error") {
      // Genuine internal/database error: return HTTP 500 without leaking details
      // so Telegram will retry the webhook delivery.
      return new Response(
        JSON.stringify({
          ok: false,
          error: "Internal server error",
        }),
        {
          status: 500,
          headers: { "content-type": "application/json" },
        },
      );
    }

    if (botToken) {
      let isAlreadyLinked = false;
      if (result.code !== "chat_already_claimed") {
        try {
          const statusDb = (customDb ?? supabaseAdmin) as unknown as TelegramCallbackDb;
          isAlreadyLinked = await resolveTelegramLinkedStatus(parsed.chatId, statusDb);
        } catch {
          isAlreadyLinked = false;
        }
      }

      if (isAlreadyLinked) {
        const alreadyLinkedText = [
          "✅ <b>CADELYT Telegram Alerts are already Connected & Active!</b>",
          "",
          "Your chat is permanently linked to your CADELYT account. You do <b>NOT</b> need to connect again.",
          "",
          "⚡ Real-time alerts for your monitored wallets are active.",
          "Commands: /wallets · /status · /help",
          "Dashboard: https://cadelyt.com/dashboard",
        ].join("\n");
        await sendTelegramMessage(
          alreadyLinkedText,
          { botToken, chatId: parsed.chatId, timeoutMs: 8000 },
          fetch,
          {
            parse_mode: "HTML",
          },
        ).catch(() => {});
      } else {
        const errorText =
          result.code === "chat_already_claimed"
            ? "⚠️ This Telegram account is already linked to another CADELYT account. Disconnect it from your old account first."
            : [
                "⚠️ This connection link has expired or was already used.",
                "",
                "👉 <b>Quick Link:</b> Send <code>/link &lt;your_wallet_address&gt;</code> in this chat to activate alerts immediately.",
                "Or click <b>Connect Telegram</b> at https://cadelyt.com/dashboard",
              ].join("\n");
        await sendTelegramMessage(
          errorText,
          { botToken, chatId: parsed.chatId, timeoutMs: 8000 },
          fetch,
          {
            parse_mode: "HTML",
          },
        ).catch(() => {});
      }
    }

    // Definitive business outcomes (e.g. invalid chat ID, expired or already-consumed token):
    // Return HTTP 200 so Telegram acknowledges and does NOT retry unrecoverable updates.
    return new Response(
      JSON.stringify({
        ok: true,
        linked: false,
        code: result.code,
      }),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      },
    );
  }

  if (botToken) {
    const confirmText = [
      "✅ <b>CADELYT Telegram Alerts Connected!</b>",
      "",
      "🛡 <b>Zero-Spam &amp; AML Shield:</b> Active (signed transactions &amp; high-signal swaps only).",
      "⚡ <b>Live Notifications:</b> You will receive instant alerts here whenever your monitored wallets execute moves.",
      "",
      "Commands: /wallets · /status · /help",
      "Dashboard: https://cadelyt.com/dashboard",
    ].join("\n");
    await sendTelegramMessage(
      confirmText,
      { botToken, chatId: parsed.chatId, timeoutMs: 8000 },
      fetch,
      {
        parse_mode: "HTML",
      },
    ).catch(() => {});
  }

  return new Response(
    JSON.stringify({
      ok: true,
      linked: true,
    }),
    {
      status: 200,
      headers: { "content-type": "application/json" },
    },
  );
}
