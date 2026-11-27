import { createFileRoute } from "@tanstack/react-router";
import { handleQuickNodeStreamRequest } from "@/lib/quicknode-stream.server";

export const Route = createFileRoute("/api/webhooks/quicknode-stream")({
  server: {
    handlers: {
      POST: async ({ request }) => handleQuickNodeStreamRequest(request),
    },
  },
});
