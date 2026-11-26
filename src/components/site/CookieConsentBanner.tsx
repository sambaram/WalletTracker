import * as React from "react";
import { X, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";

const CONSENT_KEY = "cadelyt-cookie-consent";

export function CookieConsentBanner() {
  const [isVisible, setIsVisible] = React.useState(true);

  React.useEffect(() => {
    try {
      if (typeof window !== "undefined" && localStorage.getItem(CONSENT_KEY)) {
        setIsVisible(false);
      }
    } catch {
      // In restricted environments, keep default
    }
  }, []);

  const handleDismiss = (choice: "accepted" | "essential") => {
    try {
      if (typeof window !== "undefined") {
        localStorage.setItem(CONSENT_KEY, choice);
      }
    } catch {}
    setIsVisible(false);
  };

  if (!isVisible) return null;

  return (
    <aside
      aria-label="Cookie and Privacy Consent"
      className="fixed bottom-4 right-4 z-50 max-w-sm w-[calc(100vw-2rem)] sm:w-80 rounded-2xl border border-white/15 bg-black/95 backdrop-blur-xl p-4 text-white shadow-[0_20px_50px_rgba(0,0,0,0.8)] animate-in fade-in slide-in-from-bottom-4 duration-300 font-sans"
    >
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400"></span>
          </span>
          <span className="text-xs font-semibold text-white tracking-tight">
            Privacy &amp; Cookies:
          </span>
        </div>
        <button
          type="button"
          onClick={() => handleDismiss("essential")}
          className="p-1 text-zinc-500 hover:text-white transition-colors cursor-pointer"
          aria-label="Close banner"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <p className="text-[11px] text-zinc-400 mt-2.5 leading-relaxed">
        We use essential storage for wallet auth &amp; real-time telemetry. Zero tracking cookies.{" "}
        <a
          href="/privacy"
          className="text-zinc-200 underline underline-offset-2 hover:text-white transition-colors"
        >
          Privacy
        </a>
        {" · "}
        <a
          href="/terms"
          className="text-zinc-200 underline underline-offset-2 hover:text-white transition-colors"
        >
          Terms
        </a>
      </p>

      <div className="flex items-center justify-end gap-2 mt-3 pt-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => handleDismiss("essential")}
          className="h-7 px-3 rounded-full text-[11px] text-zinc-400 hover:text-white hover:bg-white/10"
        >
          Essential
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => handleDismiss("accepted")}
          className="h-7 px-4 rounded-full bg-white text-[11px] font-semibold text-black hover:bg-zinc-200 transition-colors shadow-sm"
        >
          Accept
        </Button>
      </div>
    </aside>
  );
}
