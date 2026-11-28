/**
 * CADELYT — PostHog product analytics (browser only).
 *
 * PRIVACY MODEL (must stay true to the cookie banner):
 *  - Nothing is downloaded, initialised, or sent until the visitor explicitly
 *    accepted analytics. "Essential" keeps analytics fully off.
 *  - The PostHog bundle is imported lazily, so a visitor who never accepts
 *    downloads none of it.
 *  - Session replay is OFF by default; opt in with
 *    `VITE_POSTHOG_SESSION_REPLAY="true"` because this product displays other
 *    people's wallet activity.
 *  - Only the PUBLIC project key (`phc_…`) belongs here. A personal API key
 *    (`phx_…`) must never reach a client bundle — that is what the PostHog
 *    setup wizard uses, and it is rejected on purpose below.
 *
 * SSR-SAFE: every entry point tolerates `window === undefined`.
 */

import type { PostHog } from "posthog-js";

/** Same key the consent banner writes. */
export const ANALYTICS_CONSENT_STORAGE_KEY = "cadelyt-cookie-consent";

/** Fired on `window` when the visitor accepts or declines. */
export const ANALYTICS_CONSENT_EVENT = "cadelyt:consent-updated";

export type AnalyticsConsent = "accepted" | "essential";

const DEFAULT_HOST = "https://us.i.posthog.com";
const MAX_EVENT_NAME_LENGTH = 120;

let client: PostHog | null = null;
let initPromise: Promise<PostHog | null> | null = null;

export type PostHogClientConfig = { key: string; host: string };

function readEnv(name: string): string | undefined {
  try {
    const env = import.meta.env as unknown as Record<string, string | undefined>;
    const value = env?.[name];
    return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reads the visitor's stored choice. Returns null when nothing was chosen yet
 * (banner still visible) or when storage is unavailable.
 */
export function readAnalyticsConsent(): AnalyticsConsent | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY);
    if (raw === "accepted" || raw === "essential") return raw;
    return null;
  } catch {
    return null;
  }
}

/** True only after an explicit "Accept". */
export function hasAnalyticsConsent(): boolean {
  return readAnalyticsConsent() === "accepted";
}

/**
 * Resolves the public PostHog configuration.
 *
 * Returns null (analytics disabled, never a crash) when the key is missing or
 * is a personal API key, which must not ship to the browser.
 */
export function getPostHogClientConfig(): PostHogClientConfig | null {
  const key = readEnv("VITE_POSTHOG_KEY") ?? readEnv("VITE_PUBLIC_POSTHOG_KEY");
  if (!key) return null;

  if (key.startsWith("phx_")) {
    console.warn(
      "[analytics] VITE_POSTHOG_KEY looks like a personal API key (phx_…). Use the public project key (phc_…) instead; analytics stays disabled.",
    );
    return null;
  }
  if (!key.startsWith("phc_") && !/^[A-Za-z0-9_-]{20,}$/.test(key)) {
    console.warn(
      "[analytics] VITE_POSTHOG_KEY is not a recognised PostHog project key; analytics stays disabled.",
    );
    return null;
  }

  const host = readEnv("VITE_POSTHOG_HOST") ?? DEFAULT_HOST;
  return { key, host };
}

export function isAnalyticsReady(): boolean {
  return client !== null;
}

/** Test seam: forget the singleton client (does not clear consent). */
export function resetAnalyticsStateForTests(): void {
  client = null;
  initPromise = null;
}

/**
 * Initialises PostHog once, and only with consent. Concurrent callers share one
 * promise so a pageview burst cannot double-initialise the SDK.
 */
export async function initAnalytics(): Promise<PostHog | null> {
  if (typeof window === "undefined") return null;
  if (client) return client;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (!hasAnalyticsConsent()) return null;
    const config = getPostHogClientConfig();
    if (!config) return null;

    try {
      const mod = await import("posthog-js");
      const posthog =
        (mod as unknown as { default?: PostHog }).default ?? (mod as unknown as PostHog);
      if (!posthog || typeof posthog.init !== "function") return null;

      posthog.init(config.key, {
        api_host: config.host,
        // We emit pageviews ourselves so TanStack Router navigation is measured
        // even though the document never fully reloads.
        capture_pageview: false,
        capture_pageleave: true,
        person_profiles: "identified_only",
        disable_session_recording: readEnv("VITE_POSTHOG_SESSION_REPLAY") !== "true",
        autocapture: true,
        persistence: "localStorage+cookie",
      });

      client = posthog;
      return posthog;
    } catch (error) {
      console.warn(
        "[analytics] PostHog failed to initialise:",
        error instanceof Error ? error.message : "unknown_error",
      );
      return null;
    }
  })();

  try {
    return await initPromise;
  } finally {
    initPromise = null;
  }
}

/**
 * Captures one event. Silently no-ops before consent/initialisation, which is
 * what keeps "Essential" truly analytics-free.
 */
export function captureAnalyticsEvent(event: string, properties?: Record<string, unknown>): void {
  if (!client) return;
  const name = typeof event === "string" ? event.trim().slice(0, MAX_EVENT_NAME_LENGTH) : "";
  if (!name) return;
  try {
    client.capture(name, properties);
  } catch {
    // Analytics must never break the UI.
  }
}

/** Records a pageview for the current URL (single-page navigation safe). */
export function capturePageview(pathname?: string): void {
  if (!client) return;
  try {
    client.capture("$pageview", {
      $current_url: typeof window !== "undefined" ? window.location.href : undefined,
      path: pathname,
    });
  } catch {
    // ignore
  }
}

/** Links events to a known identity (wallet address hash / user id). */
export function identifyAnalyticsUser(
  distinctId: string,
  properties?: Record<string, unknown>,
): void {
  if (!client || !distinctId) return;
  try {
    client.identify(distinctId, properties);
  } catch {
    // ignore
  }
}

/** Clears the identity on sign-out so the next session is anonymous. */
export function resetAnalytics(): void {
  if (!client) return;
  try {
    client.reset();
  } catch {
    // ignore
  }
}
