/**
 * Environment-aware auth origin and callback URL helper.
 *
 * Requirements:
 * - Local development: preserve actual localhost origin (e.g. http://localhost:3000)
 * - Vercel Preview: derive dynamically from current browser origin (window.location.origin)
 * - Production: enforce canonical origin https://cadelyt.com
 * - SSR safe: returns default production origin or fallback if window is undefined.
 */

export const PRODUCTION_ORIGIN = "https://cadelyt.com";
export const AUTH_CALLBACK_PATH = "/auth/callback";

export function isLocalhost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname.endsWith(".localhost")
  );
}

export function isProductionHostname(hostname: string): boolean {
  return hostname === "cadelyt.com" || hostname === "www.cadelyt.com";
}

/**
 * Resolves the base origin for auth redirects based on the current environment.
 * If fallbackOrigin is provided (or in browser context), respects localhost and dynamic preview origins.
 */
export function getAuthBaseOrigin(customLocation?: { origin: string; hostname: string }): string {
  // If customLocation is passed (e.g. in tests or injected)
  if (customLocation) {
    if (isLocalhost(customLocation.hostname)) {
      return customLocation.origin;
    }
    if (isProductionHostname(customLocation.hostname)) {
      return PRODUCTION_ORIGIN;
    }
    // Dynamic preview or custom deployment domain
    return customLocation.origin;
  }

  // Browser environment
  if (typeof window !== "undefined" && window.location) {
    const { origin, hostname } = window.location;
    if (isLocalhost(hostname)) {
      return origin;
    }
    if (isProductionHostname(hostname)) {
      return PRODUCTION_ORIGIN;
    }
    // Any preview domain (e.g. *.vercel.app)
    return origin;
  }

  // Server-side (SSR) default: check process.env for development or canonical production
  if (typeof process !== "undefined" && process.env) {
    if (process.env["NODE_ENV"] === "development") {
      return "http://localhost:3000";
    }
  }

  return PRODUCTION_ORIGIN;
}

/**
 * Constructs the full auth callback URL (e.g., https://.../auth/callback).
 */
export function getAuthCallbackUrl(customLocation?: { origin: string; hostname: string }): string {
  const base = getAuthBaseOrigin(customLocation).replace(/\/+$/, "");
  return `${base}${AUTH_CALLBACK_PATH}`;
}
