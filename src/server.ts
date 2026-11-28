import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { logPostHogServerError, logPostHogServerInfo } from "./lib/posthog-logs.server";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/api/telegram/webhook" || url.pathname === "/api/telegram-webhook") {
        const { handleTelegramWebhookRequest } = await import("./lib/telegram-webhook.server");
        return await handleTelegramWebhookRequest(request);
      }

      if (url.pathname === "/api/cron/sync-wallets") {
        const { handleCronSyncRequest } = await import("./lib/cron-endpoint.server");
        return await handleCronSyncRequest(request);
      }

      if (url.pathname === "/api/health/rpc") {
        const { handleRpcHealthRequest } = await import("./lib/health-rpc.server");
        return await handleRpcHealthRequest(request);
      }

      if (url.pathname === "/api/rpc-economy") {
        const { handleRpcEconomyRequest } = await import("./lib/rpc-economy-endpoint.server");
        return await handleRpcEconomyRequest(request);
      }

      if (url.pathname === "/api/live-activity") {
        const { handleLiveActivityStreamRequest } =
          await import("./lib/live-activity-stream.server");
        return await handleLiveActivityStreamRequest(request);
      }

      if (url.pathname === "/api/webhooks/quicknode-stream") {
        const { handleQuickNodeStreamRequest } = await import("./lib/quicknode-stream.server");
        return await handleQuickNodeStreamRequest(
          request,
          ctx as { waitUntil?: (p: Promise<unknown>) => void },
        );
      }

      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      const normalizedResponse = await normalizeCatastrophicSsrResponse(response);
      logPostHogServerInfo("tanstack_request_completed", {
        request_method: request.method,
        response_status: normalizedResponse.status,
        route_group: "tanstack_start",
      });
      return normalizedResponse;
    } catch (error) {
      logPostHogServerError("tanstack_request_failed", {
        request_method: request.method,
        route_group: "tanstack_start",
      });
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
