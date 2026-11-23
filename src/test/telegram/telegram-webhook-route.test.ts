import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Route } from "@/routes/api/telegram-webhook";
import { handleTelegramWebhookRequest } from "@/lib/telegram-webhook.server";

const SECRET = "telegram_test_webhook_secret";

function webhookRequest(secret = SECRET) {
  return new Request("https://cadelyt.local/api/telegram-webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Telegram-Bot-Api-Secret-Token": secret,
    },
    body: JSON.stringify({ update_id: 1 }),
  });
}

describe("Telegram webhook route", () => {
  const originalSecret = process.env["TELEGRAM_WEBHOOK_SECRET"];

  beforeEach(() => {
    process.env["TELEGRAM_WEBHOOK_SECRET"] = SECRET;
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env["TELEGRAM_WEBHOOK_SECRET"];
    } else {
      process.env["TELEGRAM_WEBHOOK_SECRET"] = originalSecret;
    }
  });

  it("exposes the CADELYT webhook handler as the route POST implementation", async () => {
    const routeHandler = (
      Route.options as typeof Route.options & {
        server: { handlers: { POST: typeof handleTelegramWebhookRequest } };
      }
    ).server.handlers.POST;

    expect(routeHandler).toBeTypeOf("function");

    const response = await routeHandler({ request: webhookRequest() } as never);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      status: "ignored",
    });
  });

  it("rejects a payload with the wrong secret without processing it", async () => {
    const response = await handleTelegramWebhookRequest(webhookRequest("wrong-secret"));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      ok: false,
      error: "Unauthorized",
    });
  });
});
