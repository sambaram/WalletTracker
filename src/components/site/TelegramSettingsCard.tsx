import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import {
  Bell,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  generateTelegramLinkToken,
  getTelegramLinkStatus,
  revokeTelegramLinkTokens,
  sendTelegramTestAlert,
  unlinkTelegram,
} from "@/lib/telegram-settings.functions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

export function TelegramSettingsCard() {
  const qc = useQueryClient();
  const getStatus = useServerFn(getTelegramLinkStatus);
  const generate = useServerFn(generateTelegramLinkToken);
  const revoke = useServerFn(revokeTelegramLinkTokens);
  const unlink = useServerFn(unlinkTelegram);
  const testAlert = useServerFn(sendTelegramTestAlert);

  const [loading, setLoading] = useState(false);
  const [testLoading, setTestLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const {
    data: status,
    isLoading,
    error,
  } = useQuery({
    queryKey: ["telegram-status"],
    queryFn: async () => {
      return await getStatus();
    },
  });

  async function onGenerate() {
    setLoading(true);
    try {
      const res = await generate();
      if (res.ok) {
        toast.success("Telegram linking link generated. Valid for 15 minutes.");
        await qc.invalidateQueries({ queryKey: ["telegram-status"] });
      }
    } catch {
      toast.error("Could not generate linking token. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function onRevoke() {
    setLoading(true);
    try {
      const res = await revoke();
      if (res.ok) {
        toast.success("Active linking tokens revoked.");
        await qc.invalidateQueries({ queryKey: ["telegram-status"] });
      }
    } catch {
      toast.error("Could not revoke tokens.");
    } finally {
      setLoading(false);
    }
  }

  async function onUnlink() {
    if (!window.confirm("Are you sure you want to disconnect Telegram alert notifications?")) {
      return;
    }
    setLoading(true);
    try {
      const res = await unlink();
      if (res.ok) {
        toast.success("Telegram account disconnected successfully.");
        await qc.invalidateQueries({ queryKey: ["telegram-status"] });
      }
    } catch {
      toast.error("Could not disconnect Telegram account.");
    } finally {
      setLoading(false);
    }
  }

  async function onSendTestAlert() {
    setTestLoading(true);
    try {
      const res = await testAlert();
      if (res.ok) {
        toast.success("Test alert delivered to your Telegram chat!");
        await qc.invalidateQueries({ queryKey: ["telegram-status"] });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to deliver test alert.";
      toast.error(msg);
    } finally {
      setTestLoading(false);
    }
  }

  function copyToClipboard(text: string) {
    navigator.clipboard.writeText(text);
    setCopied(true);
    toast.success("Copied to clipboard");
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <section className="rounded-xl border border-zinc-800/80 bg-[#09090b] shadow-2xl overflow-hidden mt-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800/80 px-6 py-4 bg-zinc-950/40">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/80">
            <Bell className="h-4 w-4 text-zinc-300" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold tracking-tight text-white">Telegram Alert Notifications</h2>
              {status?.isLinked ? (
                <Badge className="bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 font-mono text-[10px] tracking-wide py-0.5">
                  Connected
                </Badge>
              ) : status?.activeToken ? (
                <Badge className="bg-amber-500/10 text-amber-400 border border-amber-500/25 font-mono text-[10px] tracking-wide py-0.5">
                  Linking Pending
                </Badge>
              ) : (
                <Badge variant="outline" className="border-zinc-800 bg-zinc-900 text-zinc-400 font-mono text-[10px] tracking-wide py-0.5">
                  Not Linked
                </Badge>
              )}
            </div>
            <p className="text-xs text-zinc-400 mt-0.5">
              Receive notification alerts whenever your watched Solana wallets execute
              transactions (active Telegram bot configuration required).
            </p>
          </div>
        </div>
      </div>

      <div className="p-6">
        {isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-8 w-1/3 bg-zinc-900" />
            <Skeleton className="h-10 w-full bg-zinc-900" />
          </div>
        ) : error ? (
          <div className="text-xs text-rose-400 font-mono">
            Could not load Telegram notification settings.
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            {!status?.isConfigured && (
              <div className="flex items-start gap-3 rounded-lg border border-zinc-800/80 bg-zinc-900/30 p-4 text-xs text-zinc-400">
                <ShieldAlert className="h-4 w-4 shrink-0 text-zinc-500 mt-0.5" />
                <div>
                  <p className="font-medium text-zinc-200">Server Configuration Notice</p>
                  <p className="mt-0.5 text-zinc-400 leading-relaxed">
                    Telegram notifications are operating in local preview mode. Setting{" "}
                    <code className="rounded bg-zinc-800/80 px-1 py-0.5 font-mono text-zinc-300 border border-zinc-700/60">
                      TELEGRAM_BOT_TOKEN
                    </code>{" "}
                    in your environment enables automated alert dispatch.
                  </p>
                </div>
              </div>
            )}

            {/* Delivery Status Banner */}
            {status?.lastDelivery && (
              status.lastDelivery.status === "delivered" ? (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-4 py-2.5 text-xs text-emerald-400">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  <div>
                    <span className="font-medium">Last Successful Delivery: </span>
                    <span className="font-mono text-zinc-300">
                      {status.lastDelivery.deliveredAt
                        ? new Date(status.lastDelivery.deliveredAt).toLocaleString()
                        : "Recent alert delivered"}
                    </span>
                  </div>
                </div>
              ) : status.lastDelivery.status === "failed" ? (
                <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/20 bg-rose-500/5 px-4 py-2.5 text-xs text-rose-400">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-rose-300">Delivery Failed</span>
                      {status.lastDelivery.lastAttemptAt && (
                        <span className="font-mono text-[11px] text-zinc-400">
                          ({new Date(status.lastDelivery.lastAttemptAt).toLocaleTimeString()})
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-zinc-300 font-mono text-[11px]">
                      {status.lastDelivery.lastError || "Could not deliver alert to Telegram chat."}
                    </p>
                  </div>
                </div>
              ) : null
            )}

            {status?.isLinked ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-800/80 bg-zinc-950/40 p-4">
                <div>
                  <p className="font-medium text-white text-xs">Active Notification Channel</p>
                  <p className="text-xs text-zinc-400 font-mono mt-0.5">
                    Connected Chat: {status.chatIdMasked ?? "Private Telegram Chat"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={onSendTestAlert}
                    disabled={loading || testLoading}
                    className="h-8 border-zinc-800 bg-zinc-900/80 hover:bg-zinc-800 text-zinc-300 text-xs px-3"
                  >
                    {testLoading ? (
                      <RefreshCw className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Send Test Alert
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={onUnlink}
                    disabled={loading || testLoading}
                    className="h-8 border-zinc-800 bg-zinc-900/80 hover:bg-zinc-800 text-rose-400 hover:text-rose-300 text-xs px-3"
                  >
                    Disconnect
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-xs text-zinc-400">
                  To link your Telegram account, start a private conversation with the CADELYT bot
                  using a single-use token:
                </p>

                {status?.activeToken ? (
                  <div className="rounded-lg border border-zinc-800/80 bg-zinc-950/60 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400 font-medium">
                        One-time linking link
                      </span>
                      <span className="text-[11px] font-mono text-zinc-500">Expires in ~15m</span>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        readOnly
                        value={`https://t.me/${status.botUsername || "CadelytBot"}?start=${status.activeToken}`}
                        className="w-full rounded-md border border-zinc-800 bg-zinc-900/90 px-3 py-1.5 font-mono text-xs text-zinc-200 focus:outline-none"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        className="shrink-0 h-8 border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300"
                        onClick={() =>
                          copyToClipboard(
                            `https://t.me/${status.botUsername || "CadelytBot"}?start=${status.activeToken}`,
                          )
                        }
                      >
                        {copied ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </Button>
                      <Button size="sm" asChild className="shrink-0 h-8 bg-primary text-primary-foreground hover:bg-primary/90">
                        <a
                          href={`https://t.me/${status.botUsername || "CadelytBot"}?start=${status.activeToken}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                          Open in Telegram
                        </a>
                      </Button>
                    </div>

                    <div className="flex justify-end pt-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-xs text-zinc-500 hover:text-rose-400 h-7"
                        onClick={onRevoke}
                        disabled={loading}
                      >
                        <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                        Revoke token
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    onClick={onGenerate}
                    disabled={loading}
                    className="h-8 bg-primary text-primary-foreground hover:bg-primary/90 font-medium text-xs px-3.5"
                  >
                    {loading && <RefreshCw className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                    Generate Telegram Link
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
