import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  DashboardSettingsView,
  SIGNAL_FILTERS_EVENT,
  SIGNAL_FILTERS_STORAGE_KEY,
} from "./DashboardSettingsView";
import * as telegramSettingsFns from "@/lib/telegram-settings.functions";

vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
}));

vi.mock("@/lib/telegram-settings.functions", () => ({
  getTelegramLinkStatus: vi.fn(),
  generateTelegramLinkToken: vi.fn(),
  unlinkTelegram: vi.fn(),
  sendTelegramTestAlert: vi.fn(),
  getTelegramAlertPreferences: vi.fn(),
  updateTelegramAlertPreferences: vi.fn(),
  clearTelegramWalletAlertOverrides: vi.fn(),
}));

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe("DashboardSettingsView", () => {
  const defaultProps = {
    userId: "test-user-uuid-1234",
    userEmail: "pilot@cadelyt.com",
    onSignOut: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it("renders account identity and authentication details", async () => {
    vi.mocked(telegramSettingsFns.getTelegramLinkStatus).mockResolvedValue({
      isConfigured: true,
      isLinked: false,
      botUsername: "CadelytBot",
      activeToken: null,
      tokenExpiresAt: null,
      chatIdMasked: null,
      lastDelivery: null,
    });

    renderWithClient(<DashboardSettingsView {...defaultProps} />);

    expect(screen.getByText("Account & Authentication")).toBeInTheDocument();
    expect(screen.getByText("pilot@cadelyt.com")).toBeInTheDocument();
    expect(screen.getByText("test-user-uuid-1234")).toBeInTheDocument();
    expect(screen.getByText("RPC Telemetry & Node Health")).toBeInTheDocument();
    expect(screen.getByText("Terminate Session")).toBeInTheDocument();
    expect(screen.getByText("Signal Noise & Compliance")).toBeInTheDocument();
  });

  it("renders noise and compliance filters enabled by default", async () => {
    vi.mocked(telegramSettingsFns.getTelegramLinkStatus).mockResolvedValue({
      isConfigured: true,
      isLinked: false,
      botUsername: "CadelytBot",
      activeToken: null,
      tokenExpiresAt: null,
      chatIdMasked: null,
      lastDelivery: null,
    });

    renderWithClient(<DashboardSettingsView {...defaultProps} />);

    expect(await screen.findByText("Signal Noise & Compliance")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Hide Observed-Only MEV Noise" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("switch", { name: "Hide Micro-SOL Dust" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("switch", { name: "Scammer / OFAC Alerts" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("persists filter toggles locally and notifies same-tab consumers", async () => {
    vi.mocked(telegramSettingsFns.getTelegramLinkStatus).mockResolvedValue({
      isConfigured: true,
      isLinked: false,
      botUsername: "CadelytBot",
      activeToken: null,
      tokenExpiresAt: null,
      chatIdMasked: null,
      lastDelivery: null,
    });

    const onChange = vi.fn();
    window.addEventListener(SIGNAL_FILTERS_EVENT, onChange);

    renderWithClient(<DashboardSettingsView {...defaultProps} />);

    const dustSwitch = await screen.findByRole("switch", { name: "Hide Micro-SOL Dust" });
    fireEvent.click(dustSwitch);

    expect(dustSwitch).toHaveAttribute("aria-checked", "false");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(window.localStorage.getItem(SIGNAL_FILTERS_STORAGE_KEY) ?? "{}"),
    ).toMatchObject({
      hideObservedOnly: true,
      hideMicroDust: false,
      alertOnScammerOfac: true,
    });

    window.removeEventListener(SIGNAL_FILTERS_EVENT, onChange);
  });

  it("restores persisted filter preferences on mount", async () => {
    vi.mocked(telegramSettingsFns.getTelegramLinkStatus).mockResolvedValue({
      isConfigured: true,
      isLinked: false,
      botUsername: "CadelytBot",
      activeToken: null,
      tokenExpiresAt: null,
      chatIdMasked: null,
      lastDelivery: null,
    });

    window.localStorage.setItem(
      SIGNAL_FILTERS_STORAGE_KEY,
      JSON.stringify({
        hideObservedOnly: false,
        hideMicroDust: false,
        alertOnScammerOfac: true,
      }),
    );

    renderWithClient(<DashboardSettingsView {...defaultProps} />);

    expect(
      await screen.findByRole("switch", { name: "Hide Observed-Only MEV Noise" }),
    ).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("switch", { name: "Hide Micro-SOL Dust" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(screen.getByRole("switch", { name: "Scammer / OFAC Alerts" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("renders notice when Telegram bot is not configured on server", async () => {
    vi.mocked(telegramSettingsFns.getTelegramLinkStatus).mockResolvedValue({
      isConfigured: false,
      isLinked: false,
      botUsername: null,
      activeToken: null,
      tokenExpiresAt: null,
      chatIdMasked: null,
      lastDelivery: null,
    });

    renderWithClient(<DashboardSettingsView {...defaultProps} />);

    expect(await screen.findByText(/Bot Token Configuration Required/i)).toBeInTheDocument();
    expect(screen.getByText(/TELEGRAM_BOT_TOKEN/)).toBeInTheDocument();
  });

  it("renders connect button when configured but not linked", async () => {
    vi.mocked(telegramSettingsFns.getTelegramLinkStatus).mockResolvedValue({
      isConfigured: true,
      isLinked: false,
      botUsername: "CadelytBot",
      activeToken: null,
      tokenExpiresAt: null,
      chatIdMasked: null,
      lastDelivery: null,
    });

    renderWithClient(<DashboardSettingsView {...defaultProps} />);

    expect(await screen.findByText("Connect Telegram")).toBeInTheDocument();
  });

  it("renders active link status with chat ID and test alert button when linked", async () => {
    vi.mocked(telegramSettingsFns.getTelegramLinkStatus).mockResolvedValue({
      isConfigured: true,
      isLinked: true,
      botUsername: "CadelytBot",
      activeToken: null,
      tokenExpiresAt: null,
      chatIdMasked: "***9876",
      lastDelivery: {
        status: "delivered",
        deliveredAt: "2026-11-22T08:00:00.000Z",
        lastAttemptAt: null,
        lastError: null,
      },
    });

    renderWithClient(<DashboardSettingsView {...defaultProps} />);

    expect(await screen.findByText("***9876")).toBeInTheDocument();
    expect(screen.getByText("@CadelytBot")).toBeInTheDocument();
    expect(screen.getByText("Send Test Alert")).toBeInTheDocument();
    expect(screen.getByText("Disconnect")).toBeInTheDocument();
    expect(screen.getByText("DELIVERED")).toBeInTheDocument();
  });
});
