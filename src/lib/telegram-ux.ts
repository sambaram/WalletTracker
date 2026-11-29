/**
 * CADELYT — Telegram bot information architecture (pure, English copy).
 *
 * Three surfaces, deliberately separated so a trader never has to guess where a
 * setting lives:
 *   • Main screen (`/start`, `/menu`) — status + six actions.
 *   • Settings (`/settings`)          — how the trader receives alerts.
 *   • Filters (`/filters`)            — which trades are worth waking up for.
 *   • Per-wallet overrides            — one wallet that must behave differently.
 *
 * No I/O here: every view is built from plain data, so the webhook, the tests and
 * the Fly daemon render byte-identical copy.
 */

import { PLAN_NAMES, PLAN_PRICE_CENTS, usdLabel } from "./plans";

export type TelegramButton = { text: string; callback_data?: string; url?: string };
export type TelegramKeyboard = { inline_keyboard: TelegramButton[][] };

export const UX_CALLBACKS = {
  addWallet: "menu:add",
  sampleWallets: "menu:samples",
  wallets: "menu:wallets",
  filters: "menu:filters",
  settings: "menu:settings",
  upgrade: "menu:upgrade",
  web: "menu:web",
  home: "menu:home",
} as const;

export type DisplayMode = "full" | "compact";
export type QuickLinkId = "dexscreener" | "solscan" | "birdeye" | "gmgn";

export const QUICK_LINK_LABELS: Record<QuickLinkId, string> = {
  dexscreener: "DexScreener",
  solscan: "Solscan",
  birdeye: "Birdeye",
  gmgn: "GMGN",
};

export const DEFAULT_QUICK_LINKS: QuickLinkId[] = ["dexscreener", "solscan"];

export function isQuickLinkId(value: unknown): value is QuickLinkId {
  return value === "dexscreener" || value === "solscan" || value === "birdeye" || value === "gmgn";
}

/** Normalises a stored quick-link list: known ids only, de-duplicated, capped. */
export function normalizeQuickLinks(value: unknown): QuickLinkId[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  const seen = new Set<QuickLinkId>();
  for (const entry of raw) {
    const candidate = typeof entry === "string" ? entry.trim().toLowerCase() : "";
    if (isQuickLinkId(candidate)) seen.add(candidate);
  }
  return seen.size > 0 ? Array.from(seen).slice(0, 4) : [...DEFAULT_QUICK_LINKS];
}

export function quickLinkUrl(
  link: QuickLinkId,
  input: { mint?: string | null; signature?: string | null },
): string | null {
  const mint = input.mint?.trim() ?? "";
  const sig = input.signature?.trim() ?? "";
  switch (link) {
    case "dexscreener":
      return mint ? `https://dexscreener.com/solana/${mint}` : null;
    case "solscan":
      return sig ? `https://solscan.io/tx/${sig}` : mint ? `https://solscan.io/token/${mint}` : null;
    case "birdeye":
      return mint ? `https://birdeye.so/token/${mint}?chain=solana` : null;
    case "gmgn":
      return mint ? `https://gmgn.ai/sol/token/${mint}` : null;
    default:
      return null;
  }
}

export function escapeTelegramHtml(raw: string): string {
  return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}


// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------

export type MainScreenInput = {
  walletCount: number;
  walletLimit: number;
  planLabel: string;
  minTradeUsd: number;
};

export function formatMainScreen(input: MainScreenInput): string {
  const count = Math.max(0, Math.trunc(input.walletCount));
  const limit = Math.max(1, Math.trunc(input.walletLimit));
  const minTrade = Math.max(0, Math.round(input.minTradeUsd));
  return [
    "⚡ <b>CADELYT // SOLANA TELEMETRY</b> (&lt;340ms)",
    "Zero-noise alerts, dust/MEV filtering and 1-hop funding checks in real time.",
    "",
    `🟢 <b>Plan:</b> ${escapeTelegramHtml(input.planLabel)} (${count}/${limit} wallets) · <b>Filter:</b> buys &gt; $${minTrade}`,
    "",
    "Paste a wallet address to track it, or load five curated whales to see the feed immediately.",
  ].join("\n");
}

export function buildMainKeyboard(input: {
  walletCount: number;
  walletLimit: number;
}): TelegramKeyboard {
  const count = Math.max(0, Math.trunc(input.walletCount));
  const limit = Math.max(1, Math.trunc(input.walletLimit));
  return {
    inline_keyboard: [
      [
        { text: "➕ Add Wallet", callback_data: UX_CALLBACKS.addWallet },
        { text: "🔥 Load 5 Sample Whales", callback_data: UX_CALLBACKS.sampleWallets },
      ],
      [
        { text: `📋 Manage Wallets (${count}/${limit})`, callback_data: UX_CALLBACKS.wallets },
        { text: "🎛 Deep Filters", callback_data: UX_CALLBACKS.filters },
      ],
      [
        { text: "⚙️ Settings", callback_data: UX_CALLBACKS.settings },
        {
          text: `💎 Upgrade — trial ${usdLabel(PLAN_PRICE_CENTS.trial)}`,
          callback_data: UX_CALLBACKS.upgrade,
        },
      ],
    ],
  };
}

// ---------------------------------------------------------------------------
// Settings (how the trader receives alerts)
// ---------------------------------------------------------------------------

export type SettingsView = {
  displayMode: DisplayMode;
  quickLinks: QuickLinkId[];
  /** UTC hour 0-23, or null when quiet hours are off. */
  quietHoursStartHour: number | null;
  quietHoursEndHour: number | null;
  confluenceBypassesQuietHours: boolean;
  hideObservedOnly: boolean;
  hideMicroDust: boolean;
  alertOnTransfers: boolean;
};

export const DEFAULT_SETTINGS_VIEW: SettingsView = {
  displayMode: "full",
  quickLinks: [...DEFAULT_QUICK_LINKS],
  quietHoursStartHour: null,
  quietHoursEndHour: null,
  confluenceBypassesQuietHours: true,
  hideObservedOnly: true,
  hideMicroDust: true,
  alertOnTransfers: false,
};

function hourLabel(hour: number | null): string {
  return typeof hour === "number" && hour >= 0 && hour <= 23
    ? `${String(hour).padStart(2, "0")}:00`
    : "—";
}

export function formatQuietHours(
  view: Pick<SettingsView, "quietHoursStartHour" | "quietHoursEndHour">,
): string {
  if (view.quietHoursStartHour === null || view.quietHoursEndHour === null) return "OFF";
  return `${hourLabel(view.quietHoursStartHour)}–${hourLabel(view.quietHoursEndHour)} UTC`;
}

/** Quiet-hours windows that wrap past midnight are handled by the caller. */
export function isWithinQuietHours(
  view: Pick<SettingsView, "quietHoursStartHour" | "quietHoursEndHour">,
  utcHour: number,
): boolean {
  const start = view.quietHoursStartHour;
  const end = view.quietHoursEndHour;
  if (start === null || end === null) return false;
  if (!Number.isInteger(utcHour) || utcHour < 0 || utcHour > 23) return false;
  return start === end ? false : start < end ? utcHour >= start && utcHour < end : utcHour >= start || utcHour < end;
}

export function formatSettingsScreen(view: SettingsView): string {
  return [
    "⚙️ <b>Settings</b> — how you receive alerts",
    "",
    `<b>Message layout:</b> ${view.displayMode === "compact" ? "Compact (3 lines)" : "Full"}`,
    `<b>Quick links:</b> ${view.quickLinks.map((link) => QUICK_LINK_LABELS[link]).join(" · ") || "none"}`,
    `<b>Quiet hours:</b> ${formatQuietHours(view)}${view.confluenceBypassesQuietHours ? " · confluence still rings" : ""}`,
    `<b>Hide passive observations:</b> ${view.hideObservedOnly ? "on" : "off"}`,
    `<b>Hide micro-dust:</b> ${view.hideMicroDust ? "on" : "off"}`,
    `<b>Transfers & fresh funding:</b> ${view.alertOnTransfers ? "on" : "off"}`,
    "",
    "Filters decide <i>which</i> trades alert you — open 🎛 Deep Filters for those.",
  ].join("\n");
}

export function buildSettingsKeyboard(view: SettingsView): TelegramKeyboard {
  const links = Object.keys(QUICK_LINK_LABELS) as QuickLinkId[];
  const linkButton = (id: QuickLinkId): TelegramButton => ({
    text: `${view.quickLinks.includes(id) ? "✅" : "▫️"} ${QUICK_LINK_LABELS[id]}`,
    callback_data: `set:link:${id}`,
  });
  return {
    inline_keyboard: [
      [
        {
          text: `📱 Layout: ${view.displayMode === "compact" ? "Compact" : "Full"}`,
          callback_data: "set:display",
        },
      ],
      [
        { text: `🌙 Quiet hours: ${formatQuietHours(view)}`, callback_data: "set:quiet:cycle" },
        {
          text: `🚨 Confluence bypass: ${view.confluenceBypassesQuietHours ? "on" : "off"}`,
          callback_data: "set:quiet:bypass",
        },
      ],
      [linkButton(links[0]!), linkButton(links[1]!)],
      [linkButton(links[2]!), linkButton(links[3]!)],
      [
        {
          text: `👁 Observations: ${view.hideObservedOnly ? "hidden" : "shown"}`,
          callback_data: "set:noise:observed",
        },
        { text: `🌫 Dust: ${view.hideMicroDust ? "hidden" : "shown"}`, callback_data: "set:noise:dust" },
      ],
      [
        {
          text: `🔗 Transfers: ${view.alertOnTransfers ? "on" : "off"}`,
          callback_data: "set:noise:transfers",
        },
      ],
      [
        { text: "🎛 Deep Filters", callback_data: UX_CALLBACKS.filters },
        { text: "⬅️ Menu", callback_data: UX_CALLBACKS.home },
      ],
    ],
  };
}

// ---------------------------------------------------------------------------
// Filters (which trades are worth an alert)
// ---------------------------------------------------------------------------

export type FiltersView = {
  minTradeUsd: number;
  maxTradeUsd: number | null;
  actionTypes: "buy" | "sell" | "both";
  marketCapFilter: "any" | "under_5m" | "over_10m";
  confluenceOnly: boolean;
  dcaCooldownSeconds: number;
  minConvictionMultiple: number;
  alertOnFirstTokenBuy: boolean;
  jitoTipMinSol: number | null;
  alertOnTransfers: boolean;
  planLabel: string;
  customFiltersUnlocked: boolean;
};

export function formatFiltersScreen(view: FiltersView): string {
  const max = view.maxTradeUsd === null ? "no cap" : `$${view.maxTradeUsd}`;
  const direction =
    view.actionTypes === "buy"
      ? "buys only"
      : view.actionTypes === "sell"
        ? "sells only"
        : "buys + sells";
  const cap =
    view.marketCapFilter === "under_5m"
      ? "under $5M"
      : view.marketCapFilter === "over_10m"
        ? "over $10M"
        : "any";
  const dca = view.dcaCooldownSeconds > 0 ? `${view.dcaCooldownSeconds}s` : "off";
  const conviction = view.minConvictionMultiple > 0 ? `${view.minConvictionMultiple}x avg` : "any size";
  const tip = view.jitoTipMinSol === null ? "any tip" : `≥ ${view.jitoTipMinSol} SOL tip`;
  const lock = view.customFiltersUnlocked ? "" : " 🔒";

  return [
    `🎛 <b>Deep filters</b> — ${escapeTelegramHtml(view.planLabel)}`,
    "",
    "<b>1 · Flow & behaviour</b>",
    `• Trade value: $${view.minTradeUsd} – ${max}${lock}`,
    `• Direction: ${direction}${lock}`,
    `• Conviction: ${conviction}${lock}`,
    `• First buy in 30D only: ${view.alertOnFirstTokenBuy ? "on" : "off"}${lock}`,
    `• DCA folding: ${dca}`,
    `• Jito tip floor: ${tip}${lock}`,
    "",
    "<b>2 · Token & pool</b>",
    `• Market cap: ${cap}${lock}`,
    "",
    "<b>3 · Pro telemetry</b>",
    `• Confluence only (2+ wallets / 1h): ${view.confluenceOnly ? "on" : "off"}${lock}`,
    "",
    view.customFiltersUnlocked
      ? "Tap a value to change it. Thresholds that need on-chain pool data ship only once that data exists."
      : "Free keeps a fixed $100 minimum and buys only. Upgrade to unlock the rest.",
  ].join("\n");
}

export function buildFiltersKeyboard(view: FiltersView): TelegramKeyboard {
  const capLabel =
    view.marketCapFilter === "under_5m"
      ? "<$5M"
      : view.marketCapFilter === "over_10m"
        ? ">$10M"
        : "any";
  return {
    inline_keyboard: [
      [
        { text: "$100 min", callback_data: "fset:min:100" },
        { text: "$500 min", callback_data: "fset:min:500" },
        { text: "$1k min", callback_data: "fset:min:1000" },
      ],
      [
        { text: "🟢 Buys only", callback_data: "fset:action:buy" },
        { text: "🟢🔴 Buys + sells", callback_data: "fset:action:both" },
      ],
      [
        {
          text: `🎯 First buy 30D: ${view.alertOnFirstTokenBuy ? "on" : "off"}`,
          callback_data: "fset:firstbuy",
        },
        {
          text: `🔥 Confluence: ${view.confluenceOnly ? "on" : "off"}`,
          callback_data: "fset:confluence",
        },
      ],
      [
        { text: `📊 MC ${capLabel}`, callback_data: "fset:mc" },
        {
          text: `📦 DCA ${view.dcaCooldownSeconds > 0 ? `${view.dcaCooldownSeconds}s` : "off"}`,
          callback_data: "fset:dca",
        },
      ],
      [
        {
          text: `⚡ Tip ${view.jitoTipMinSol === null ? "any" : `≥${view.jitoTipMinSol} SOL`}`,
          callback_data: "fset:tip",
        },
        {
          text: `🔗 Transfers ${view.alertOnTransfers ? "on" : "off"}`,
          callback_data: "fset:transfers",
        },
      ],
      [
        { text: "⚙️ Settings", callback_data: UX_CALLBACKS.settings },
        { text: "⬅️ Menu", callback_data: UX_CALLBACKS.home },
      ],
    ],
  };
}

// ---------------------------------------------------------------------------
// Per-wallet override screen
// ---------------------------------------------------------------------------

export type WalletOverrideView = {
  walletAddress: string;
  label: string | null;
  minTradeUsd: number | null;
  mode: "default" | "first_buy" | "first_buy_and_exits";
  priority: "normal" | "red";
  mutedUntil: string | null;
  paused: boolean;
};

export function formatWalletOverrideScreen(view: WalletOverrideView): string {
  const short = `${view.walletAddress.slice(0, 4)}…${view.walletAddress.slice(-4)}`;
  const mode =
    view.mode === "first_buy"
      ? "first buy only"
      : view.mode === "first_buy_and_exits"
        ? "first buy + exits > 50%"
        : "account default";
  const priority = view.priority === "red" ? "red alert (bypasses quiet hours)" : "normal";
  const mute = view.mutedUntil ? `${view.mutedUntil.slice(0, 16).replace("T", " ")} UTC` : "off";
  return [
    `👛 <b>${view.label ? escapeTelegramHtml(view.label) : short}</b>`,
    `<code>${view.walletAddress}</code>`,
    "",
    `<b>Min trade:</b> ${view.minTradeUsd === null ? "account default" : `≥ $${Math.round(view.minTradeUsd)}`}`,
    `<b>Mode:</b> ${mode}`,
    `<b>Priority:</b> ${priority}`,
    `<b>Muted:</b> ${mute}`,
    `<b>Tracking:</b> ${view.paused ? "paused" : "active"}`,
  ].join("\n");
}

export function buildWalletOverrideKeyboard(view: WalletOverrideView): TelegramKeyboard {
  const w = view.walletAddress;
  return {
    inline_keyboard: [
      [
        { text: "💵 Min $500", callback_data: `min:500:${w}` },
        { text: "💵 Min $2,000", callback_data: `min:2000:${w}` },
      ],
      [
        { text: "🎯 First buy only", callback_data: `wmode:first_buy:${w}` },
        { text: "🎯 First buy + exits", callback_data: `wmode:first_buy_and_exits:${w}` },
      ],
      [
        { text: "🚨 Red alert", callback_data: `wprio:red:${w}` },
        { text: "🔔 Normal", callback_data: `wprio:normal:${w}` },
      ],
      [
        { text: "🔇 1h", callback_data: `wmute:60:${w}` },
        { text: "🔇 8h", callback_data: `wmute:480:${w}` },
        { text: "🔇 Forever", callback_data: `wmute:forever:${w}` },
      ],
      [
        { text: "⚙️ Settings", callback_data: UX_CALLBACKS.settings },
        { text: "⬅️ Wallets", callback_data: UX_CALLBACKS.wallets },
      ],
    ],
  };
}

// ---------------------------------------------------------------------------
// Upgrade screen (SOL / USDC, activated automatically)
// ---------------------------------------------------------------------------

export function formatUpgradeScreen(): string {
  return [
    "💎 <b>UPGRADE CADELYT</b>",
    "",
    `1️⃣ <b>${PLAN_NAMES.trial}</b> — ${usdLabel(PLAN_PRICE_CENTS.trial)} once`,
    "• Full Pro feature set for 7 days · 100 wallets",
    "",
    `2️⃣ <b>${PLAN_NAMES.starter}</b> — ${usdLabel(PLAN_PRICE_CENTS.starter)} / month`,
    "• 25 wallets · wallet intel · flow and pool filters",
    "",
    `3️⃣ <b>${PLAN_NAMES.pro}</b> — ${usdLabel(PLAN_PRICE_CENTS.pro)} / month`,
    "• 100 wallets · per-wallet overrides · confluence · deep filters",
    "",
    "Pay in SOL or USDC from any Solana wallet. Access unlocks automatically once the transfer confirms.",
  ].join("\n");
}

export function buildUpgradeKeyboard(): TelegramKeyboard {
  return {
    inline_keyboard: [
      [{ text: `⚡ Trial — ${usdLabel(PLAN_PRICE_CENTS.trial)}`, callback_data: "pay:usdc:trial" }],
      [
        {
          text: `🚀 Starter — ${usdLabel(PLAN_PRICE_CENTS.starter)}/mo`,
          callback_data: "pay:usdc:starter",
        },
      ],
      [{ text: `👑 Pro — ${usdLabel(PLAN_PRICE_CENTS.pro)}/mo`, callback_data: "pay:usdc:pro" }],
      [
        { text: "🌐 Pay on the web (SOL or USDC)", callback_data: UX_CALLBACKS.web },
        { text: "⬅️ Menu", callback_data: UX_CALLBACKS.home },
      ],
    ],
  };
}
