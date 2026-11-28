import { useEffect, useRef } from "react";
import { useRouterState } from "@tanstack/react-router";
import {
  ANALYTICS_CONSENT_EVENT,
  capturePageview,
  hasAnalyticsConsent,
  initAnalytics,
} from "@/lib/analytics";

/**
 * Mounts PostHog after consent and reports TanStack Router navigations as
 * pageviews (the document never reloads between routes).
 *
 * Renders nothing and never blocks the tree: if a visitor declines, no SDK is
 * downloaded and every call becomes a no-op.
 */
export function AnalyticsProvider() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const lastReportedPath = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const boot = () => {
      void initAnalytics();
    };

    boot();
    // The banner writes localStorage and emits this event; "storage" covers a
    // second tab that answered the prompt.
    window.addEventListener(ANALYTICS_CONSENT_EVENT, boot);
    window.addEventListener("storage", boot);
    return () => {
      window.removeEventListener(ANALYTICS_CONSENT_EVENT, boot);
      window.removeEventListener("storage", boot);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!hasAnalyticsConsent()) return;
    if (lastReportedPath.current === pathname) return;

    let cancelled = false;
    void initAnalytics().then((client) => {
      if (cancelled || !client || lastReportedPath.current === pathname) return;
      lastReportedPath.current = pathname;
      capturePageview(pathname);
    });

    return () => {
      cancelled = true;
    };
  }, [pathname]);

  return null;
}
