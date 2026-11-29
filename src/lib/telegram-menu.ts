/**
 * CADELYT — Telegram management menu (pure).
 *
 * The bot's zero-friction surface: add a wallet, review the list, adjust
 * filters, upgrade, or open the web dashboard. No I/O here so the same
 * keyboard/message is used by the welcome flow, `/menu`, `/wallets`, and the
 * callback handlers.
 */

export type TelegramMenuButton = {
  text: string;
  callback_data?: string;
  url?: string;
};

export type TelegramMenuKeyboard = {
  inline_keyboard: TelegramMenuButton[][];
};

export type TelegramMainMenuContext = {
  walletCount: number;
  walletLimit: number;
};

export const TELEGRAM_MENU_CALLBACKS = {
  add: "menu:add",
  wallets: "menu:wallets",
  filters: "menu:filters",
  settings: "menu:settings",
  home: "menu:home",
  upgrade: "menu:upgrade",
  web: "menu:web",
} as const;

function boundedCount(value: unknown, min = 0): number {
  const parsed = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : min;
  return Math.max(min, parsed);
}

export function buildTelegramMainMenuKeyboard(
  context: TelegramMainMenuContext,
): TelegramMenuKeyboard {
  const count = boundedCount(context.walletCount);
  const limit = Math.max(1, boundedCount(context.walletLimit, 1));
  return {
    inline_keyboard: [
      [
        { text: "➕ Add Wallet", callback_data: TELEGRAM_MENU_CALLBACKS.add },
        {
          text: `📋 My Wallets (${count}/${limit})`,
          callback_data: TELEGRAM_MENU_CALLBACKS.wallets,
        },
      ],
      [
        { text: "⚙️ Filters", callback_data: TELEGRAM_MENU_CALLBACKS.filters },
        { text: "💎 Upgrade Plan", callback_data: TELEGRAM_MENU_CALLBACKS.upgrade },
      ],
      [{ text: "🛠 Settings", callback_data: TELEGRAM_MENU_CALLBACKS.settings }],
      [{ text: "🌐 Open Web Dashboard", callback_data: TELEGRAM_MENU_CALLBACKS.web }],
    ],
  };
}

/**
 * Welcome / `/start` copy. Telegram HTML mode: only the address example is
 * escaped; the rest is static.
 */
export function formatTelegramWelcomeMessage(input: {
  created: boolean;
  walletCount: number;
  walletLimit: number;
  planLabel?: string;
  isPrivateChat?: boolean;
}): string {
  const count = boundedCount(input.walletCount);
  const limit = Math.max(1, boundedCount(input.walletLimit, 1));
  const planLabel = input.planLabel?.trim() || "Free";
  const heading = input.created ? "👋 <b>Welcome to CADELYT</b>" : "✅ <b>CADELYT is ready</b>";
  const lines = [
    heading,
    "",
    input.created
      ? `Your free workspace is ready: up to <b>${limit}</b> tracked wallets with zero-noise alerts.`
      : `Your <b>${planLabel}</b> workspace is active: up to <b>${limit}</b> tracked wallets.`,
    "",
    "<b>Track a wallet in 5 seconds</b>",
    "Paste the address here, with an optional name:",
    "<code>7xKX…9pL Cá voi 1</code>",
    "",
    `📋 <b>Watchlist:</b> ${count}/${limit}`,
  ];
  if (input.isPrivateChat === false) {
    lines.push("", "⚠️ Open a private chat with the bot to add wallets and receive alerts.");
  }
  return lines.join("\n");
}

export function formatTelegramAddWalletPrompt(walletLimit?: number): string {
  const limitPart =
    typeof walletLimit === "number" && Number.isFinite(walletLimit)
      ? ` (up to ${Math.max(1, Math.floor(walletLimit))})`
      : "";
  return [
    "➕ <b>Add a wallet</b>",
    "",
    `Send the Solana wallet address${limitPart}, with an optional name:`,
    "<code>7xKX…9pL Cá voi 1</code>",
    "",
    "The bot starts watching it immediately.",
  ].join("\n");
}

export function formatTelegramUpgradeMessage(): string {
  return [
    "💎 <b>Upgrade CADELYT</b>",
    "",
    "• <b>Trial</b> — $5 for 7 days, full Pro access",
    "• <b>Starter</b> — $19/month, 25 wallets",
    "• <b>Pro</b> — $49/month, 100 wallets + confluence alerts",
    "",
    "Pick a plan below and pay USDC right here in Telegram. The bot watches the treasury and unlocks the plan automatically — usually within seconds, no browser needed.",
    "",
    "Prefer the web? Pay with SOL or USDC there; your Telegram wallet list stays exactly the same.",
  ].join("\n");
}

export function formatTelegramWebLoginMessage(nextLabel: string): string {
  return [
    "🌐 <b>Open CADELYT Web</b>",
    "",
    `This one-tap link signs you into the same account (${nextLabel}).`,
    "It expires in 10 minutes and works once.",
  ].join("\n");
}
