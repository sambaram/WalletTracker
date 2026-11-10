import React, { useState } from "react";
import { Copy, Check, LogOut, Shield, Database, Activity, RefreshCw } from "lucide-react";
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
      <div className="rounded-xl border border-zinc-800/80 bg-[#09090b] shadow-2xl overflow-hidden p-6">
        <h2 className="text-sm font-semibold tracking-tight text-white mb-1">
          Account & Authentication
        </h2>
        <p className="text-xs text-zinc-400 mb-6">
          Cryptographically signed session authenticated via Supabase Auth & Row Level Security.
        </p>

        <div className="space-y-4 text-xs font-mono">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg border border-zinc-800/60 bg-zinc-950/40">
            <div>
              <span className="text-zinc-500 block text-[10px] uppercase">AUTHENTICATED EMAIL</span>
              <span className="text-white text-xs">{userEmail || "Session Active"}</span>
            </div>
            <Badge variant="outline" className="border-emerald-500/30 text-emerald-400 text-[10px]">
              Verified
            </Badge>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg border border-zinc-800/60 bg-zinc-950/40">
            <div>
              <span className="text-zinc-500 block text-[10px] uppercase">INTERNAL USER ID</span>
              <span className="text-zinc-300 text-xs">{userId || "—"}</span>
            </div>
            {userId && (
              <Button
                size="sm"
                variant="ghost"
                onClick={copyUserId}
                className="h-7 text-xs text-zinc-400 hover:text-white"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-400 mr-1" /> : <Copy className="h-3 w-3 mr-1" />}
                Copy ID
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Infrastructure & RPC Connection Status */}
      <div className="rounded-xl border border-zinc-800/80 bg-[#09090b] shadow-2xl overflow-hidden p-6">
        <h2 className="text-sm font-semibold tracking-tight text-white mb-1">
          RPC Telemetry & Node Health
        </h2>
        <p className="text-xs text-zinc-400 mb-6">
          Mainnet-beta connectivity parameters and client multiplexing limits.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
          <div className="p-3.5 rounded-lg border border-zinc-800/60 bg-zinc-950/40 space-y-1">
            <span className="text-zinc-500 block text-[10px] uppercase">PRIMARY RPC PROVIDER</span>
            <span className="text-white font-medium">QuickNode Dedicated</span>
            <span className="text-[10px] text-zinc-500 block">ultra-dawn-sanctuary</span>
          </div>

          <div className="p-3.5 rounded-lg border border-zinc-800/60 bg-zinc-950/40 space-y-1">
            <span className="text-zinc-500 block text-[10px] uppercase">UPSTREAM PROTOCOL</span>
            <span className="text-emerald-400 font-medium">WSS logsSubscribe</span>
            <span className="text-[10px] text-zinc-500 block">Mentions filter active</span>
          </div>

          <div className="p-3.5 rounded-lg border border-zinc-800/60 bg-zinc-950/40 space-y-1">
            <span className="text-zinc-500 block text-[10px] uppercase">RESILIENCE LAYER</span>
            <span className="text-white font-medium">Exponential Backoff</span>
            <span className="text-[10px] text-zinc-500 block">Full jitter + Retry-After RFC 7231</span>
          </div>

          <div className="p-3.5 rounded-lg border border-zinc-800/60 bg-zinc-950/40 space-y-1">
            <span className="text-zinc-500 block text-[10px] uppercase">CONCURRENCY BOUND</span>
            <span className="text-white font-medium">Max 8 In-Flight Requests</span>
            <span className="text-[10px] text-zinc-500 block">Zero RPC 429 exhaustion</span>
          </div>
        </div>
      </div>

      {/* Danger Zone / Session Termination */}
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 shadow-2xl overflow-hidden p-6">
        <h2 className="text-sm font-semibold tracking-tight text-white mb-1">
          Terminate Session
        </h2>
        <p className="text-xs text-zinc-400 mb-4">
          Safely invalidate your current authentication token and exit the CADELYT terminal.
        </p>

        <Button
          size="sm"
          variant="destructive"
          onClick={onSignOut}
          className="h-8 bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30 text-xs font-medium"
        >
          <LogOut className="mr-1.5 h-3.5 w-3.5" />
          Sign Out of Terminal
        </Button>
      </div>
    </div>
  );
}
