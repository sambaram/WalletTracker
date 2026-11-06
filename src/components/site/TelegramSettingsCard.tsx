import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Bell, Check, Copy, ExternalLink, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  generateTelegramLinkToken,
  getTelegramLinkStatus,
  revokeTelegramLinkTokens,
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

  const [loading, setLoading] = useState(false);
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

  function copyToClipboard(text: string) {
    navigator.clipboard.writeText(text);
    setCopied(true);
    toast.success("Copied to clipboard");
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="surface mt-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border bg-background">
            <Bell className="h-5 w-5 text-foreground" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold">Telegram Alert Notifications</h2>
              {status?.isLinked ? (
                <Badge variant="secondary" className="text-xs">
                  Connected
                </Badge>
              ) : (
                <Badge variant="outline" className="text-xs text-subtle">
                  Not Linked
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Receive notification alerts whenever your watched Solana wallets execute
              transactions (active Telegram bot configuration required).
            </p>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-3 pt-5">
          <Skeleton className="h-8 w-1/3" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : error ? (
        <div className="pt-4 text-xs text-destructive">
          Could not load Telegram notification settings.
        </div>
      ) : (
        <div className="pt-5 space-y-4 text-sm">
          {!status?.isConfigured && (
            <div className="flex items-start gap-3 rounded-lg border border-border/60 bg-secondary/50 p-4 text-xs text-muted-foreground">
              <ShieldAlert className="h-4 w-4 shrink-0 text-subtle mt-0.5" />
              <div>
                <p className="font-medium text-foreground">Server Configuration Notice</p>
                <p className="mt-0.5">
                  Telegram notifications are operating in local preview mode. Setting{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono">TELEGRAM_BOT_TOKEN</code>{" "}
                  in your environment enables automated alert dispatch.
                </p>
              </div>
            </div>
          )}

          {status?.isLinked ? (
            <div className="flex items-center justify-between rounded-lg border p-4">
              <div>
                <p className="font-medium">Active Notification Channel</p>
                <p className="text-xs text-muted-foreground font-mono mt-0.5">
                  Connected Chat: {status.chatIdMasked ?? "Private Telegram Chat"}
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={onUnlink} disabled={loading}>
                Disconnect
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-muted-foreground">
                To link your Telegram account, start a private conversation with the CADELYT bot
                using a single-use token:
              </p>

              {status?.activeToken ? (
                <div className="rounded-lg border bg-background p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-subtle uppercase tracking-wider">
                      One-time linking link
                    </span>
                    <span className="text-xs text-muted-foreground">Expires in ~15m</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      readOnly
                      value={`https://t.me/${status.botUsername || "CadelytBot"}?start=${status.activeToken}`}
                      className="w-full rounded border bg-secondary px-3 py-1.5 font-mono text-xs text-foreground focus:outline-none"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      className="shrink-0"
                      onClick={() =>
                        copyToClipboard(
                          `https://t.me/${status.botUsername || "CadelytBot"}?start=${status.activeToken}`,
                        )
                      }
                    >
                      {copied ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </Button>
                    <Button size="sm" asChild className="shrink-0">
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
                      className="text-xs text-muted-foreground hover:text-destructive"
                      onClick={onRevoke}
                      disabled={loading}
                    >
                      <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                      Revoke token
                    </Button>
                  </div>
                </div>
              ) : (
                <Button size="sm" onClick={onGenerate} disabled={loading} className="press">
                  {loading && <RefreshCw className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  Generate Telegram Link
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
