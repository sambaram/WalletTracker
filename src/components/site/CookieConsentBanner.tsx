import * as React from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

export function CookieConsentBanner() {
  const [isVisible, setIsVisible] = React.useState(true);

  if (!isVisible) return null;

  return (
    <aside
      aria-label="Cookie and Privacy Consent"
      className="fixed bottom-0 left-0 right-0 z-50 border-t border-white/10 bg-black/90 backdrop-blur-md text-white shadow-2xl animate-in fade-in slide-in-from-bottom-2 duration-200"
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2 sm:px-6 font-sans text-xs">
        <div className="flex flex-1 items-center gap-2 overflow-hidden text-zinc-400 text-[11px] sm:text-xs">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-white" />
          <p className="truncate sm:whitespace-normal">
            <span className="text-zinc-200 font-medium">Privacy &amp; Cookies:</span> We use essential storage for wallet auth &amp; real-time telemetry. Zero tracking cookies.{" "}
            <a href="/privacy" className="text-white underline underline-offset-2 hover:text-zinc-300 transition-colors">
              Privacy
            </a>
            {" · "}
            <a href="/terms" className="text-white underline underline-offset-2 hover:text-zinc-300 transition-colors">
              Terms
            </a>
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setIsVisible(false)}
            className="h-6 px-2.5 rounded-full text-[10px] text-zinc-400 hover:text-white hover:bg-white/10"
          >
            Essential
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => setIsVisible(false)}
            className="h-6 px-3 rounded-full bg-white text-[10px] font-semibold text-black hover:bg-zinc-200"
          >
            Accept
          </Button>
          <button
            type="button"
            onClick={() => setIsVisible(false)}
            className="p-1 text-zinc-500 hover:text-white transition-colors"
            aria-label="Close banner"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>
    </aside>
  );
}
