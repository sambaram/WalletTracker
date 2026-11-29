import { describe, expect, it } from "vitest";
import {
  buildTelegramMainMenuKeyboard,
  formatTelegramAddWalletPrompt,
  formatTelegramUpgradeMessage,
  formatTelegramWelcomeMessage,
} from "./telegram-menu";

describe("buildTelegramMainMenuKeyboard", () => {
  it("renders the management buttons, the settings hub and the web dashboard", () => {
    const keyboard = buildTelegramMainMenuKeyboard({ walletCount: 2, walletLimit: 5 });
    expect(keyboard.inline_keyboard).toEqual([
      [
        { text: "➕ Add Wallet", callback_data: "menu:add" },
        { text: "📋 My Wallets (2/5)", callback_data: "menu:wallets" },
      ],
      [
        { text: "⚙️ Filters", callback_data: "menu:filters" },
        { text: "💎 Upgrade Plan", callback_data: "menu:upgrade" },
      ],
      [{ text: "🛠 Settings", callback_data: "menu:settings" }],
      [{ text: "🌐 Open Web Dashboard", callback_data: "menu:web" }],
    ]);
  });

  it("bounds counts and limits so Telegram never shows negative/empty caps", () => {
    const keyboard = buildTelegramMainMenuKeyboard({ walletCount: -3, walletLimit: 0 });
    expect(keyboard.inline_keyboard[0]?.[1]?.text).toBe("📋 My Wallets (0/1)");
  });
});

describe("welcome and prompt copy", () => {
  it("greets a new account with the free workspace and paste example", () => {
    const text = formatTelegramWelcomeMessage({
      created: true,
      walletCount: 0,
      walletLimit: 5,
    });
    expect(text).toContain("Welcome to CADELYT");
    expect(text).toContain("free workspace is ready");
    expect(text).toContain("7xKX…9pL Cá voi 1");
    expect(text).toContain("0/5");
  });

  it("does not mislabel a paid account as Free on return", () => {
    const text = formatTelegramWelcomeMessage({
      created: false,
      walletCount: 7,
      walletLimit: 25,
      planLabel: "Starter",
    });
    expect(text).toContain("Starter");
    expect(text).not.toContain("free workspace");
    expect(text).toContain("7/25");
  });

  it("prompts for an address with and without a known plan cap", () => {
    expect(formatTelegramAddWalletPrompt(5)).toContain("up to 5");
    expect(formatTelegramAddWalletPrompt()).toContain("Send the Solana wallet address");
  });

  it("lists the three paid tiers and SOL/USDC", () => {
    const text = formatTelegramUpgradeMessage();
    expect(text).toContain("Trial");
    expect(text).toContain("Starter");
    expect(text).toContain("Pro");
    expect(text).toContain("SOL or USDC");
  });
});
