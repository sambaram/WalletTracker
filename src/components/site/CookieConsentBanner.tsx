import * as React from "react";
import { ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";

const COOKIE_CONSENT_KEY = "cadelyt_cookie_consent_v1";

export function CookieConsentBanner() {
  const [isVisible, setIsVisible] = React.useState(false);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const consent = localStorage.getItem(COOKIE_CONSENT_KEY);
      if (!consent) {
        setIsVisible(true);
      }
    } catch {
      // Fallback if storage access is restricted
      setIsVisible(true);
    }
  }, []);

  function handleAccept() {
    try {
      localStorage.setItem(COOKIE_CONSENT_KEY, "accepted");
    } catch {
      // ignore
    }
    setIsVisible(false);
  }

  function handleDecline() {
    try {
      localStorage.setItem(COOKIE_CONSENT_KEY, "essential_only");
    } catch {
      // ignore
    }
    setIsVisible(false);
  }

  if (!isVisible) return null;

  return (
    <div
      role="region"
      aria-label="Cookie and Privacy Consent"
      className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-4xl animate-in fade-in slide-in-from-bottom-5 duration-300"
    >
      <div className="relative flex flex-col items-start justify-between gap-4 rounded-2xl border border-white/10 bg-black/95 p-4 sm:p-5 shadow-2xl backdrop-blur-xl sm:flex-row sm:items-center">
        <div className="flex items-start gap-3.5 pr-6 sm:pr-0">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/5 text-white">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="space-y-1 text-xs text-zinc-300 font-sans">
            <p className="font-medium text-white tracking-wide">
              Data Privacy &amp; Essential Cookies
            </p>
            <p className="text-zinc-400 leading-relaxed text-[11px] sm:text-xs">
              CADELYT uses essential session cookies and local storage for Solana wallet authentication,
              subscription entitlement, and real-time telemetry. We never sell your personal data or collect private keys.
              By using our service, you agree to our{" "}
              <a href="/privacy" className="text-white underline underline-offset-2 hover:text-zinc-300 transition-colors">
                Privacy Policy
              </a>{" "}
              and{" "}
              <a href="/terms" className="text-white underline underline-offset-2 hover:text-zinc-300 transition-colors">
                Terms of Use
              </a>.
            </p>
          </div>
        </div>

        <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleDecline}
            className="h-8 flex-1 sm:flex-none rounded-lg border border-white/10 bg-zinc-900/60 px-3 text-xs text-zinc-400 hover:text-white hover:bg-zinc-800 font-sans transition-colors"
          >
            Essential Only
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleAccept}
            className="h-8 flex-1 sm:flex-none rounded-lg bg-white px-4 text-xs font-semibold text-black hover:bg-zinc-200 font-sans transition-colors"
          >
            Accept All
          </Button>
          <button
            type="button"
            onClick={handleDecline}
            className="absolute top-3 right-3 text-zinc-500 hover:text-white sm:hidden transition-colors"
            aria-label="Dismiss banner"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
