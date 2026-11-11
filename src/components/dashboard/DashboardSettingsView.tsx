import React, { useState } from "react";
import { Copy, Check, LogOut } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

interface DashboardSettingsViewProps {
  userId?: string | null | undefined;
  userEmail?: string | null | undefined;
  onSignOut: () => Promise<void>;
}

export function DashboardSettingsView({
  userId,
  userEmail,
  onSignOut,
}: DashboardSettingsViewProps) {
  const [copied, setCopied] = useState(false);

  const copyUserId = () => {
    if (!userId) return;
    navigator.clipboard.writeText(userId);
    setCopied(true);
    toast.success("User ID copied to clipboard");
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Account Identity */}
      <div className="cadelyt-linear-panel cadelyt-enter rounded-[20px] p-5 sm:p-6">
        <h2 className="text-sm font-semibold tracking-tight text-white mb-1">
          Account &amp; Authentication
        </h2>
        <p className="text-xs text-zinc-400 mb-5 leading-relaxed">
          Cryptographically signed session authenticated via Supabase Auth &amp; Row Level Security.
        </p>

        <div className="space-y-3 text-xs font-mono">
          <div className="cadelyt-linear-row flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl">
            <div className="min-w-0">
              <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">
                Authenticated Email
              </span>
              <span className="text-white text-xs break-all mt-0.5 block">{userEmail || "Session Active"}</span>
            </div>
            <Badge
              variant="outline"
              className="rounded-full border-emerald-400/30 bg-emerald-500/12 text-emerald-300 text-[10px] px-2.5"
            >
              Verified
            </Badge>
          </div>

          <div className="cadelyt-linear-row flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl">
            <div className="min-w-0 flex-1">
              <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">
                Internal User ID
              </span>
              <span className="text-zinc-300 text-xs break-all mt-0.5 block">{userId || "—"}</span>
            </div>
            {userId && (
              <Button
                size="sm"
                variant="ghost"
                onClick={copyUserId}
                className="h-7 rounded-full text-xs text-zinc-300 hover:text-white hover:bg-[rgba(255,255,255,0.08)] border border-white/[0.08] px-3 shrink-0 cursor-pointer"
              >
                {copied ? (
                  <Check className="h-3 w-3 text-emerald-400 mr-1" />
                ) : (
                  <Copy className="h-3 w-3 mr-1" />
                )}
                Copy ID
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Infrastructure & RPC Connection Status */}
      <div className="cadelyt-prism cadelyt-enter cadelyt-delay-1 rounded-[20px] p-5 sm:p-6">
        <h2 className="text-sm font-semibold tracking-tight text-white mb-1">
          RPC Telemetry &amp; Node Health
        </h2>
        <p className="text-xs text-zinc-400 mb-5 leading-relaxed">
          Mainnet-beta connectivity parameters and client multiplexing limits.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
          <div className="cadelyt-linear-row p-4 rounded-xl space-y-1">
            <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">
              Primary RPC Provider
            </span>
            <span className="text-white font-semibold block">QuickNode Dedicated</span>
            <span className="text-[10px] text-zinc-400 block">Solana Mainnet Cluster</span>
          </div>

          <div className="cadelyt-linear-row p-4 rounded-xl space-y-1">
            <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">
              Upstream Protocol
            </span>
            <span className="text-emerald-300 font-semibold inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.8)]" />
              WSS logsSubscribe
            </span>
            <span className="text-[10px] text-zinc-400 block">Mentions filter active</span>
          </div>

          <div className="cadelyt-linear-row p-4 rounded-xl space-y-1">
            <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">
              Resilience Layer
            </span>
            <span className="text-white font-semibold block">Exponential Backoff</span>
            <span className="text-[10px] text-zinc-400 block">Full jitter + Retry-After RFC 7231</span>
          </div>

          <div className="cadelyt-linear-row p-4 rounded-xl space-y-1">
            <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">
              Concurrency Bound
            </span>
            <span className="text-white font-semibold block">Max 8 In-Flight Requests</span>
            <span className="text-[10px] text-zinc-400 block">Zero RPC 429 exhaustion</span>
          </div>
        </div>
      </div>

      {/* Session Termination */}
      <div className="cadelyt-enter cadelyt-delay-2 rounded-[20px] border border-rose-500/25 bg-gradient-to-br from-rose-950/30 via-[#15080f]/80 to-[#0a060c]/85 backdrop-blur-2xl shadow-[0_18px_44px_-18px_rgba(244,63,94,0.28),inset_0_1px_0_rgba(255,255,255,0.1)] p-5 sm:p-6">
        <h2 className="text-sm font-semibold tracking-tight text-white mb-1">
          Terminate Session
        </h2>
        <p className="text-xs text-zinc-400 mb-4 leading-relaxed">
          Safely invalidate your current authentication token and exit the CADELYT terminal.
        </p>

        <Button
          size="sm"
          variant="destructive"
          onClick={onSignOut}
          className="h-9 px-4 rounded-full bg-rose-500/15 text-rose-200 border border-rose-400/35 hover:bg-rose-500/25 text-xs font-medium cursor-pointer transition-all"
        >
          <LogOut className="mr-1.5 h-3.5 w-3.5" />
          Sign Out of Terminal
        </Button>
      </div>
    </div>
  );
}
