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
      <div className="cadelyt-glass-indigo rounded-xl p-5 sm:p-6">
        <h2 className="text-sm font-semibold tracking-tight text-white mb-1">
          Account &amp; Authentication
        </h2>
        <p className="text-xs text-zinc-400 mb-5 leading-relaxed">
          Cryptographically signed session authenticated via Supabase Auth &amp; Row Level Security.
        </p>

        <div className="space-y-3 text-xs font-mono">
          <div className="cadelyt-glass-subtle flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-lg">
            <div className="min-w-0">
              <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">
                Authenticated Email
              </span>
              <span className="text-white text-xs break-all">{userEmail || "Session Active"}</span>
            </div>
            <Badge
              variant="outline"
              className="border-emerald-500/30 bg-emerald-500/10 text-emerald-300 text-[10px]"
            >
              Verified
            </Badge>
          </div>

          <div className="cadelyt-glass-subtle flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-lg">
            <div className="min-w-0 flex-1">
              <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">
                Internal User ID
              </span>
              <span className="text-zinc-300 text-xs break-all">{userId || "—"}</span>
            </div>
            {userId && (
              <Button
                size="sm"
                variant="ghost"
                onClick={copyUserId}
                className="h-7 text-xs text-zinc-400 hover:text-white hover:bg-zinc-900/80 shrink-0"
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
      <div className="cadelyt-glass-cyan rounded-xl p-5 sm:p-6">
        <h2 className="text-sm font-semibold tracking-tight text-white mb-1">
          RPC Telemetry &amp; Node Health
        </h2>
        <p className="text-xs text-zinc-400 mb-5 leading-relaxed">
          Mainnet-beta connectivity parameters and client multiplexing limits.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
          <div className="cadelyt-glass-subtle p-3.5 rounded-lg space-y-1">
            <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">
              Primary RPC Provider
            </span>
            <span className="text-white font-medium">QuickNode Dedicated</span>
            <span className="text-[10px] text-zinc-400 block">Solana Mainnet Cluster</span>
          </div>

          <div className="cadelyt-glass-subtle p-3.5 rounded-lg space-y-1">
            <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">
              Upstream Protocol
            </span>
            <span className="text-emerald-400 font-medium">WSS logsSubscribe</span>
            <span className="text-[10px] text-zinc-400 block">Mentions filter active</span>
          </div>

          <div className="cadelyt-glass-subtle p-3.5 rounded-lg space-y-1">
            <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">
              Resilience Layer
            </span>
            <span className="text-white font-medium">Exponential Backoff</span>
            <span className="text-[10px] text-zinc-400 block">Full jitter + Retry-After RFC 7231</span>
          </div>

          <div className="cadelyt-glass-subtle p-3.5 rounded-lg space-y-1">
            <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">
              Concurrency Bound
            </span>
            <span className="text-white font-medium">Max 8 In-Flight Requests</span>
            <span className="text-[10px] text-zinc-400 block">Zero RPC 429 exhaustion</span>
          </div>
        </div>
      </div>

      {/* Session Termination */}
      <div className="rounded-xl border border-rose-500/30 bg-gradient-to-br from-rose-950/35 via-[#180814]/80 to-[#0d0610]/85 backdrop-blur-xl shadow-[0_14px_38px_-14px_rgba(244,63,94,0.28),inset_0_1px_0_rgba(255,255,255,0.08)] p-5 sm:p-6">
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
          className="h-8 bg-rose-500/15 text-rose-300 border border-rose-500/35 hover:bg-rose-500/25 text-xs font-medium"
        >
          <LogOut className="mr-1.5 h-3.5 w-3.5" />
          Sign Out of Terminal
        </Button>
      </div>
    </div>
  );
}
