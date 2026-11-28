import { PostHog } from "posthog-node";

let posthogLogClient: PostHog | null | undefined;
let hasWarnedAboutMissingConfig = false;

function getPostHogLogClient(): PostHog | null {
  if (posthogLogClient !== undefined) return posthogLogClient;

  const token =
    process.env["VITE_PUBLIC_POSTHOG_PROJECT_TOKEN"] ??
    import.meta.env["VITE_PUBLIC_POSTHOG_PROJECT_TOKEN"];
  const host =
    process.env["VITE_PUBLIC_POSTHOG_HOST"] ?? import.meta.env["VITE_PUBLIC_POSTHOG_HOST"];

  if (!token || !host) {
    posthogLogClient = null;
    if (import.meta.env.DEV && !hasWarnedAboutMissingConfig) {
      hasWarnedAboutMissingConfig = true;
      if (!token) {
        console.warn(
          "VITE_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once VITE_PUBLIC_POSTHOG_PROJECT_TOKEN is configured",
        );
      }
      if (!host) {
        console.warn(
          "VITE_PUBLIC_POSTHOG_HOST variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once VITE_PUBLIC_POSTHOG_HOST is configured",
        );
      }
    }
    return posthogLogClient;
  }

  posthogLogClient = new PostHog(token, {
    host,
    logs: { serviceName: "entire-page-pixel-catcher-server" },
  });
  return posthogLogClient;
}

export function logPostHogServerInfo(
  body: string,
  attributes: Record<string, string | number | boolean>,
) {
  getPostHogLogClient()?.logger.info(body, attributes);
}

export function logPostHogServerError(
  body: string,
  attributes: Record<string, string | number | boolean>,
) {
  getPostHogLogClient()?.logger.error(body, attributes);
}
