import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode } from "react";
import { PostHogProvider, usePostHog } from "@posthog/react";

import appCss from "../styles.css?url";
import { Toaster } from "@/components/ui/sonner";
import { SmoothScrollProvider } from "@/components/site/SmoothScrollProvider";
import { CookieConsentBanner } from "@/components/site/CookieConsentBanner";
import { supabase } from "@/integrations/supabase/client";

const posthogToken = import.meta.env["VITE_PUBLIC_POSTHOG_PROJECT_TOKEN"];
const posthogHost = import.meta.env["VITE_PUBLIC_POSTHOG_HOST"];

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

function CapturingErrorComponent(props: ErrorComponentProps) {
  const posthog = usePostHog();

  useEffect(() => {
    posthog.captureException(props.error);
  }, [posthog, props.error]);

  return <ErrorComponent {...props} />;
}

function PostHogIdentity() {
  const posthog = usePostHog();
  const distinctIdRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;

    const syncIdentity = async () => {
      const { data } = await supabase.auth.getSession();
      if (!active) return;

      const walletAddress =
        typeof data.session?.user.user_metadata?.["wallet_address"] === "string"
          ? data.session.user.user_metadata["wallet_address"]
          : window.localStorage.getItem("cadelyt_wallet_address");
      const distinctId = data.session?.user.id ?? (walletAddress ? `wallet:${walletAddress}` : null);

      if (!distinctId) {
        if (distinctIdRef.current) {
          posthog.reset();
          distinctIdRef.current = null;
        }
        return;
      }

      if (distinctIdRef.current === distinctId) return;

      if (distinctIdRef.current) {
        posthog.reset();
      }

      const personProperties: Record<string, string> = {};
      if (walletAddress) personProperties["wallet_address"] = walletAddress;
      if (data.session?.user.email) personProperties["email"] = data.session.user.email;

      posthog.identify(distinctId, personProperties);
      distinctIdRef.current = distinctId;
    };

    void syncIdentity();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(() => {
      void syncIdentity();
    });

    window.addEventListener("storage", syncIdentity);
    window.addEventListener("cadelyt:wallet-connected", syncIdentity);

    return () => {
      active = false;
      subscription.unsubscribe();
      window.removeEventListener("storage", syncIdentity);
      window.removeEventListener("cadelyt:wallet-connected", syncIdentity);
    };
  }, [posthog]);

  return null;
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "CADELYT" },
      { name: "description", content: "CADELYT - Solana Wallet Intelligence and Activity Monitoring" },
      { name: "author", content: "CADELYT" },
      { property: "og:title", content: "CADELYT" },
      { property: "og:description", content: "Solana Wallet Intelligence and Activity Monitoring" },
      { property: "og:type", content: "website" },
      { property: "og:image", content: "/og-image.png" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:image", content: "/og-image.png" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      {
        rel: "stylesheet",
        href: "/vendor/lenis.css",
      },
      { rel: "icon", href: "/favicon.ico", sizes: "any" },
      { rel: "icon", href: "/favicon-32x32.png", type: "image/png", sizes: "32x32" },
      { rel: "icon", href: "/favicon-16x16.png", type: "image/png", sizes: "16x16" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png", sizes: "180x180" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent:
    posthogToken && posthogHost ? CapturingErrorComponent : ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  if (!posthogToken || !posthogHost) {
    const missingVariable = posthogToken
      ? "VITE_PUBLIC_POSTHOG_HOST"
      : "VITE_PUBLIC_POSTHOG_PROJECT_TOKEN";
    const message = `${missingVariable} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missingVariable} is configured`;

    if (import.meta.env.DEV) {
      if (typeof window === "undefined") {
        console.warn(message);
      } else {
        throw new Error(message);
      }
    }
  }

  return (
    <html lang="en" className="dark">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Italiana&family=Plus+Jakarta+Sans:wght@300;400;500;600;700&family=Space+Grotesk:wght@300;400;500;600&display=swap" rel="stylesheet" />
        <script src="/vendor/lenis.min.js"></script>
        <HeadContent />
      </head>
      <body>
        {posthogToken && posthogHost ? (
          <PostHogProvider
            apiKey={posthogToken}
            options={{
              api_host: posthogHost,
              capture_exceptions: true,
              debug: import.meta.env.DEV,
              tracing_headers:
                typeof window !== "undefined" ? [window.location.hostname] : [],
            }}
          >
            <PostHogIdentity />
            {children}
          </PostHogProvider>
        ) : (
          children
        )}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <SmoothScrollProvider />
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
      <CookieConsentBanner />
      <Toaster />
    </QueryClientProvider>
  );
}
