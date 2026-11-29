import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/auth/callback")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Confirming Account — CADELYT" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AuthCallbackPage,
});

/** Only same-origin absolute paths are accepted after login. */
export function safeAuthNextPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/dashboard";
  return value;
}

function AuthCallbackPage() {
  const navigate = useNavigate();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    let cleanupSubscription: (() => void) | undefined;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

    async function handleAuthConfirmation(): Promise<void> {
      try {
        let isRecovery = false;
        const nextPath =
          typeof window !== "undefined"
            ? safeAuthNextPath(new URLSearchParams(window.location.search).get("next"))
            : "/dashboard";
        const completeLogin = () => {
          if (typeof window !== "undefined") {
            window.location.replace(nextPath);
          } else {
            navigate({ to: "/dashboard" });
          }
        };

        // 1. Check for error parameters in URL search query or fragment hash
        if (typeof window !== "undefined") {
          const searchParams = new URLSearchParams(window.location.search);
          const hashParams = new URLSearchParams(
            window.location.hash.startsWith("#")
              ? window.location.hash.slice(1)
              : window.location.hash,
          );

          isRecovery =
            searchParams.get("type") === "recovery" || hashParams.get("type") === "recovery";

          const errorDesc =
            searchParams.get("error_description") ||
            hashParams.get("error_description") ||
            searchParams.get("error") ||
            hashParams.get("error");

          if (errorDesc) {
            if (mounted) setErrorMsg(decodeURIComponent(errorDesc.replace(/\+/g, " ")));
            return;
          }

          // 1b. Telegram one-tap login: the bot's route passes a Supabase
          // magic-link hashed token here. verifyOtp works with PKCE clients.
          const magicTokenHash = searchParams.get("token_hash");
          if (magicTokenHash && !isRecovery) {
            const { data, error } = await supabase.auth.verifyOtp({
              type: "magiclink",
              token_hash: magicTokenHash,
            });
            if (error) {
              if (mounted) setErrorMsg(error.message);
              return;
            }
            if (data?.session) {
              if (mounted) completeLogin();
              return;
            }
          }

          // 2. PKCE code exchange check (if code is in search query)
          const code = searchParams.get("code");
          if (code && typeof supabase.auth.exchangeCodeForSession === "function") {
            const { data: exchangeData, error: exchangeError } =
              await supabase.auth.exchangeCodeForSession(code);
            if (!exchangeError && exchangeData?.session) {
              if (mounted) {
                if (isRecovery) {
                  navigate({ to: "/auth", search: { mode: "reset" } });
                } else {
                  completeLogin();
                }
              }
              return;
            }

            // If exchangeError occurred, verify if the session was already exchanged by background auto-detection
            const { data: checkSession } = await supabase.auth.getSession();
            if (checkSession?.session) {
              if (mounted) {
                if (isRecovery) {
                  navigate({ to: "/auth", search: { mode: "reset" } });
                } else {
                  completeLogin();
                }
              }
              return;
            }

            if (exchangeError && mounted) {
              setErrorMsg(exchangeError.message);
              return;
            }
          }
        }

        // 3. Check if session is already detected / restored by detectSessionInUrl
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) {
          if (mounted) setErrorMsg(sessionError.message);
          return;
        }

        if (sessionData.session) {
          if (mounted) {
            if (isRecovery) {
              navigate({ to: "/auth", search: { mode: "reset" } });
            } else {
              completeLogin();
            }
          }
          return;
        }

        // 4. Wait for onAuthStateChange in case detectSessionInUrl is asynchronously processing hash tokens
        const {
          data: { subscription },
        } = supabase.auth.onAuthStateChange((event, session) => {
          if (!mounted) return;
          if (event === "PASSWORD_RECOVERY" || (isRecovery && session?.user)) {
            subscription.unsubscribe();
            navigate({ to: "/auth", search: { mode: "reset" } });
          } else if (
            event === "SIGNED_IN" ||
            event === "USER_UPDATED" ||
            (session && session.user)
          ) {
            subscription.unsubscribe();
            completeLogin();
          }
        });
        cleanupSubscription = () => subscription.unsubscribe();

        // 5. Timeout safeguard if no token was present in URL and no session exists
        timeoutTimer = setTimeout(() => {
          if (mounted) {
            subscription.unsubscribe();
            supabase.auth.getSession().then(({ data }) => {
              if (!mounted) return;
              if (data.session) {
                if (isRecovery) {
                  navigate({ to: "/auth", search: { mode: "reset" } });
                } else {
                  completeLogin();
                }
              } else {
                setErrorMsg(
                  "No active confirmation token found or link has expired. Please sign in or request a new confirmation link.",
                );
              }
            });
          }
        }, 3000);
      } catch (err: any) {
        if (mounted) {
          setErrorMsg(err?.message || "An unexpected error occurred during confirmation.");
        }
      }
    }

    handleAuthConfirmation();

    return () => {
      mounted = false;
      if (cleanupSubscription) cleanupSubscription();
      if (timeoutTimer) clearTimeout(timeoutTimer);
    };
  }, [navigate]);

  if (errorMsg) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-6">
        <div className="surface rise w-full max-w-md p-8 text-center">
          <div className="text-[15px] font-semibold tracking-[0.18em]">CADELYT</div>
          <h1 className="mt-6 text-xl font-semibold text-destructive">Confirmation Issue</h1>
          <p className="mt-3 text-sm text-muted-foreground">{errorMsg}</p>
          <div className="mt-6">
            <Button
              onClick={() => navigate({ to: "/auth", search: { mode: "signin" } })}
              className="press w-full"
            >
              Back to Sign In
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6">
      <div className="surface rise w-full max-w-sm p-8 text-center">
        <div className="text-[15px] font-semibold tracking-[0.18em]">CADELYT</div>
        <h1 className="mt-6 text-xl font-semibold">Verifying your account...</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          Please wait while we confirm your email and set up your session.
        </p>
        <div className="mt-6 flex justify-center">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      </div>
    </div>
  );
}
