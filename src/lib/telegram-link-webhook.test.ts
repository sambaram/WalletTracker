import { describe, expect, it } from "vitest";
import {
  parseTelegramLinkUpdate,
  parseTelegramActionUpdate,
  verifyWebhookSecret,
} from "./telegram-link-webhook";

const TOKEN = "a".repeat(64);

function update(overrides: Record<string, unknown> = {}, chat: Record<string, unknown> = {}) {
  return {
    update_id: 1,
    message: {
      text: `/start ${TOKEN}`,
      chat: { id: 424242, type: "private", ...chat },
      from: { id: 424242, is_bot: false },
      ...overrides,
    },
  };
}

describe("verifyWebhookSecret", () => {
  it("fails closed when no secret is configured", () => {
    expect(verifyWebhookSecret("anything", undefined)).toBe(false);
    expect(verifyWebhookSecret("anything", "")).toBe(false);
  });

  it("rejects a missing or wrong header", () => {
    expect(verifyWebhookSecret(null, "s3cret")).toBe(false);
    expect(verifyWebhookSecret("wrong", "s3cret")).toBe(false);
    expect(verifyWebhookSecret("s3cret-longer", "s3cret")).toBe(false);
  });

  it("accepts the matching header", () => {
    expect(verifyWebhookSecret("s3cret", "s3cret")).toBe(true);
  });
});

describe("parseTelegramLinkUpdate", () => {
  it("extracts chatId + token from /start <token> in a private chat", () => {
    expect(parseTelegramLinkUpdate(update())).toEqual({
      kind: "link",
      chatId: "424242",
      token: TOKEN,
    });
  });

  it("accepts the /start@BotName variant and surrounding whitespace", () => {
    const res = parseTelegramLinkUpdate(update({ text: `  /start@CadelytBot ${TOKEN}  ` }));
    expect(res.kind).toBe("link");
  });

  it("ignores a group or channel chat so it cannot bind an account", () => {
    for (const type of ["group", "supergroup", "channel"]) {
      const res = parseTelegramLinkUpdate(update({}, { type }));
      expect(res.kind).toBe("ignored");
      if (res.kind === "ignored") expect(res.reason).toBe("not a private chat");
    }
  });

  it("ignores messages from bots", () => {
    const res = parseTelegramLinkUpdate(update({ from: { id: 1, is_bot: true } }));
    expect(res.kind).toBe("ignored");
  });

  it("ignores plain chatter and /start without a token", () => {
    expect(parseTelegramLinkUpdate(update({ text: "hello" })).kind).toBe("ignored");
    expect(parseTelegramLinkUpdate(update({ text: "/start" })).kind).toBe("ignored");
    expect(parseTelegramLinkUpdate(update({ text: "/start " + "a".repeat(63) })).kind).toBe(
      "invalid",
    );
  });

  it("rejects a malformed token shape", () => {
    for (const bad of ["A".repeat(64), "z".repeat(64), "abc", `${TOKEN}extra`]) {
      const res = parseTelegramLinkUpdate(update({ text: `/start ${bad}` }));
      expect(res.kind).toBe("invalid");
    }
  });

  it("handles malicious or malformed payloads without throwing", () => {
    const payloads: unknown[] = [
      null,
      undefined,
      42,
      "string",
      [],
      {},
      { message: null },
      { message: { chat: null } },
      { message: { chat: { id: "<script>", type: "private" }, text: `/start ${TOKEN}` } },
      { message: { chat: { id: 1, type: "private" }, text: { evil: true } } },
      { message: { chat: { id: 1, type: "private" }, text: `/start ${TOKEN}; DROP TABLE users` } },
    ];
    for (const payload of payloads) {
      expect(() => parseTelegramLinkUpdate(payload)).not.toThrow();
      const res = parseTelegramLinkUpdate(payload);
      expect(res.kind).not.toBe("link");
    }
  });

  it("never echoes the token in a rejection reason", () => {
    const res = parseTelegramLinkUpdate(update({ text: `/start ${"b".repeat(65)}` }));
    expect(JSON.stringify(res)).not.toContain("b".repeat(65));
  });
});

describe("parseTelegramActionUpdate", () => {
  const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

  it("ignores execution callback query data", () => {
    const cbPayload = {
      update_id: 99,
      callback_query: {
        id: "cb_legacy_101",
        data: `legacy:${mint}:0.5`,
        message: {
          chat: { id: 778899 },
        },
      },
    };

    const res = parseTelegramActionUpdate(cbPayload);
    expect(res).toEqual({
      kind: "ignored",
      reason: "unsupported callback action",
    });
  });

  it("parses the mute-token callback without accepting other actions", () => {
    const res = parseTelegramActionUpdate({
      update_id: 104,
      callback_query: {
        id: "cb_mute_1",
        data: `mute:${mint}`,
        message: { chat: { id: 778899 } },
      },
    });

    expect(res).toEqual({
      kind: "callback_mute",
      chatId: "778899",
      callbackQueryId: "cb_mute_1",
      tokenMint: mint,
    });
  });

  it("parses the per-wallet minimum callback and bounds the amount", () => {
    const wallet = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";
    const res = parseTelegramActionUpdate({
      update_id: 105,
      callback_query: {
        id: "cb_min_1",
        data: `min:500:${wallet}`,
        message: { chat: { id: 778899 } },
      },
    });

    expect(res).toEqual({
      kind: "callback_min",
      chatId: "778899",
      callbackQueryId: "cb_min_1",
      minTradeUsd: 500,
      walletAddress: wallet,
    });

    const outOfRange = parseTelegramActionUpdate({
      update_id: 106,
      callback_query: {
        id: "cb_min_2",
        data: `min:99999:${wallet}`,
        message: { chat: { id: 778899 } },
      },
    });
    expect(outOfRange.kind).toBe("ignored");
  });

  it("does not recognize legacy execution commands", () => {
    const legacyPayload = {
      update_id: 103,
      message: {
        text: `/legacy ${mint} 3.75`,
        chat: { id: 778899, type: "private" },
        from: { id: 778899, is_bot: false },
      },
    };

    const res = parseTelegramActionUpdate(legacyPayload);
    expect(res.kind).toBe("ignored");
  });

  it("parses referral onboarding from /start ref_<code>", () => {
    const refPayload = {
      update_id: 100,
      message: {
        text: "/start ref_trader_alpha_123",
        chat: { id: 778899, type: "private" },
        from: { id: 778899, is_bot: false },
      },
    };

    const res = parseTelegramActionUpdate(refPayload);
    expect(res).toEqual({
      kind: "referral",
      chatId: "778899",
      referrerCode: "trader_alpha_123",
    });
  });

  it("parses direct wallet link from /start <wallet_address> or /link <wallet_address>", () => {
    const wallet = "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw";
    const startRes = parseTelegramActionUpdate({
      update_id: 105,
      message: {
        text: `/start ${wallet}`,
        chat: { id: 778899, type: "private" },
        from: { id: 778899, is_bot: false },
      },
    });
    expect(startRes).toEqual({
      kind: "direct_link",
      chatId: "778899",
      walletAddress: wallet,
    });

    const linkRes = parseTelegramActionUpdate({
      update_id: 106,
      message: {
        text: `/link ${wallet}`,
        chat: { id: 778899, type: "private" },
        from: { id: 778899, is_bot: false },
      },
    });
    expect(linkRes).toEqual({
      kind: "direct_link",
      chatId: "778899",
      walletAddress: wallet,
    });
  });

  it("parses /watch <wallet_address> as a follow command", () => {
    const wallet = "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw";
    const res = parseTelegramActionUpdate({
      update_id: 107,
      message: {
        text: `/watch ${wallet}`,
        chat: { id: 778899, type: "private" },
        from: { id: 778899, is_bot: false },
      },
    });

    expect(res).toEqual({
      kind: "watch_command",
      chatId: "778899",
      walletAddress: wallet,
    });

    // Malformed addresses must not be treated as a watch command.
    expect(
      parseTelegramActionUpdate({
        update_id: 108,
        message: {
          text: "/watch not-an-address",
          chat: { id: 778899, type: "private" },
          from: { id: 778899, is_bot: false },
        },
      }).kind,
    ).not.toBe("watch_command");
  });

  it("parses /referral, /help, and /status commands", () => {
    const cmdPayload = {
      update_id: 101,
      message: {
        text: "/referral",
        chat: { id: 778899, type: "private" },
        from: { id: 778899, is_bot: false },
      },
    };

    const res = parseTelegramActionUpdate(cmdPayload);
    expect(res).toEqual({
      kind: "command",
      chatId: "778899",
      command: "/referral",
    });

    for (const command of ["/help", "/status@CadelytBot", "/wallets", "/wallets@CADELYTbot"]) {
      expect(
        parseTelegramActionUpdate({
          ...cmdPayload,
          message: { ...cmdPayload.message, text: command },
        }),
      ).toEqual({
        kind: "command",
        chatId: "778899",
        command: command.split("@")[0],
      });
    }
  });

  it("delegates /start <token> linking correctly", () => {
    const res = parseTelegramActionUpdate(update());
    expect(res).toEqual({
      kind: "link",
      chatId: "424242",
      token: TOKEN,
    });
  });

  it("parses /points without accepting extra command arguments", () => {
    const pointsPayload = {
      update_id: 104,
      message: {
        text: "/points@CADELYTbot",
        chat: { id: 778899, type: "private" },
        from: { id: 778899, is_bot: false },
      },
    };

    expect(parseTelegramActionUpdate(pointsPayload)).toEqual({
      kind: "points_command",
      chatId: "778899",
    });

    expect(
      parseTelegramActionUpdate({
        ...pointsPayload,
        message: { ...pointsPayload.message, text: "/points season-2" },
      }).kind,
    ).toBe("ignored");
  });
});
