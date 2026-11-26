import { useEffect, useRef, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { issueLiveActivityTicket } from "@/lib/live-activity-ticket.functions";
import type { ActivityRow } from "@/lib/activity.functions";

export type LiveConnectionStatus = "connecting" | "live" | "reconnecting" | "polling" | "offline";

const DEFAULT_POLL_INTERVAL_MS = 60_000;
const SSE_RECOVERY_RETRY_MS = 180_000;

export interface UseLiveActivityOptions {
  walletId: string;
  address: string;
  enabled?: boolean;
  pollIntervalMs?: number;
  onNewActivity: (row: ActivityRow) => void;
  onGapRecovery: () => Promise<void>;
}

export function useLiveActivity({
  walletId,
  address,
  enabled = true,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  onNewActivity,
  onGapRecovery,
}: UseLiveActivityOptions) {
  const [status, setStatus] = useState<LiveConnectionStatus>("connecting");
  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const reconnectTimerRef = useRef<any>(null);
  const pollingTimerRef = useRef<any>(null);
  const hasConnectedOnceRef = useRef(false);
  const broadcastRef = useRef<BroadcastChannel | null>(null);

  // Broadcast channel for multi-tab coordination
  useEffect(() => {
    if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") {
      return undefined;
    }

    try {
      const channel = new BroadcastChannel("cadelyt-activity-sync");
      broadcastRef.current = channel;

      channel.onmessage = (event) => {
        if (event.data?.type === "ACTIVITY_DETECTED" && event.data?.walletId === walletId) {
          if (event.data?.row) {
            onNewActivity(event.data.row);
          } else {
            onGapRecovery();
          }
        }
      };

      return () => {
        channel.close();
        broadcastRef.current = null;
      };
    } catch {
      return undefined;
    }
  }, [walletId, onNewActivity, onGapRecovery]);

  const broadcastActivity = useCallback((row: ActivityRow) => {
    if (broadcastRef.current) {
      try {
        broadcastRef.current.postMessage({
          type: "ACTIVITY_DETECTED",
          walletId,
          signature: row.signature,
          row,
        });
      } catch {
        // Ignore broadcast post error
      }
    }
  }, [walletId]);

  // Connect via SSE to server-side QuickNode listener
  const connectSSE = useCallback(async () => {
    if (!enabled || !walletId) return;

    // SECURITY: the browser must never place its session JWT in a URL. EventSource
    // cannot send an Authorization header, so we exchange the authenticated
    // session for a short-lived, single-use, wallet-bound ticket and put only
    // that opaque value in the query string. See stream-ticket.server.ts.
    let ticket: string | undefined;
    try {
      // Ensure a session exists before requesting a ticket; the server function
      // authenticates via the Authorization header attached by the SDK.
      const { data: sessionData } = await supabase.auth.getSession();
      const hasWalletAuth = typeof window !== "undefined" && Boolean(localStorage.getItem("cadelyt_wallet_address"));
      if (!sessionData.session?.access_token && !hasWalletAuth) {
        setStatus("polling");
        return;
      }
      const issued = await issueLiveActivityTicket({ data: { walletId } });
      if (!issued.ok) {
        setStatus("polling");
        return;
      }
      ticket = issued.ticket;
    } catch {
      setStatus("polling");
      return;
    }

    if (!ticket) {
      setStatus("polling");
      return;
    }

    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }

    setStatus(hasConnectedOnceRef.current ? "reconnecting" : "connecting");

    const sseUrl = `/api/live-activity?walletId=${encodeURIComponent(walletId)}&ticket=${encodeURIComponent(ticket)}`;
    const es = new EventSource(sseUrl);
    eventSourceRef.current = es;

    es.addEventListener("connected", () => {
      setStatus("live");
      const wasReconnecting = hasConnectedOnceRef.current;
      hasConnectedOnceRef.current = true;
      reconnectAttemptsRef.current = 0;

      // If reconnecting after a drop, perform gap recovery to fetch any missed transactions
      if (wasReconnecting) {
        onGapRecovery();
      }
    });

    es.addEventListener("activity", (e) => {
      try {
        const row = JSON.parse(e.data) as ActivityRow;
        onNewActivity(row);
        broadcastActivity(row);
      } catch (err) {
        console.error("Failed to parse live activity payload:", err);
      }
    });

    es.onerror = () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }

      reconnectAttemptsRef.current += 1;
      const attempts = reconnectAttemptsRef.current;

      if (attempts <= 3) {
        setStatus("reconnecting");
        const delay = Math.min(1000 * Math.pow(2, attempts - 1), 5000);
        reconnectTimerRef.current = setTimeout(() => {
          connectSSE();
        }, delay);
      } else {
        // Fallback to foreground polling
        setStatus("polling");
      }
    };
  }, [enabled, walletId, onNewActivity, onGapRecovery, broadcastActivity]);

  // Foreground polling fallback (60s default interval while tab is visible to protect RPC credits)
  // Plus periodic SSE re-upgrade attempt every 3 minutes in case serverless SSE hit maxDuration.
  useEffect(() => {
    if (status !== "polling" || !enabled) {
      if (pollingTimerRef.current) {
        clearInterval(pollingTimerRef.current);
        pollingTimerRef.current = null;
      }
      return;
    }

    function pollIfVisible() {
      if (document.visibilityState === "visible") {
        onGapRecovery();
      }
    }

    pollingTimerRef.current = setInterval(pollIfVisible, pollIntervalMs);

    const sseUpgradeTimer = setInterval(() => {
      if (document.visibilityState === "visible") {
        reconnectAttemptsRef.current = 0;
        connectSSE();
      }
    }, SSE_RECOVERY_RETRY_MS);

    return () => {
      if (pollingTimerRef.current) {
        clearInterval(pollingTimerRef.current);
        pollingTimerRef.current = null;
      }
      clearInterval(sseUpgradeTimer);
    };
  }, [status, enabled, pollIntervalMs, onGapRecovery, connectSSE]);

  // Handle visibility changes: pause polling when hidden, reconnect SSE when visible
  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState === "visible") {
        if (status === "polling" || status === "reconnecting" || status === "offline") {
          reconnectAttemptsRef.current = 0;
          connectSSE();
        }
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [status, connectSSE]);

  // Master connection lifecycle
  useEffect(() => {
    hasConnectedOnceRef.current = false;
    reconnectAttemptsRef.current = 0;
    connectSSE();

    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (pollingTimerRef.current) {
        clearInterval(pollingTimerRef.current);
        pollingTimerRef.current = null;
      }
    };
  }, [connectSSE]);

  return {
    status,
    reconnect: () => {
      reconnectAttemptsRef.current = 0;
      connectSSE();
    },
  };
}
