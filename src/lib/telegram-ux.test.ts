import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS_VIEW,
  UX_CALLBACKS,
  buildFiltersKeyboard,
  buildMainKeyboard,
  buildSettingsKeyboard,
  buildUpgradeKeyboard,
  buildWalletOverrideKeyboard,
  formatFiltersScreen,
  formatMainScreen,
  formatQuietHours,
  formatSettingsScreen,
  formatUpgradeScreen,
  formatWalletOverrideScreen,
  isWithinQuietHours,
  normalizeQuickLinks,
  quickLinkUrl,
} from "./telegram-ux";
import { PLAN_PRICE_CENTS, usdLabel } from "./plans";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WALLET = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";

const callbacks = (keyboard: { inline_keyboard: Array<Array<{ callback_data?: string }>> }) =>
  keyboard.inline_keyboard.flat().map((button) => button.callback_data);

describe("main screen", () => {
  it("shows plan, usage and the active filter, with six actions", () => {
    const text = formatMainScreen({ walletCount: 2, walletLimit: 5, planLabel: "Free", minTradeUsd: 100 });
    const keyboard = buildMainKeyboard({ walletCount: 2, walletLimit: 5 });

    expect(text).toContain("CADELYT // SOLANA TELEMETRY");
    expect(text).toContain("<b>Plan:</b> Free (2/5 wallets)");
    expect(text).toContain("buys &gt; $100");
    expect(keyboard.inline_keyboard).toHaveLength(3);
    expect(callbacks(keyboard)).toEqual([
      UX_CALLBACKS.addWallet,
      UX_CALLBACKS.sampleWallets,
      UX_CALLBACKS.wallets,
      UX_CALLBACKS.filters,
      UX_CALLBACKS.settings,
      UX_CALLBACKS.upgrade,
    ]);
  });
});

describe("settings screen", () => {
  it("formats quiet hours, including the overnight window", () => {
    expect(formatQuietHours(DEFAULT_SETTINGS_VIEW)).toBe("OFF");
    expect(formatQuietHours({ quietHoursStartHour: 23, quietHoursEndHour: 7 })).toBe("23:00–07:00 UTC");
    expect(isWithinQuietHours({ quietHoursStartHour: 23, quietHoursEndHour: 7 }, 2)).toBe(true);
    expect(isWithinQuietHours({ quietHoursStartHour: 23, quietHoursEndHour: 7 }, 12)).toBe(false);
  });

  it("exposes layout, quick links and noise toggles", () => {
    const view = { ...DEFAULT_SETTINGS_VIEW, displayMode: "compact" as const, quickLinks: ["gmgn" as const] };
    expect(formatSettingsScreen(view)).toContain("Compact (3 lines)");
    const ids = callbacks(buildSettingsKeyboard(view));
    expect(ids).toContain("set:display");
    expect(ids).toContain("set:link:gmgn");
    expect(ids).toContain("set:quiet:cycle");
    expect(ids).toContain("set:noise:transfers");
  });

  it("normalises quick links and builds deep links", () => {
    expect(normalizeQuickLinks("gmgn,bogus,solscan")).toEqual(["gmgn", "solscan"]);
    expect(quickLinkUrl("dexscreener", { mint: MINT })).toBe(`https://dexscreener.com/solana/${MINT}`);
    expect(quickLinkUrl("solscan", { signature: "sig" })).toBe("https://solscan.io/tx/sig");
    expect(quickLinkUrl("birdeye", {})).toBeNull();
  });
});

describe("filters screen", () => {
  const view = {
    minTradeUsd: 500,
    maxTradeUsd: null,
    actionTypes: "buy" as const,
    marketCapFilter: "under_5m" as const,
    confluenceOnly: true,
    dcaCooldownSeconds: 5,
    minConvictionMultiple: 1.5,
    alertOnFirstTokenBuy: true,
    jitoTipMinSol: null,
    alertOnTransfers: false,
    planLabel: "Pro",
    customFiltersUnlocked: true,
  };

  it("groups the knobs into three layers", () => {
    const text = formatFiltersScreen(view);
    expect(text).toContain("1 · Flow & behaviour");
    expect(text).toContain("2 · Token & pool");
    expect(text).toContain("3 · Pro telemetry");
    expect(text).toContain("Trade value: $500 – no cap");
    expect(text).toContain("Market cap: under $5M");
    expect(callbacks(buildFiltersKeyboard(view))).toEqual(
      expect.arrayContaining(["fset:min:500", "fset:firstbuy", "fset:confluence", "fset:dca"]),
    );
  });

  it("locks paid knobs on Free", () => {
    const text = formatFiltersScreen({ ...view, planLabel: "Free", customFiltersUnlocked: false });
    expect(text).toContain("🔒");
    expect(text).toContain("Free keeps a fixed $100 minimum");
  });
});

describe("per-wallet override and upgrade screens", () => {
  it("renders the override summary and scoped actions", () => {
    const view = {
      walletAddress: WALLET,
      label: "Alpha",
      minTradeUsd: 2000,
      mode: "first_buy_and_exits" as const,
      priority: "red" as const,
      mutedUntil: "2026-11-29T12:00:00.000Z",
      paused: false,
    };
    const text = formatWalletOverrideScreen(view);
    expect(text).toContain("first buy + exits > 50%");
    expect(callbacks(buildWalletOverrideKeyboard(view))).toEqual(
      expect.arrayContaining([`min:2000:${WALLET}`, `wmute:forever:${WALLET}`]),
    );
  });

  it("quotes catalogue prices on the upgrade screen", () => {
    const text = formatUpgradeScreen();
    expect(text).toContain(usdLabel(PLAN_PRICE_CENTS.trial));
    expect(text).toContain(usdLabel(PLAN_PRICE_CENTS.pro));
    expect(callbacks(buildUpgradeKeyboard())).toEqual(
      expect.arrayContaining(["pay:usdc:trial", "pay:usdc:starter", "pay:usdc:pro"]),
    );
  });
});
