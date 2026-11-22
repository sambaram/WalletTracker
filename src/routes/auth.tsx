import {
  createFileRoute,
  Link,
  useNavigate,
  redirect,
  Outlet,
  useRouterState,
} from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { WalletConnectModal } from "@/components/wallet/WalletConnectModal";

export const authSearchSchema = z.object({
  mode: z
    .enum(["signin", "signup", "login", "reset"])
    .optional()
    .transform((val) => (val === "login" ? ("signin" as const) : val)),
});

// Google OAuth is disabled in favor of wallet-first Solana authentication.
export const GOOGLE_AUTH_ENABLED = false;

export const Route = createFileRoute("/auth")({
  validateSearch: authSearchSchema,
  beforeLoad: async ({ location }) => {
    // If navigating to /auth/callback or other child routes, do not intercept or redirect
    if (location.pathname.startsWith("/auth/callback")) {
      return;
    }

    // 1. Check if already connected via Solana wallet
    if (typeof window !== "undefined") {
      const walletAddr = localStorage.getItem("cadelyt_wallet_address");
      if (walletAddr) {
        throw redirect({ to: "/dashboard" });
      }
    }

    // 2. Check Supabase session
    if (typeof supabase?.auth?.getSession === "function") {
      const { data } = await supabase.auth.getSession();
      if (data?.session) {
        throw redirect({ to: "/dashboard" });
      }
    }
  },
  head: () => ({
    meta: [
      { title: "Authentication — CADELYT" },
      { name: "description", content: "Connect your Solana wallet to access CADELYT." },
      { property: "og:title", content: "Authentication — CADELYT" },
      { property: "og:description", content: "Access your CADELYT account and watchlist with your wallet." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthLayout,
});

function AuthLayout() {
  const routerState = useRouterState();
  if (routerState.location.pathname.startsWith("/auth/callback")) {
    return <Outlet />;
  }
  return <AuthPage />;
}

function AuthPage() {
  const navigate = useNavigate();
  const [walletModalOpen, setWalletModalOpen] = useState(false);

  useEffect(() => {
    let mounted = true;

    // Redirect connected wallet users immediately to dashboard
    if (typeof window !== "undefined") {
      const walletAddr = localStorage.getItem("cadelyt_wallet_address");
      if (walletAddr) {
        navigate({ to: "/dashboard" });
        return;
      }
    }

    // Redirect authenticated Supabase users to dashboard
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      if (data?.session) {
        navigate({ to: "/dashboard" });
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      if (session) {
        navigate({ to: "/dashboard" });
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [navigate]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6">
      <div className="surface rise w-full max-w-sm p-8">
        <Link to="/" className="text-[15px] font-semibold tracking-[0.18em]">
          CADELYT
        </Link>
        <div>
          <h1 className="mt-6 text-2xl font-semibold">Connect Wallet</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Connect your Solana wallet to access CADELYT.
          </p>

          <Button
            type="button"
            onClick={() => setWalletModalOpen(true)}
            className="press mt-6 w-full"
          >
            Connect Wallet
          </Button>
        </div>

        <WalletConnectModal
          open={walletModalOpen}
          onOpenChange={setWalletModalOpen}
          isSignInFlow={true}
          onSuccess={() => {
            navigate({ to: "/dashboard" });
            if (typeof window !== "undefined") {
              window.location.assign("/dashboard");
            }
          }}
        />
      </div>
    </div>
  );
}
