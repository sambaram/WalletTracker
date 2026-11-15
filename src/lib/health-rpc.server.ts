/**
 * RPC readiness probe handler.
 *
 * Route: GET /api/health/rpc
 *
 * Purpose: let an uptime monitor distinguish "app is up" from "monitoring
 * actually works". Returns 200 only when the Solana RPC is configured,
 * reachable, authorized, and on mainnet-beta; 503 otherwise so a standard HTTP
 * check turns red.
 *
 * SECURITY: returns no URL, no provider API key, no environment values. Only a
 * coarse status, the redacted host, latency, and a safe explanation.
 */

import { checkRpcReadiness, type RpcReadiness } from "./solana-rpc.server";

export async function handleRpcHealthRequest(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(JSON.stringify({ error: "Method not allowed. Use GET." }), {
      status: 405,
      headers: {
        "content-type": "application/json; charset=utf-8",
        allow: "GET, HEAD",
      },
    });
  }

  let readiness: RpcReadiness;
  try {
    readiness = await checkRpcReadiness();
  } catch {
    // checkRpcReadiness is designed not to throw; this is belt-and-braces so a
    // health endpoint can never itself return an unhandled 500 stack.
    readiness = {
      status: "error",
      host: null,
      latencyMs: null,
      detail: "Readiness probe failed unexpectedly.",
    };
  }

  const healthy = readiness.status === "ok";
  if (!healthy) {
    console.error(`[health-rpc] NOT READY: status=${readiness.status}`);
  }

  return new Response(
    JSON.stringify({
      ok: healthy,
      rpc: readiness,
      timestamp: new Date().toISOString(),
    }),
    {
      status: healthy ? 200 : 503,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    },
  );
}
