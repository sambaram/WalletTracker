import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardSettingsView } from "@/components/dashboard/DashboardSettingsView";
import * as telegramSettingsFns from "@/lib/telegram-settings.functions";

vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
}));

vi.mock("@/lib/telegram-settings.functions", () => ({
  getTelegramLinkStatus: vi.fn(),
  generateTelegramLinkToken: vi.fn(),
  sendTelegramTestAlert: vi.fn(),
  unlinkTelegram: vi.fn(),
  getTelegramAlertPreferences: vi.fn(),
  updateTelegramAlertPreferences: vi.fn(),
  clearTelegramWalletAlertOverrides: vi.fn(),
}));

const unlinkedStatus = {
  isConfigured: true,
  isLinked: false,
  botUsername: "CADELYTbot",
  activeToken: null,
  tokenExpiresAt: null,
  chatIdMasked: null,
  lastDelivery: null,
};

function renderSettings() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <DashboardSettingsView
        userId="telegram-test-user"
        userEmail="pilot@cadelyt.com"
        onSignOut={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

describe("Dashboard Telegram linking", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("generates a 15-minute deep link and copies it in one click", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    vi.mocked(telegramSettingsFns.getTelegramLinkStatus).mockResolvedValue(unlinkedStatus);
    vi.mocked(telegramSettingsFns.generateTelegramLinkToken).mockResolvedValue({
      ok: true,
      token: "a".repeat(64),
      expiresAt: Date.now() + 15 * 60 * 1000,
      linkUrl: `https://t.me/CADELYTbot?start=${"a".repeat(64)}`,
    });

    renderSettings();

    fireEvent.click(await screen.findByRole("button", { name: "Connect Telegram" }));

    await waitFor(() => {
      expect(telegramSettingsFns.generateTelegramLinkToken).toHaveBeenCalledTimes(1);
    });

    const linkUrl = `https://t.me/CADELYTbot?start=${"a".repeat(64)}`;
    expect(await screen.findByTestId("telegram-link-url")).toHaveTextContent(linkUrl);
    expect(screen.getByLabelText("Telegram link time remaining")).toHaveTextContent(
      /Expires in (15:00|14:59)/,
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy Link" }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(linkUrl);
    });
  });

  it("shows a green connected state and exposes test and disconnect actions", async () => {
    vi.mocked(telegramSettingsFns.getTelegramLinkStatus)
      .mockResolvedValueOnce({
        ...unlinkedStatus,
        isLinked: true,
        chatIdMasked: "...9876",
      })
      .mockResolvedValue({
        ...unlinkedStatus,
        isLinked: true,
        chatIdMasked: "...9876",
      });
    vi.mocked(telegramSettingsFns.sendTelegramTestAlert).mockResolvedValue({
      ok: true,
      messageId: 42,
    });
    vi.mocked(telegramSettingsFns.unlinkTelegram).mockResolvedValue({ ok: true });

    renderSettings();

    const connectedBadge = await screen.findByText("Connected");
    expect(connectedBadge).toHaveClass("text-white");
    expect(screen.getByText("...9876")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Send Test Alert" }));
    await waitFor(() => {
      expect(telegramSettingsFns.sendTelegramTestAlert).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => {
      expect(telegramSettingsFns.unlinkTelegram).toHaveBeenCalledTimes(1);
    });
  });
});
