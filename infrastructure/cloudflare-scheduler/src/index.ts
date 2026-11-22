export interface Env {
  CADELYT_API_URL?: string;
  SYNC_BATCH_LIMIT?: string;
  CRON_SECRET: string;
}

export interface SyncResponse {
  ok: boolean;
  timestamp: string;
  processed?: number;
  error?: string;
}

export async function dispatchCronSync(
  env: Env,
  triggerSource: string,
): Promise<{ status: number; body: string }> {
  const baseUrl = (env.CADELYT_API_URL || "https://cadelyt.com").replace(/\/+$/, "");
  const targetUrl = `${baseUrl}/api/cron/sync-wallets`;
  const secret = env.CRON_SECRET;

  if (!secret) {
    console.error(`[cadelyt-scheduler] Missing CRON_SECRET in environment for ${triggerSource}`);
    return { status: 500, body: JSON.stringify({ error: "Missing CRON_SECRET configuration" }) };
  }

  const batchLimit = parseInt(env.SYNC_BATCH_LIMIT || "10", 10) || 10;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 55_000); // 55s timeout before Cloudflare 60s hard ceiling

  const startTime = Date.now();
  console.log(`[cadelyt-scheduler] Triggering ${triggerSource} -> ${targetUrl} (limit=${batchLimit})`);

  try {
    const response = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${secret}`,
        "User-Agent": `cadelyt-cloudflare-scheduler/1.0 (${triggerSource})`,
      },
      body: JSON.stringify({ limit: batchLimit }),
      signal: controller.signal,
    });

    const elapsedMs = Date.now() - startTime;
    const responseText = await response.text();

    if (response.ok) {
      console.log(`[cadelyt-scheduler] Success (${response.status}) in ${elapsedMs}ms: ${responseText.slice(0, 200)}`);
    } else {
      console.warn(`[cadelyt-scheduler] Non-2xx response (${response.status}) in ${elapsedMs}ms: ${responseText.slice(0, 200)}`);
    }

    return { status: response.status, body: responseText };
  } catch (err: unknown) {
    const elapsedMs = Date.now() - startTime;
    const isAbort = err instanceof Error && err.name === "AbortError";
    const errorMsg = isAbort
      ? `Request timed out after ${elapsedMs}ms`
      : err instanceof Error
      ? err.message
      : "Network error";
    console.error(`[cadelyt-scheduler] Failure in ${elapsedMs}ms: ${errorMsg}`);
    return { status: 504, body: JSON.stringify({ error: errorMsg, elapsedMs }) };
  } finally {
    clearTimeout(timeoutId);
  }
}

export default {
  /**
   * Cloudflare Cron Trigger handler.
   * Runs every 5 minutes based on wrangler.jsonc crons trigger.
   */
  async scheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    const cronTime = new Date(controller.scheduledTime).toISOString();
    ctx.waitUntil(
      dispatchCronSync(env, `cron:${controller.cron || "*/5 * * * *"}:${cronTime}`)
    );
  },

  /**
   * HTTP handler for manual invocation, health checks, or webhook testing.
   */
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);

    // Health check endpoint
    if (url.pathname === "/health" || url.pathname === "/") {
      return new Response(
        JSON.stringify({
          service: "cadelyt-cron-scheduler",
          status: "healthy",
          target: env.CADELYT_API_URL || "https://cadelyt.com",
          schedule: "*/5 * * * *",
          timestamp: new Date().toISOString(),
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    // Manual test trigger endpoint (protected by CRON_SECRET)
    if (url.pathname === "/trigger") {
      const authHeader = request.headers.get("Authorization");
      const providedToken = authHeader?.replace(/^Bearer\s+/i, "");

      if (!providedToken || providedToken !== env.CRON_SECRET) {
        return new Response(JSON.stringify({ error: "Unauthorized manual trigger" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }

      const result = await dispatchCronSync(env, "manual:http");
      return new Response(result.body, {
        status: result.status,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response("Not Found", { status: 404 });
  },
};
