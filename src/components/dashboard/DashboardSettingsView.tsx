import React, { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Check,
  Copy,
  ExternalLink,
  EyeOff,
  Filter,
  Link2,
  Loader2,
  LogOut,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Unlink,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  clearTelegramWalletAlertOverrides,
  generateTelegramLinkToken,
  getTelegramAlertPreferences,
  getTelegramLinkStatus,
  sendTelegramTestAlert,
  unlinkTelegram,
  updateTelegramAlertPreferences,
} from "@/lib/telegram-settings.functions";
import type { PlanFeatures } from "@/lib/plans";
import type { AlertActionTypes, AlertMarketCapFilter } from "@/lib/scam-detector";

export const SIGNAL_FILTERS_STORAGE_KEY = "cadelyt_signal_filters_v1";
export const SIGNAL_FILTERS_EVENT = "cadelyt:signal-filters-changed";

export interface SignalFilterSettings {
  hideObservedOnly: boolean;
  hideMicroDust: boolean;
  alertOnScammerOfac: boolean;
}

export const DEFAULT_SIGNAL_FILTERS: SignalFilterSettings = {
  hideObservedOnly: true,
  hideMicroDust: true,
  alertOnScammerOfac: true,
};

/** Reads persisted noise/compliance filters. SSR-safe and storage-failure safe. */
export function readSignalFilters(): SignalFilterSettings {
  if (typeof window === "undefined") return DEFAULT_SIGNAL_FILTERS;
  try {
    const raw = window.localStorage.getItem(SIGNAL_FILTERS_STORAGE_KEY);
    if (!raw) return DEFAULT_SIGNAL_FILTERS;
    const parsed = JSON.parse(raw) as Partial<SignalFilterSettings> | null;
    if (!parsed || typeof parsed !== "object") return DEFAULT_SIGNAL_FILTERS;
    return {
      hideObservedOnly:
        typeof parsed.hideObservedOnly === "boolean"
          ? parsed.hideObservedOnly
          : DEFAULT_SIGNAL_FILTERS.hideObservedOnly,
      hideMicroDust:
        typeof parsed.hideMicroDust === "boolean"
          ? parsed.hideMicroDust
          : DEFAULT_SIGNAL_FILTERS.hideMicroDust,
      alertOnScammerOfac:
        typeof parsed.alertOnScammerOfac === "boolean"
          ? parsed.alertOnScammerOfac
          : DEFAULT_SIGNAL_FILTERS.alertOnScammerOfac,
    };
  } catch {
    return DEFAULT_SIGNAL_FILTERS;
  }
}

/** Persists filters and notifies same-tab consumers (Dashboard Overview). */
export function writeSignalFilters(next: SignalFilterSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SIGNAL_FILTERS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage can be unavailable in private mode; the in-memory state still works.
  }
  window.dispatchEvent(new Event(SIGNAL_FILTERS_EVENT));
}

interface DashboardSettingsViewProps {
  userId?: string | null | undefined;
  userEmail?: string | null | undefined;
  onSignOut: () => Promise<void>;
}

type GeneratedTelegramLink = {
  linkUrl: string;
  expiresAt: number;
};

function formatCountdown(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function readableError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function DashboardSettingsView({
  userId,
  userEmail,
  onSignOut,
}: DashboardSettingsViewProps) {
  const [copied, setCopied] = useState(false);
  const [generatedLink, setGeneratedLink] = useState<GeneratedTelegramLink | null>(null);
  const [telegramCopied, setTelegramCopied] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [signalFilters, setSignalFilters] = useState<SignalFilterSettings>(() =>
    readSignalFilters(),
  );
  const [minSolThreshold, setMinSolThreshold] = useState<number>(0);
  const [minConvictionMultiple, setMinConvictionMultiple] = useState<number>(0);
  const [alertOnFirstTokenBuy, setAlertOnFirstTokenBuy] = useState<boolean>(true);
  const [minTradeUsd, setMinTradeUsd] = useState<number>(100);
  const [minTradeSol, setMinTradeSol] = useState<number>(0.25);
  const [alertActionTypes, setAlertActionTypes] = useState<AlertActionTypes>("both");
  const [marketCapFilter, setMarketCapFilter] = useState<AlertMarketCapFilter>("any");
  const [confluenceOnly, setConfluenceOnly] = useState<boolean>(false);
  const [alertOnTransfers, setAlertOnTransfers] = useState<boolean>(false);
  const [dcaCooldownSeconds, setDcaCooldownSeconds] = useState<number>(180);
  const [planFeatures, setPlanFeatures] = useState<PlanFeatures | null>(null);
  const [isSyncedWithTelegram, setIsSyncedWithTelegram] = useState(false);

  const getStatus = useServerFn(getTelegramLinkStatus);
  const generateLink = useServerFn(generateTelegramLinkToken);
  const sendTestAlert = useServerFn(sendTelegramTestAlert);
  const disconnectTelegram = useServerFn(unlinkTelegram);
  const loadAlertPreferences = useServerFn(getTelegramAlertPreferences);
  const saveAlertPreferences = useServerFn(updateTelegramAlertPreferences);
  const clearWalletOverrides = useServerFn(clearTelegramWalletAlertOverrides);

  const statusQuery = useQuery({
    queryKey: ["telegram-link-status", userId],
    queryFn: async () => getStatus(),
    enabled: Boolean(userId),
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (query.state.data?.isLinked ? 60_000 : 5_000),
    retry: false,
  });

  const telegramStatus = statusQuery.data;

  const alertPrefsQuery = useQuery({
    queryKey: ["telegram-alert-preferences", userId, Boolean(telegramStatus?.isLinked)],
    queryFn: async () => {
      if (typeof loadAlertPreferences !== "function") return null;
      return (await loadAlertPreferences()) ?? null;
    },
    enabled: Boolean(
      userId && telegramStatus?.isLinked && typeof loadAlertPreferences === "function",
    ),
    retry: false,
  });

  useEffect(() => {
    const res = alertPrefsQuery.data;
    if (!res?.ok || !res.durable) return;
    const synced: SignalFilterSettings = {
      hideObservedOnly: res.preferences.hideObservedOnly,
      hideMicroDust: res.preferences.hideMicroDust,
      alertOnScammerOfac: res.preferences.alertOnAmlThreat,
    };
    setSignalFilters(synced);
    writeSignalFilters(synced);
    setMinSolThreshold(res.preferences.minSolThreshold);
    setMinConvictionMultiple(res.preferences.minConvictionMultiple);
    setAlertOnFirstTokenBuy(res.preferences.alertOnFirstTokenBuy);
    setMinTradeUsd(res.preferences.minTradeUsd);
    setMinTradeSol(res.preferences.minTradeSol);
    setAlertActionTypes(res.preferences.alertActionTypes);
    setMarketCapFilter(res.preferences.marketCapFilter);
    setConfluenceOnly(res.preferences.confluenceOnly);
    setAlertOnTransfers(res.preferences.alertOnTransfers);
    setDcaCooldownSeconds(res.preferences.dcaCooldownSeconds);
    setPlanFeatures(res.features ?? null);
    setIsSyncedWithTelegram(true);
  }, [alertPrefsQuery.data]);

  const persistTelegramPrefs = async (patch: {
    hideObservedOnly?: boolean;
    hideMicroDust?: boolean;
    alertOnAmlThreat?: boolean;
    minSolThreshold?: number;
    minConvictionMultiple?: number;
    alertOnFirstTokenBuy?: boolean;
    minTradeUsd?: number;
    minTradeSol?: number;
    alertActionTypes?: AlertActionTypes;
    marketCapFilter?: AlertMarketCapFilter;
    confluenceOnly?: boolean;
    alertOnTransfers?: boolean;
    dcaCooldownSeconds?: number;
  }) => {
    if (!telegramStatus?.isLinked || typeof saveAlertPreferences !== "function") return;
    try {
      const res = await saveAlertPreferences({ data: patch });
      if (res?.ok && res.durable) {
        setIsSyncedWithTelegram(true);
      }
    } catch {
      // keep local changes functional even if remote preference update is unavailable
    }
  };

  const updateSignalFilter = (key: keyof SignalFilterSettings, value: boolean) => {
    const next = { ...signalFilters, [key]: value };
    setSignalFilters(next);
    writeSignalFilters(next);
    toast.success("Signal filters updated");
    const patch =
      key === "alertOnScammerOfac"
        ? { alertOnAmlThreat: value }
        : key === "hideObservedOnly"
          ? { hideObservedOnly: value }
          : { hideMicroDust: value };
    void persistTelegramPrefs(patch);
  };

  const updateMinSolThreshold = (value: number) => {
    setMinSolThreshold(value);
    toast.success(
      value > 0
        ? `Telegram alerts filtered to >= ${value} SOL`
        : "Telegram SOL size filter set to all signed alerts",
    );
    void persistTelegramPrefs({ minSolThreshold: value });
  };

  const updateMinConvictionMultiple = (value: number) => {
    setMinConvictionMultiple(value);
    toast.success(
      value > 0
        ? `BUY alerts below ${value}x the wallet's 30D average will be held back`
        : "Conviction filter off: every BUY alert is delivered",
    );
    void persistTelegramPrefs({ minConvictionMultiple: value });
  };

  const updateAlertOnFirstTokenBuy = (value: boolean) => {
    setAlertOnFirstTokenBuy(value);
    toast.success(
      value
        ? "First buy of a token always alerts"
        : "First buys must also clear the conviction threshold",
    );
    void persistTelegramPrefs({ alertOnFirstTokenBuy: value });
  };

  const updateMinTradeUsd = (value: number) => {
    setMinTradeUsd(value);
    toast.success(
      value > 0
        ? `Telegram alerts filtered to trades ≥ $${value}`
        : "Minimum trade-size filter disabled",
    );
    void persistTelegramPrefs({ minTradeUsd: value });
  };

  const updateMinTradeSol = (value: number) => {
    setMinTradeSol(value);
    toast.success(`SOL fallback minimum set to ${value} SOL`);
    void persistTelegramPrefs({ minTradeSol: value });
  };

  const handleClearWalletOverrides = async () => {
    if (typeof clearWalletOverrides !== "function") return;
    try {
      const res = await clearWalletOverrides();
      if (res?.ok) {
        toast.success("Per-wallet $500 shortcuts cleared");
      } else {
        toast.error(res?.error ?? "Could not reset per-wallet filters");
      }
    } catch {
      toast.error("Could not reset per-wallet filters");
    }
  };

  const updateAlertActionTypes = (value: AlertActionTypes) => {
    setAlertActionTypes(value);
    toast.success(
      value === "buy"
        ? "Only BUY alerts will be delivered"
        : value === "sell"
          ? "Only SELL alerts will be delivered"
          : "BUY and SELL alerts will be delivered",
    );
    void persistTelegramPrefs({ alertActionTypes: value });
  };

  const updateMarketCapFilter = (value: AlertMarketCapFilter) => {
    setMarketCapFilter(value);
    toast.success(
      value === "under_5m"
        ? "Only tokens under $5M market cap will alert"
        : value === "over_10m"
          ? "Only tokens above $10M market cap will alert"
          : "Market-cap filter disabled",
    );
    void persistTelegramPrefs({ marketCapFilter: value });
  };

  const updateConfluenceOnly = (value: boolean) => {
    setConfluenceOnly(value);
    toast.success(
      value
        ? "Confluence-only: 2+ wallets buying in 1h"
        : "Confluence-only mode off: individual buys alert",
    );
    void persistTelegramPrefs({ confluenceOnly: value });
  };

  const updateAlertOnTransfers = (value: boolean) => {
    setAlertOnTransfers(value);
    toast.success(
      value
        ? "Fresh-wallet funding and transfer alerts enabled"
        : "Transfer noise suppressed: swaps only",
    );
    void persistTelegramPrefs({ alertOnTransfers: value });
  };

  const updateDcaCooldownSeconds = (value: number) => {
    setDcaCooldownSeconds(value);
    toast.success(
      value > 0
        ? `DCA orders folded into one message for ${value / 60} min`
        : "DCA folding disabled: every swap alerts",
    );
    void persistTelegramPrefs({ dcaCooldownSeconds: value });
  };

  // Unknown plan (older API response) fails open in the UI; the server still
  // clamps every stored value to the tier contract before delivery.
  const canCustomTradeFilters = planFeatures ? planFeatures.customAlertFilters : true;
  const canMarketCapFilter = planFeatures ? planFeatures.marketCapFilter : true;
  const canConfluenceOnly = planFeatures ? planFeatures.confluenceOnly : true;
  // Show the value the server will actually enforce when the tier is locked.
  const effectiveMinTradeUsd = canCustomTradeFilters ? minTradeUsd : 100;
  const effectiveMinTradeSol = canCustomTradeFilters ? minTradeSol : 0.25;
  const effectiveAlertActionTypes = canCustomTradeFilters ? alertActionTypes : "buy";
  const effectiveMarketCapFilter = canMarketCapFilter ? marketCapFilter : "any";
  const effectiveConfluenceOnly = canConfluenceOnly ? confluenceOnly : false;

  const statusTokenLink =
    telegramStatus?.activeToken && telegramStatus.botUsername
      ? `https://t.me/${encodeURIComponent(telegramStatus.botUsername)}?start=${telegramStatus.activeToken}`
      : null;
  const telegramLink = generatedLink?.linkUrl ?? statusTokenLink;
  const telegramExpiresAt = generatedLink?.expiresAt ?? telegramStatus?.tokenExpiresAt ?? null;
  const secondsRemaining =
    telegramExpiresAt === null ? 0 : Math.max(0, Math.ceil((telegramExpiresAt - clock) / 1000));
  const hasActiveTelegramLink = Boolean(telegramLink && secondsRemaining > 0);

  useEffect(() => {
    if (telegramExpiresAt === null) return;
    setClock(Date.now());
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [telegramExpiresAt]);

  const copyUserId = () => {
    if (!userId) return;
    navigator.clipboard.writeText(userId);
    setCopied(true);
    toast.success("User ID copied to clipboard");
    setTimeout(() => setCopied(false), 2000);
  };

  const handleGenerateTelegramLink = async () => {
    setIsGenerating(true);
    const isTest = typeof process !== "undefined" && Boolean(process.env["VITEST"]);
    let newTab: Window | null = null;
    if (!isTest && typeof window !== "undefined") {
      try {
        newTab = window.open("about:blank", "_blank");
      } catch {
        newTab = null;
      }
    }

    try {
      const result = await generateLink();
      setGeneratedLink({ linkUrl: result.linkUrl, expiresAt: result.expiresAt });
      setClock(Date.now());
      setTelegramCopied(false);

      if (!isTest && typeof window !== "undefined") {
        try {
          if (newTab && !newTab.closed) {
            newTab.location.href = result.linkUrl;
          } else {
            const anchor = document.createElement("a");
            anchor.href = result.linkUrl;
            anchor.target = "_blank";
            anchor.rel = "noopener noreferrer";
            document.body.appendChild(anchor);
            anchor.click();
            document.body.removeChild(anchor);
          }
        } catch {
          window.open(result.linkUrl, "_blank", "noopener,noreferrer");
        }
      }

      toast.success("Opening Telegram in a new tab...");
    } catch (error) {
      if (newTab && !newTab.closed) {
        newTab.close();
      }
      toast.error(readableError(error, "Could not generate a Telegram connection link"));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCopyTelegramLink = async () => {
    if (!telegramLink) return;
    try {
      await navigator.clipboard.writeText(telegramLink);
      setTelegramCopied(true);
      toast.success("Telegram link copied to clipboard");
      window.setTimeout(() => setTelegramCopied(false), 2000);
    } catch {
      toast.error("Could not copy the Telegram link");
    }
  };

  const handleSendTelegramTest = async () => {
    setIsSendingTest(true);
    try {
      await sendTestAlert();
      toast.success("Test alert sent to Telegram");
      await statusQuery.refetch();
    } catch (error) {
      toast.error(readableError(error, "Could not send a Telegram test alert"));
    } finally {
      setIsSendingTest(false);
    }
  };

  const handleDisconnectTelegram = async () => {
    setIsDisconnecting(true);
    try {
      await disconnectTelegram();
      setGeneratedLink(null);
      setTelegramCopied(false);
      await statusQuery.refetch();
      toast.success("Telegram disconnected");
    } catch (error) {
      toast.error(readableError(error, "Could not disconnect Telegram"));
    } finally {
      setIsDisconnecting(false);
    }
  };

  return (
    <div className="space-y-8 max-w-4xl">
      {/* Account Identity */}
      <div className="rounded-2xl border border-white/[0.08] bg-black/60 backdrop-blur-2xl p-6 sm:p-8 shadow-[0_10px_35px_rgba(0,0,0,0.5)]">
        <h2 className="text-sm font-bold tracking-tight font-sans text-white mb-1">
          Account &amp; Authentication
        </h2>
        <p className="text-xs text-zinc-300 mb-6 leading-relaxed font-normal drop-shadow-sm">
          Cryptographically signed session authenticated via Supabase Auth &amp; Row Level Security.
        </p>

        <div className="space-y-3 text-xs font-sans">
          <div className="flex flex-wrap items-center justify-between gap-2 p-4 rounded-xl border border-white/[0.08] bg-white/[0.02] backdrop-blur-md">
            <div className="min-w-0">
              <span className="text-zinc-400 block text-[10px] uppercase tracking-wider font-mono">
                Authenticated Email
              </span>
              <span className="text-white text-xs break-all mt-1 block font-medium drop-shadow-sm">
                {userEmail || "Session Active"}
              </span>
            </div>
            <Badge
              variant="outline"
              className="rounded-full border border-white/[0.14] bg-white/[0.04] text-zinc-200 text-[10px] px-3 py-1 backdrop-blur-md"
            >
              Verified
            </Badge>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl border border-white/[0.08] bg-white/[0.02] backdrop-blur-md">
            <div className="min-w-0 flex-1">
              <span className="text-zinc-400 block text-[10px] uppercase tracking-wider font-mono">
                Internal User ID
              </span>
              <span className="text-zinc-200 text-xs break-all mt-1 block font-mono">
                {userId || "—"}
              </span>
            </div>
            {userId && (
              <Button
                size="sm"
                variant="ghost"
                onClick={copyUserId}
                className="h-8 rounded-full text-xs text-zinc-200 hover:text-white hover:bg-white/[0.08] border border-white/[0.12] px-3.5 shrink-0 cursor-pointer transition-all"
              >
                {copied ? (
                  <Check className="h-3 w-3 text-white mr-1" />
                ) : (
                  <Copy className="h-3 w-3 mr-1" />
                )}
                Copy ID
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Telegram Alerts */}
      <div className="cadelyt-linear-panel cadelyt-enter cadelyt-delay-1 rounded-[20px] p-5 sm:p-6">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold tracking-tight text-white">
              <Link2 className="h-4 w-4 text-white" />
              Telegram Alerts
            </h2>
            <p className="text-xs leading-relaxed text-zinc-400">
              Link a private Telegram chat to receive transaction alerts from your tracked wallets.
            </p>
          </div>
          {telegramStatus?.isLinked && (
            <Badge
              variant="outline"
              className="rounded-full border-white/25 bg-white/[0.10] px-2.5 text-[10px] text-white"
            >
              <span className="mr-1.5 h-1.5 w-1.5 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.7)]" />
              Connected
            </Badge>
          )}
        </div>

        {!userId ? (
          <p className="text-xs text-zinc-400">Sign in to connect Telegram alerts.</p>
        ) : statusQuery.isLoading ? (
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Checking Telegram connection status...
          </div>
        ) : statusQuery.isError ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/20 bg-white/[0.04] p-3.5">
            <span className="text-xs text-zinc-200">Telegram status is unavailable.</span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void statusQuery.refetch()}
              className="h-8 rounded-full border border-white/[0.08] px-3 text-xs text-white"
            >
              Retry
            </Button>
          </div>
        ) : telegramStatus?.isLinked ? (
          <div className="space-y-3">
            <div className="cadelyt-linear-row flex flex-wrap items-center justify-between gap-3 rounded-xl p-3.5 text-xs font-sans">
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-zinc-500">
                  Linked Chat ID
                </span>
                <span className="mt-1 block text-white font-medium font-sans">
                  {telegramStatus.chatIdMasked ?? "Connected"}
                </span>
                {telegramStatus.botUsername ? (
                  <span className="mt-0.5 block text-zinc-400 font-sans text-xs">
                    @{telegramStatus.botUsername}
                  </span>
                ) : null}
              </div>
              <span className="text-[10px] uppercase tracking-[0.16em] text-zinc-500">
                Private DM
              </span>
            </div>

            {telegramStatus.lastDelivery && (
              <div className="flex items-center justify-between text-xs font-sans text-zinc-400 p-2.5 rounded-lg bg-black/40 border border-white/5">
                <span>Last Alert Status</span>
                <span className="uppercase text-[10px] font-mono font-medium text-white bg-white/[0.08] px-2 py-0.5 rounded border border-white/20">
                  {telegramStatus.lastDelivery.status.toUpperCase()}
                </span>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                onClick={handleSendTelegramTest}
                disabled={isSendingTest || !telegramStatus.isConfigured}
                className="h-9 rounded-full px-4 text-xs"
              >
                {isSendingTest ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                {isSendingTest ? "Sending..." : "Send Test Alert"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={handleDisconnectTelegram}
                disabled={isDisconnecting}
                className="h-9 rounded-full border border-white/20 px-4 text-xs text-zinc-200 hover:bg-white/[0.08] hover:text-white"
              >
                {isDisconnecting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Unlink className="h-3.5 w-3.5" />
                )}
                {isDisconnecting ? "Disconnecting..." : "Disconnect"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-zinc-300">
              Open the CADELYT bot in Telegram and confirm the start link. Each link is single-use
              and expires after 15 minutes.
            </p>

            {!telegramStatus?.isConfigured && (
              <p className="rounded-xl border border-white/20 bg-white/[0.04] p-3 text-xs text-zinc-200">
                Bot Token Configuration Required: TELEGRAM_BOT_TOKEN is incomplete or not configured
                on the server.
              </p>
            )}

            <Button
              size="sm"
              onClick={handleGenerateTelegramLink}
              disabled={isGenerating || !telegramStatus?.isConfigured}
              className="h-9 rounded-full px-4 text-xs"
            >
              {isGenerating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Link2 className="h-3.5 w-3.5" />
              )}
              {isGenerating ? "Generating..." : "Connect Telegram"}
            </Button>

            {hasActiveTelegramLink && telegramLink && (
              <div className="space-y-3 rounded-xl border border-white/15 bg-white/[0.04] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] uppercase tracking-[0.16em] text-emerald-400 font-sans font-medium">
                    Link ready • Auto-Redirecting
                  </span>
                  <span
                    className="font-sans text-xs text-zinc-300"
                    aria-label="Telegram link time remaining"
                  >
                    Expires in {formatCountdown(secondsRemaining)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={telegramLink}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 h-9 px-4 rounded-full bg-white text-black font-semibold text-xs hover:bg-zinc-200 transition-all shadow-[0_4px_16px_rgba(255,255,255,0.2)]"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                    Open Telegram Directly
                  </a>

                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={handleCopyTelegramLink}
                    className="h-9 rounded-full border border-white/[0.12] px-3.5 text-xs text-zinc-300 hover:text-white hover:bg-white/[0.06]"
                  >
                    {telegramCopied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {telegramCopied ? "Copied" : "Copy Link"}
                  </Button>
                </div>

                <code
                  data-testid="telegram-link-url"
                  className="block break-all rounded-lg border border-white/[0.08] bg-black/50 px-3 py-2 font-mono text-[11px] leading-relaxed text-zinc-400"
                >
                  {telegramLink}
                </code>
              </div>
            )}

            {!hasActiveTelegramLink && telegramLink && (
              <p className="text-xs text-zinc-400">
                This connection link expired. Generate a fresh link to continue.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Signal Noise & Compliance Filters */}
      <div className="cadelyt-linear-panel cadelyt-enter cadelyt-delay-2 rounded-[20px] p-5 sm:p-6">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold tracking-tight text-white">
              <SlidersHorizontal className="h-4 w-4 text-white" />
              Signal Noise &amp; Compliance
            </h2>
            <p className="text-xs leading-relaxed text-zinc-400">
              Control which on-chain events reach your telemetry and how scammer exposure is
              surfaced across tracked wallets.
            </p>
          </div>
          <Badge
            variant="outline"
            className="rounded-full border-white/[0.12] bg-white/[0.04] px-2.5 text-[10px] text-zinc-300"
          >
            {isSyncedWithTelegram ? "Synced with Telegram" : "Saved locally"}
          </Badge>
        </div>

        <div className="space-y-2.5">
          {(
            [
              {
                key: "hideObservedOnly",
                label: "Hide Observed-Only MEV Noise",
                description:
                  "Suppress third-party arbitrage, liquidations, and multi-hop DEX routing where the tracked wallet was only mentioned and paid 0 SOL in fees.",
                icon: EyeOff,
              },
              {
                key: "hideMicroDust",
                label: "Hide Micro-SOL Dust",
                description:
                  "Drop unsolicited inbound transfers at or below 0.00005 SOL used for address-poisoning and dusting campaigns.",
                icon: Filter,
              },
              {
                key: "alertOnScammerOfac",
                label: "Scammer / OFAC Alerts",
                description:
                  "Keep Layer 1 OFAC SDN, live Treasury, Scorechain, and 1-hop funder matches visible in watchlist badges and telemetry.",
                icon: ShieldAlert,
              },
            ] as const
          ).map((row) => {
            const Icon = row.icon;
            return (
              <div
                key={row.key}
                className="cadelyt-linear-row flex flex-wrap items-center justify-between gap-3 rounded-xl p-3.5"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04]">
                    <Icon className="h-3.5 w-3.5 text-zinc-200" />
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor={`signal-filter-${row.key}`}
                      className="text-xs font-medium text-white"
                    >
                      {row.label}
                    </label>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                      {row.description}
                    </p>
                  </div>
                </div>
                <Switch
                  id={`signal-filter-${row.key}`}
                  aria-label={row.label}
                  checked={signalFilters[row.key]}
                  onCheckedChange={(checked) => updateSignalFilter(row.key, checked)}
                  className="shrink-0 data-[state=checked]:bg-white data-[state=unchecked]:bg-white/15"
                />
              </div>
            );
          })}
        </div>

        {telegramStatus?.isLinked && (
          <div className="mt-3 cadelyt-linear-row flex flex-wrap items-center justify-between gap-3 rounded-xl p-3.5">
            <div className="min-w-0">
              <div className="text-xs font-medium text-white">
                Minimum Telegram Alert Size (SOL)
              </div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                Suppress small signed transactions below this SOL threshold in Telegram push alerts.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {[0, 0.05, 0.1, 0.5, 1, 5].map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => updateMinSolThreshold(val)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-mono transition-all cursor-pointer border ${
                    minSolThreshold === val
                      ? "bg-white text-black border-white font-semibold"
                      : "bg-white/[0.04] text-zinc-300 border-white/10 hover:border-white/25 hover:text-white"
                  }`}
                >
                  {val === 0 ? "All" : `${val} SOL`}
                </button>
              ))}
            </div>
          </div>
        )}

        {telegramStatus?.isLinked && (
          <div className="mt-3 cadelyt-linear-row rounded-xl p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-white">Minimum trade size (USD)</div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                  Skip dust, bot test orders and small moves below this value. Free is fixed at
                  $100; Starter and Pro can adjust.
                </p>
                <button
                  type="button"
                  onClick={handleClearWalletOverrides}
                  className="mt-1 text-[10px] text-zinc-500 underline decoration-white/20 underline-offset-2 hover:text-zinc-200 cursor-pointer"
                >
                  Reset per-wallet $500 shortcuts
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[50, 100, 500, 1000, 5000].map((val) => {
                  const locked = !canCustomTradeFilters && val !== 100;
                  return (
                    <button
                      key={val}
                      type="button"
                      disabled={locked}
                      title={locked ? "Upgrade to Starter to customise this filter" : undefined}
                      onClick={() => updateMinTradeUsd(val)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-mono transition-all border ${
                        effectiveMinTradeUsd === val
                          ? "bg-white text-black border-white font-semibold"
                          : locked
                            ? "bg-white/[0.02] text-zinc-600 border-white/5 cursor-not-allowed"
                            : "bg-white/[0.04] text-zinc-300 border-white/10 hover:border-white/25 hover:text-white cursor-pointer"
                      }`}
                    >
                      {val >= 1000 ? `$${val / 1000}k` : `$${val}`}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-white">SOL fallback minimum</div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                  Used only when a USD value cannot be established. Free is fixed at 0.25 SOL.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[0.25, 0.5, 1, 5].map((val) => {
                  const locked = !canCustomTradeFilters;
                  return (
                    <button
                      key={val}
                      type="button"
                      disabled={locked}
                      title={locked ? "Upgrade to Starter to customise this filter" : undefined}
                      onClick={() => updateMinTradeSol(val)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-mono transition-all border ${
                        effectiveMinTradeSol === val
                          ? "bg-white text-black border-white font-semibold"
                          : locked
                            ? "bg-white/[0.02] text-zinc-600 border-white/5 cursor-not-allowed"
                            : "bg-white/[0.04] text-zinc-300 border-white/10 hover:border-white/25 hover:text-white cursor-pointer"
                      }`}
                    >
                      {val} SOL
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-white">Alert on</div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                  Free delivers BUY alerts only. Starter and Pro can follow sells too.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { value: "buy", label: "Buy only" },
                    { value: "sell", label: "Sell only" },
                    { value: "both", label: "Buy & Sell" },
                  ] as const
                ).map((option) => {
                  const locked = !canCustomTradeFilters && option.value !== "buy";
                  return (
                    <button
                      key={option.value}
                      type="button"
                      disabled={locked}
                      title={locked ? "Upgrade to Starter to track sells" : undefined}
                      onClick={() => updateAlertActionTypes(option.value)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-mono transition-all border ${
                        effectiveAlertActionTypes === option.value
                          ? "bg-white text-black border-white font-semibold"
                          : locked
                            ? "bg-white/[0.02] text-zinc-600 border-white/5 cursor-not-allowed"
                            : "bg-white/[0.04] text-zinc-300 border-white/10 hover:border-white/25 hover:text-white cursor-pointer"
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-white">Market-cap band</div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                  Pro: hunt early caps under $5M or only trade established tokens above $10M.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { value: "any", label: "Any MC" },
                    { value: "under_5m", label: "< $5M" },
                    { value: "over_10m", label: "> $10M" },
                  ] as const
                ).map((option) => {
                  const locked = !canMarketCapFilter;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      disabled={locked}
                      title={locked ? "Upgrade to Pro for market-cap filters" : undefined}
                      onClick={() => updateMarketCapFilter(option.value)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-mono transition-all border ${
                        effectiveMarketCapFilter === option.value
                          ? "bg-white text-black border-white font-semibold"
                          : locked
                            ? "bg-white/[0.02] text-zinc-600 border-white/5 cursor-not-allowed"
                            : "bg-white/[0.04] text-zinc-300 border-white/10 hover:border-white/25 hover:text-white cursor-pointer"
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-white">Confluence-only (Pro)</div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                  Deliver only BUYs where 2+ of your wallets bought the same token within one hour.
                </p>
              </div>
              <Switch
                aria-label="Confluence-only mode"
                checked={effectiveConfluenceOnly}
                disabled={!canConfluenceOnly}
                onCheckedChange={updateConfluenceOnly}
                className="shrink-0 data-[state=checked]:bg-white data-[state=unchecked]:bg-white/15 disabled:opacity-40"
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-white">
                  Fresh-wallet funding &amp; transfers
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                  Off by default: only swaps alert. Enable to surface plain transfers and burner
                  funding.
                </p>
              </div>
              <Switch
                aria-label="Fresh-wallet funding and transfer alerts"
                checked={alertOnTransfers}
                onCheckedChange={updateAlertOnTransfers}
                className="shrink-0 data-[state=checked]:bg-white data-[state=unchecked]:bg-white/15"
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-white">DCA / split-order folding</div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                  The same wallet buying one token repeatedly edits the previous alert instead of
                  sending a new one.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { value: 0, label: "Off" },
                  { value: 180, label: "3 min" },
                  { value: 300, label: "5 min" },
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => updateDcaCooldownSeconds(option.value)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-mono transition-all cursor-pointer border ${
                      dcaCooldownSeconds === option.value
                        ? "bg-white text-black border-white font-semibold"
                        : "bg-white/[0.04] text-zinc-300 border-white/10 hover:border-white/25 hover:text-white"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {telegramStatus?.isLinked && (
          <div className="mt-3 cadelyt-linear-row rounded-xl p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-white">
                  Conviction Gate (× wallet 30D average)
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                  Hold back BUY alerts below this multiple of the wallet&apos;s own average order
                  size. 0 delivers every buy.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[0, 1.5, 3, 5].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => updateMinConvictionMultiple(val)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-mono transition-all cursor-pointer border ${
                      minConvictionMultiple === val
                        ? "bg-white text-black border-white font-semibold"
                        : "bg-white/[0.04] text-zinc-300 border-white/10 hover:border-white/25 hover:text-white"
                    }`}
                  >
                    {val === 0 ? "Off" : `${val}x`}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-white">
                  Always alert the first buy of a token
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                  A wallet entering a new token is a signal even when the size is ordinary.
                </p>
              </div>
              <Switch
                aria-label="Always alert the first buy of a token"
                checked={alertOnFirstTokenBuy}
                onCheckedChange={updateAlertOnFirstTokenBuy}
                className="shrink-0 data-[state=checked]:bg-white data-[state=unchecked]:bg-white/15"
              />
            </div>
          </div>
        )}

        <p className="mt-4 text-[11px] leading-relaxed text-zinc-500">
          Preferences are stored in this browser
          {telegramStatus?.isLinked ? " and synced to your Telegram push filter" : ""}. Overview and
          Live Activity apply observed-only and dust filters immediately.
        </p>
      </div>

      {/* Infrastructure & RPC Connection Status */}
      <div className="cadelyt-prism cadelyt-enter cadelyt-delay-3 rounded-[20px] p-5 sm:p-6">
        <h2 className="text-sm font-semibold tracking-tight text-white mb-1">
          RPC Telemetry &amp; Node Health
        </h2>
        <p className="text-xs text-zinc-400 mb-5 leading-relaxed">
          Mainnet-beta connectivity parameters and client multiplexing limits.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-sans">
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
            <span className="text-white font-semibold inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)]" />
              WSS logsSubscribe
            </span>
            <span className="text-[10px] text-zinc-400 block">Mentions filter active</span>
          </div>

          <div className="cadelyt-linear-row p-4 rounded-xl space-y-1">
            <span className="text-zinc-500 block text-[10px] uppercase tracking-wider">
              Resilience Layer
            </span>
            <span className="text-white font-semibold block">Exponential Backoff</span>
            <span className="text-[10px] text-zinc-400 block">
              Full jitter + Retry-After RFC 7231
            </span>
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
      <div className="cadelyt-enter cadelyt-delay-4 rounded-[20px] border border-white/20 bg-black/75 backdrop-blur-2xl shadow-[0_18px_44px_-18px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(255,255,255,0.1)] p-5 sm:p-6">
        <h2 className="text-sm font-semibold tracking-tight text-white mb-1">Terminate Session</h2>
        <p className="text-xs text-zinc-400 mb-4 leading-relaxed">
          Safely invalidate your current authentication token and exit the CADELYT terminal.
        </p>

        <Button
          size="sm"
          variant="outline"
          onClick={onSignOut}
          className="h-9 px-4 rounded-full bg-white/[0.08] text-white border border-white/25 hover:bg-white hover:text-black text-xs font-medium cursor-pointer transition-all"
        >
          <LogOut className="mr-1.5 h-3.5 w-3.5" />
          Sign Out of Terminal
        </Button>
      </div>
    </div>
  );
}
