import React, { useState, useEffect } from "react";
import {
  Copy,
  Check,
  LogOut,
  Send,
  Bell,
  Trash2,
  ExternalLink,
  RefreshCw,
  Loader2,
  AlertCircle,
  Radio,
} from "lucide-react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  getTelegramLinkStatus,
  generateTelegramLinkToken,
  unlinkTelegram,
  sendTelegramTestAlert,
} from "@/lib/telegram-settings.functions";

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
  const qc = useQueryClient();
  const [copied, setCopied] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isUnlinking, setIsUnlinking] = useState(false);
  const [isTestingAlert, setIsTestingAlert] = useState(false);
  const [generatedLinkData, setGeneratedLinkData] = useState<{
    linkUrl: string;
    token: string;
    expiresAt: number;
  } | null>(null);

  const fetchStatus = useServerFn(getTelegramLinkStatus);
  const generateToken = useServerFn(generateTelegramLinkToken);
  const unlink = useServerFn(unlinkTelegram);
  const testAlert = useServerFn(sendTelegramTestAlert);

  const telegramQuery = useQuery({
    queryKey: ["telegram-link-status"],
    queryFn: async () => {
      return await fetchStatus();
    },
    enabled: Boolean(userId),
    refetchInterval: (query) => {
      // Poll every 5 seconds if waiting for user to complete the Telegram bot start handshake
      if (generatedLinkData || (query.state.data?.activeToken && !query.state.data?.isLinked)) {
        return 5000;
      }
      return false;
    },
  });

  const status = telegramQuery.data;

  // Clear pending link data once backend confirms link is established
  useEffect(() => {
    if (status?.isLinked && generatedLinkData) {
      setGeneratedLinkData(null);
      toast.success("Telegram bot connected successfully!");
    }
  }, [status?.isLinked, generatedLinkData]);

  const copyUserId = () => {
    if (!userId) return;
    navigator.clipboard.writeText(userId);
    setCopied(true);
    toast.success("User ID copied to clipboard");
    setTimeout(() => setCopied(false), 2000);
  };

  const copyLinkUrl = (url: string) => {
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    toast.success("Telegram link copied to clipboard");
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleGenerateToken = async () => {
    try {
      setIsGenerating(true);
      const res = await generateToken();
      if (res.ok && res.linkUrl) {
        setGeneratedLinkData({
          linkUrl: res.linkUrl,
          token: res.token,
          expiresAt: res.expiresAt,
        });
        toast.success("Telegram connection link ready");
        qc.invalidateQueries({ queryKey: ["telegram-link-status"] });
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to generate Telegram link");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleUnlink = async () => {
    try {
      setIsUnlinking(true);
      await unlink();
      setGeneratedLinkData(null);
      toast.success("Telegram account disconnected");
      qc.invalidateQueries({ queryKey: ["telegram-link-status"] });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to disconnect Telegram");
    } finally {
      setIsUnlinking(false);
    }
  };

  const handleTestAlert = async () => {
    try {
      setIsTestingAlert(true);
      const res = await testAlert();
      if (res.ok) {
        toast.success("Test alert dispatched to your Telegram chat!");
        qc.invalidateQueries({ queryKey: ["telegram-link-status"] });
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to send test alert");
    } finally {
      setIsTestingAlert(false);
    }
  };

  // Determine active pending link URL
  const activePendingUrl =
    generatedLinkData?.linkUrl ||
    (status?.activeToken && status.tokenExpiresAt && status.tokenExpiresAt > Date.now()
      ? `https://t.me/${status.botUsername || "CadelytBot"}?start=${status.activeToken}`
      : null);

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

      {/* Telegram Whale Alert Integration */}
      <div className="cadelyt-linear-panel cadelyt-enter rounded-[20px] p-5 sm:p-6 border border-white/[0.08]">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-sky-500/10 border border-sky-400/25 flex items-center justify-center text-sky-400 shrink-0">
              <Send className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-white flex items-center gap-2">
                Telegram Whale Alerts
                {status?.isLinked && (
                  <Badge
                    variant="outline"
                    className="rounded-full border-emerald-400/30 bg-emerald-500/12 text-emerald-300 text-[10px] px-2 py-0"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(16,185,129,0.9)] mr-1.5 inline-block" />
                    Connected
                  </Badge>
                )}
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Instant encrypted push alerts on high-value transfers, swaps, and MEV tips for your tracked wallets.
              </p>
            </div>
          </div>

          <Button
            size="sm"
            variant="ghost"
            onClick={() => qc.invalidateQueries({ queryKey: ["telegram-link-status"] })}
            disabled={telegramQuery.isFetching}
            className="h-7 w-7 p-0 rounded-full text-zinc-400 hover:text-white hover:bg-[rgba(255,255,255,0.08)] border border-white/[0.08]"
            title="Refresh Telegram status"
          >
            <RefreshCw className={`h-3 w-3 ${telegramQuery.isFetching ? "animate-spin" : ""}`} />
          </Button>
        </div>

        {telegramQuery.isLoading ? (
          <div className="cadelyt-linear-row p-6 rounded-xl flex items-center justify-center gap-2 text-xs text-zinc-400">
            <Loader2 className="h-4 w-4 animate-spin text-zinc-500" />
            Checking Telegram integration status...
          </div>
        ) : !status?.isConfigured ? (
          <div className="cadelyt-linear-row p-4 rounded-xl space-y-2 border border-amber-500/20 bg-amber-500/5">
            <div className="flex items-center gap-2 text-amber-300 text-xs font-semibold">
              <AlertCircle className="h-4 w-4 text-amber-400 shrink-0" />
              Bot Token Configuration Required
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              The Telegram alert bot has not been configured on this instance. Configure{" "}
              <code className="text-zinc-200 bg-[rgba(255,255,255,0.1)] px-1 py-0.5 rounded text-[11px] font-mono">
                TELEGRAM_BOT_TOKEN
              </code>{" "}
              in your server environment variables to enable mobile alert delivery.
            </p>
          </div>
        ) : status.isLinked ? (
          /* Linked Active State */
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
              <div className="cadelyt-linear-row p-3.5 rounded-xl space-y-1">
                <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">
                  Connected Telegram Chat
                </span>
                <span className="text-white font-semibold block text-sm">
                  {status.chatIdMasked || "ID Masked"}
                </span>
                <span className="text-[10px] text-zinc-400 block">
                  Encrypted user identifier
                </span>
              </div>

              <div className="cadelyt-linear-row p-3.5 rounded-xl space-y-1">
                <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">
                  Alert Bot Dispatcher
                </span>
                <span className="text-sky-300 font-semibold block text-sm">
                  @{status.botUsername || "CadelytBot"}
                </span>
                <span className="text-[10px] text-zinc-400 block">
                  Automated outbox daemon active
                </span>
              </div>
            </div>

            {status.lastDelivery && (
              <div className="cadelyt-linear-row p-3 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                <span className="text-zinc-400 text-[11px]">
                  Last delivery attempt:{" "}
                  <span className="text-zinc-200">
                    {status.lastDelivery.deliveredAt
                      ? new Date(status.lastDelivery.deliveredAt).toLocaleTimeString()
                      : status.lastDelivery.lastAttemptAt
                      ? new Date(status.lastDelivery.lastAttemptAt).toLocaleTimeString()
                      : "—"}
                  </span>
                </span>
                <Badge
                  variant="outline"
                  className={`text-[10px] rounded-full px-2 py-0 ${
                    status.lastDelivery.status === "delivered"
                      ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-300"
                      : status.lastDelivery.status === "failed"
                      ? "border-rose-400/30 bg-rose-500/10 text-rose-300"
                      : "border-amber-400/30 bg-amber-500/10 text-amber-300"
                  }`}
                >
                  {status.lastDelivery.status.toUpperCase()}
                </Badge>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Button
                size="sm"
                onClick={handleTestAlert}
                disabled={isTestingAlert}
                className="h-8 rounded-full text-xs font-medium bg-[rgba(255,255,255,0.08)] hover:bg-[rgba(255,255,255,0.14)] text-zinc-200 hover:text-white border border-white/[0.12] px-3.5 cursor-pointer transition-all"
              >
                {isTestingAlert ? (
                  <Loader2 className="h-3 w-3 animate-spin mr-1.5" />
                ) : (
                  <Bell className="h-3 w-3 mr-1.5 text-sky-400" />
                )}
                Send Test Alert
              </Button>

              <Button
                size="sm"
                variant="ghost"
                onClick={handleUnlink}
                disabled={isUnlinking}
                className="h-8 rounded-full text-xs text-rose-400 hover:text-rose-200 hover:bg-rose-500/15 border border-rose-500/20 px-3.5 cursor-pointer transition-all"
              >
                {isUnlinking ? (
                  <Loader2 className="h-3 w-3 animate-spin mr-1.5" />
                ) : (
                  <Trash2 className="h-3 w-3 mr-1.5" />
                )}
                Disconnect Bot
              </Button>
            </div>
          </div>
        ) : (
          /* Unlinked State */
          <div className="space-y-4">
            <p className="text-xs text-zinc-400 leading-relaxed">
              Link your Telegram account to receive real-time whale movement alerts and automated transaction notifications directly on your mobile device.
            </p>

            {activePendingUrl ? (
              <div className="space-y-3 p-4 rounded-xl bg-sky-500/5 border border-sky-400/20">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-sky-300 flex items-center gap-1.5">
                    <Radio className="h-3.5 w-3.5 text-sky-400 animate-pulse" />
                    Waiting for Bot Handshake
                  </span>
                  <Badge variant="outline" className="text-[10px] text-zinc-400 border-white/[0.1]">
                    Expires in 15m
                  </Badge>
                </div>

                <div className="flex items-center gap-2 p-2.5 rounded-lg bg-black/40 border border-white/[0.08] font-mono text-xs">
                  <span className="text-zinc-300 truncate flex-1">{activePendingUrl}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => copyLinkUrl(activePendingUrl)}
                    className="h-6 px-2 rounded text-[11px] text-zinc-400 hover:text-white"
                  >
                    {copiedLink ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <a
                    href={activePendingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center h-8 px-4 rounded-full bg-sky-500 hover:bg-sky-400 text-black text-xs font-semibold shadow-[0_6px_20px_-4px_rgba(56,189,248,0.5)] transition-all cursor-pointer"
                  >
                    Open in Telegram
                    <ExternalLink className="ml-1.5 h-3 w-3" />
                  </a>

                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={handleGenerateToken}
                    disabled={isGenerating}
                    className="h-8 px-3 rounded-full text-xs text-zinc-400 hover:text-white hover:bg-[rgba(255,255,255,0.06)]"
                  >
                    Generate New Link
                  </Button>
                </div>

                <p className="text-[11px] text-zinc-500">
                  Click the button above to launch Telegram and press <strong>Start</strong>. This page will update automatically once verified.
                </p>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  size="sm"
                  onClick={handleGenerateToken}
                  disabled={isGenerating}
                  className="h-8 px-4 rounded-full bg-sky-500 hover:bg-sky-400 text-black text-xs font-semibold shadow-[0_6px_20px_-4px_rgba(56,189,248,0.4)] transition-all cursor-pointer"
                >
                  {isGenerating ? (
                    <Loader2 className="h-3 w-3 animate-spin mr-1.5" />
                  ) : (
                    <Send className="h-3 w-3 mr-1.5" />
                  )}
                  Connect Telegram Bot
                </Button>
                <span className="text-[11px] text-zinc-500">
                  Takes 30 seconds · No phone number required
                </span>
              </div>
            )}
          </div>
        )}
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
