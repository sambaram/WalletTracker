import { createFileRoute } from "@tanstack/react-router";
import { handleTelegramWebhookRequest } from "@/lib/telegram-webhook.server";

export const Route = createFileRoute("/api/telegram-webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => handleTelegramWebhookRequest(request),
    },
  },
});
