import { createFileRoute } from "@tanstack/react-router";
import { handleTelegramLoginRequest } from "@/lib/telegram-login.server";

export const Route = createFileRoute("/api/telegram-login")({
  server: {
    handlers: {
      GET: async ({ request }) => handleTelegramLoginRequest(request),
    },
  },
});
