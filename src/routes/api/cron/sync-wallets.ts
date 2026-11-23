import { createFileRoute } from "@tanstack/react-router";
import { handleCronSyncRequest } from "@/lib/cron-endpoint.server";

export const Route = createFileRoute("/api/cron/sync-wallets")({
  server: {
    handlers: {
      GET: async ({ request }) => handleCronSyncRequest(request),
      POST: async ({ request }) => handleCronSyncRequest(request),
    },
  },
});
