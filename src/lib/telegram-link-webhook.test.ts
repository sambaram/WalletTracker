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

  it("parses valid inline keyboard Snipe callback queries", () => {
    const cbPayload = {
      update_id: 99,
      callback_query: {
        id: "cb_snipe_101",
        data: `snipe:${mint}:0.5`,
        message: {
          chat: { id: 778899 },
        },
      },
    };

    const res = parseTelegramActionUpdate(cbPayload);
    expect(res).toEqual({
      kind: "callback_snipe",
      id: "cb_snipe_101",
      chatId: "778899",
      tokenMint: mint,
      amountSol: 0.5,
    });
  });

  it("parses callback_query with custom snipe action", () => {
    const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    const cbPayload = {
      update_id: 99,
      callback_query: {
        id: "cb_snipe_custom_102",
        data: `snipe:${mint}:custom`,
        message: {
          chat: { id: 778899 },
        },
      },
    };

    const res = parseTelegramActionUpdate(cbPayload);
    expect(res).toEqual({
      kind: "callback_snipe_custom",
      id: "cb_snipe_custom_102",
      chatId: "778899",
      tokenMint: mint,
    });
  });

  it("parses /snipe <mint> <amount> custom command", () => {
    const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    const snipePayload = {
      update_id: 103,
      message: {
        text: `/snipe ${mint} 3.75`,
        chat: { id: 778899, type: "private" },
        from: { id: 778899, is_bot: false },
      },
    };

    const res = parseTelegramActionUpdate(snipePayload);
    expect(res).toEqual({
      kind: "snipe_command",
      chatId: "778899",
      tokenMint: mint,
      amountSol: 3.75,
    });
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

  it("parses /referral and /help commands", () => {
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
