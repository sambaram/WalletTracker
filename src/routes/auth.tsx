import {
  createFileRoute,
  Link,
  useNavigate,
  redirect,
  Outlet,
  useRouterState,
} from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getAuthCallbackUrl } from "@/lib/auth-origin";
import { WalletConnectModal } from "@/components/wallet/WalletConnectModal";
import { Wallet } from "lucide-react";

export const authSearchSchema = z.object({
  mode: z
    .enum(["signin", "signup", "login", "reset"])
    .optional()
    .transform((val) => (val === "login" ? ("signin" as const) : val)),
});

// Google OAuth connects to Supabase Auth with provider: "google" and environment-aware redirectTo.
// Can be toggled via VITE_GOOGLE_AUTH_ENABLED if needed.
export const GOOGLE_AUTH_ENABLED =
  typeof import.meta !== "undefined" && import.meta.env
    ? import.meta.env["VITE_GOOGLE_AUTH_ENABLED"] !== "false"
    : true;

export const Route = createFileRoute("/auth")({
  validateSearch: authSearchSchema,
  beforeLoad: async ({ search, location }) => {
    // If navigating to /auth/callback or other child routes, do not intercept or redirect
    if (location.pathname.startsWith("/auth/callback")) {
      return;
    }
    // If in password recovery / reset mode, allow staying on /auth to complete reset
    if (search.mode === "reset") return;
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
      { name: "description", content: "Sign in, create your account, or manage your CADELYT security credentials." },
      { property: "og:title", content: "Authentication — CADELYT" },
      { property: "og:description", content: "Access your CADELYT account and watchlist." },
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
  const { mode } = Route.useSearch();
  const signup = mode === "signup";
  const isReset = mode === "reset";
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [submittedSignup, setSubmittedSignup] = useState(false);
  const [checkingRecoverySession, setCheckingRecoverySession] = useState(isReset);
  const [hasValidRecoverySession, setHasValidRecoverySession] = useState(false);
  const [walletModalOpen, setWalletModalOpen] = useState(false);

  useEffect(() => {
    let mounted = true;
    if (isReset) {
      supabase.auth.getSession().then(({ data, error }) => {
        if (!mounted) return;
        if (error || !data.session) {
          setHasValidRecoverySession(false);
          setCheckingRecoverySession(false);
          toast.error("No active recovery session found. Please request a new password reset link.");
          navigate({ to: "/auth", search: { mode: "signin" } });
        } else {
          setHasValidRecoverySession(true);
          setCheckingRecoverySession(false);
        }
      });
      return () => {
        mounted = false;
      };
    }

    // When not in password recovery, redirect authenticated users to dashboard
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
  }, [isReset, navigate]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = signup
      ? await supabase.auth.signUp({ email, password, options: { emailRedirectTo: getAuthCallbackUrl() } })
      : await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (res.error) {
      toast.error(res.error.message);
      return;
    }
    if (signup && !res.data.session) {
      // Preserve Supabase email-enumeration protection (CWE-204):
      // Return identical generic guidance whether the email is new or previously registered.
      // This prevents attackers from probing arbitrary email addresses to see if accounts exist.
      setSubmittedSignup(true);
      toast.success("Registration request received. Please check your inbox for instructions.");
      return;
    }
    navigate({ to: "/dashboard" });
  }

  async function handlePasswordUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) {
      toast.error("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      toast.error("Passwords do not match.");
      return;
    }
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Password updated successfully. Session authenticated.");
    navigate({ to: "/dashboard" });
  }

  async function google() {
    if (!GOOGLE_AUTH_ENABLED) {
      toast.error("Google sign-in is disabled. Please sign in with email and password.");
      return;
    }
    setBusy(true);
    const callbackUrl = getAuthCallbackUrl();
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: callbackUrl },
    });
    setBusy(false);
    if (error) {
      if (
        error.message?.toLowerCase().includes("not enabled") ||
        (error as { code?: string }).code === "validation_failed" ||
        (error as { status?: number }).status === 400
      ) {
        toast.error(
          "Google sign-in is not enabled in Supabase project settings. Please sign in with email and password."
        );
      } else {
        toast.error("Google sign-in failed: " + error.message);
      }
    }
  }

  async function reset() {
    if (!email) {
      toast.error("Enter your email first.");
      return;
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: getAuthCallbackUrl() });
    if (error) toast.error(error.message);
    else toast.success("Password reset email dispatched. If the address is registered, check your inbox.");
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6">
      <div className="surface rise w-full max-w-sm p-8">
        <Link to="/" className="text-[15px] font-semibold tracking-[0.18em]">CADELYT</Link>

        {isReset ? (
          checkingRecoverySession ? (
            <div className="py-8 text-center space-y-3">
              <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
              <p className="text-xs text-muted-foreground">Verifying recovery credentials...</p>
            </div>
          ) : hasValidRecoverySession ? (
            <div>
              <h1 className="mt-6 text-2xl font-semibold">Set new password</h1>
              <p className="mt-2 text-xs text-muted-foreground">
                Enter your new password below to complete recovery.
              </p>
              <form onSubmit={handlePasswordUpdate} className="mt-6 space-y-4">
                <div>
                  <Label htmlFor="pw">New Password</Label>
                  <Input
                    id="pw"
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-1.5"
                  />
                </div>
                <div>
                  <Label htmlFor="confirm-pw">Confirm Password</Label>
                  <Input
                    id="confirm-pw"
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="mt-1.5"
                  />
                </div>
                <Button type="submit" disabled={busy} className="press w-full">
                  {busy ? "Updating..." : "Update password"}
                </Button>
              </form>
              <div className="mt-6 text-center text-sm text-muted-foreground">
                <Link to="/auth" search={{ mode: "signin" }} className="hover:text-foreground">
                  Back to Sign in
                </Link>
              </div>
            </div>
          ) : null
        ) : (
          <div>
            <h1 className="mt-6 text-2xl font-semibold">{signup ? "Create your account" : "Welcome back"}</h1>

            {/* Primary Solana Wallet Sign-In */}
            <div className="mt-5">
              <Button
                type="button"
                onClick={() => setWalletModalOpen(true)}
                disabled={busy}
                className="press w-full h-10 rounded-xl bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 cursor-pointer shadow-sm hover:opacity-95"
              >
                <Wallet className="h-4 w-4" />
                <span>Sign in with Solana</span>
                <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-black/25 text-white/90">
                  Phantom • Solflare
                </span>
              </Button>
            </div>

            <div className="relative my-4">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-border" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-background px-2 text-muted-foreground font-mono text-[10px]">
                  or continue with
                </span>
              </div>
            </div>
            <form onSubmit={submit} className="mt-6 space-y-4">
              <div>
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5"
                />
              </div>
              <div>
                <Label htmlFor="pw">Password</Label>
                <Input
                  id="pw"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1.5"
                />
              </div>
              <Button type="submit" disabled={busy} className="press w-full">
                {busy ? "Processing..." : signup ? "Create account" : "Sign in"}
              </Button>
            </form>

            {submittedSignup && (
              <div className="mt-4 rounded-md border border-border bg-card p-4 text-xs text-muted-foreground space-y-2">
                <p className="font-medium text-foreground">Registration request received</p>
                <p>
                  If this email is new to CADELYT, a verification link has been sent to confirm your account.
                </p>
                <p>
                  If you already have an account, no new email was sent. Please{" "}
                  <Link to="/auth" search={{ mode: "signin" }} className="underline text-foreground">
                    Sign in
                  </Link>{" "}
                  or use{" "}
                  <button type="button" onClick={reset} className="underline text-foreground">
                    Forgot password
                  </button>
                  .
                </p>
              </div>
            )}

            {GOOGLE_AUTH_ENABLED && (
              <Button
                type="button"
                variant="outline"
                onClick={google}
                disabled={busy}
                className="press mt-3 w-full"
              >
                Continue with Google
              </Button>
            )}

            <div className="mt-6 flex justify-between text-sm text-muted-foreground">
              <Link to="/auth" search={{ mode: signup ? "signin" : "signup" }} className="hover:text-foreground">
                {signup ? "Have an account? Sign in" : "New here? Create account"}
              </Link>
              {!signup && <button onClick={reset} className="hover:text-foreground">Forgot password</button>}
            </div>
          </div>
        )}
        <WalletConnectModal open={walletModalOpen} onOpenChange={setWalletModalOpen} isSignInFlow={true} onSuccess={() => navigate({ to: "/dashboard" })} />
      </div>
    </div>
  );
}
