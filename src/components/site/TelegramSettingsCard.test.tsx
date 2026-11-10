import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TelegramSettingsCard } from "./TelegramSettingsCard";
import * as telegramSettingsFunctions from "@/lib/telegram-settings.functions";

vi.mock("@/lib/telegram-settings.functions", async (importOriginal) => {
  const actual = await importOriginal<typeof telegramSettingsFunctions>();
  return {
    ...actual,
    getTelegramLinkStatus: vi.fn(),
    generateTelegramLinkToken: vi.fn(),
    revokeTelegramLinkTokens: vi.fn(),
    unlinkTelegram: vi.fn(),
    sendTelegramTestAlert: vi.fn(),
  };
});

// Mock TanStack Start useServerFn to return the function directly
vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    useServerFn: (fn: any) => fn,
  };
});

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

describe("TelegramSettingsCard Component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("1. Renders 'Not Linked' state with generate button", async () => {
    vi.mocked(telegramSettingsFunctions.getTelegramLinkStatus).mockResolvedValue({
      isConfigured: true,
      isLinked: false,
      botUsername: "CadelytBot",
      activeToken: null,
      tokenExpiresAt: null,
      chatIdMasked: null,
    });

    renderWithClient(<TelegramSettingsCard />);

    expect(await screen.findByText("Generate Telegram Link")).toBeInTheDocument();
    expect(screen.getByText("Not Linked")).toBeInTheDocument();
  });

  it("2. Renders 'Linking Pending' state with one-time link when token is active", async () => {
    vi.mocked(telegramSettingsFunctions.getTelegramLinkStatus).mockResolvedValue({
      isConfigured: true,
      isLinked: false,
      botUsername: "CadelytBot",
      activeToken: "a".repeat(64),
      tokenExpiresAt: Date.now() + 15 * 60 * 1000,
      chatIdMasked: null,
    });

    renderWithClient(<TelegramSettingsCard />);

    expect(await screen.findByText("Linking Pending")).toBeInTheDocument();
    expect(screen.getByText("One-time linking link")).toBeInTheDocument();
    expect(screen.getByText("Open in Telegram")).toBeInTheDocument();
    expect(screen.getByText("Revoke token")).toBeInTheDocument();
  });

  it("3. Renders 'Connected' state with masked chat ID and action buttons", async () => {
    vi.mocked(telegramSettingsFunctions.getTelegramLinkStatus).mockResolvedValue({
      isConfigured: true,
      isLinked: true,
      botUsername: "CadelytBot",
      activeToken: null,
      tokenExpiresAt: null,
      chatIdMasked: "...7890",
    });

    renderWithClient(<TelegramSettingsCard />);

    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(screen.getByText("Connected Chat: ...7890")).toBeInTheDocument();
    expect(screen.getByText("Send Test Alert")).toBeInTheDocument();
    expect(screen.getByText("Disconnect")).toBeInTheDocument();
  });

  it("4. Renders 'Last Successful Delivery' timestamp banner", async () => {
    vi.mocked(telegramSettingsFunctions.getTelegramLinkStatus).mockResolvedValue({
      isConfigured: true,
      isLinked: true,
      botUsername: "CadelytBot",
      activeToken: null,
      tokenExpiresAt: null,
      chatIdMasked: "...7890",
      lastDelivery: {
        status: "delivered",
        deliveredAt: "2026-11-10T12:00:00Z",
        lastAttemptAt: "2026-11-10T12:00:00Z",
        lastError: null,
      },
    });

    renderWithClient(<TelegramSettingsCard />);

    expect(await screen.findByText("Last Successful Delivery:")).toBeInTheDocument();
  });

  it("5. Renders 'Delivery Failed' banner with error message", async () => {
    vi.mocked(telegramSettingsFunctions.getTelegramLinkStatus).mockResolvedValue({
      isConfigured: true,
      isLinked: true,
      botUsername: "CadelytBot",
      activeToken: null,
      tokenExpiresAt: null,
      chatIdMasked: "...7890",
      lastDelivery: {
        status: "failed",
        deliveredAt: null,
        lastAttemptAt: "2026-11-10T12:30:00Z",
        lastError: "Forbidden: bot was blocked by the user",
      },
    });

    renderWithClient(<TelegramSettingsCard />);

    expect(await screen.findByText("Delivery Failed")).toBeInTheDocument();
    expect(screen.getByText("Forbidden: bot was blocked by the user")).toBeInTheDocument();
  });

  it("6. Triggers sendTelegramTestAlert when 'Send Test Alert' is clicked", async () => {
    vi.mocked(telegramSettingsFunctions.getTelegramLinkStatus).mockResolvedValue({
      isConfigured: true,
      isLinked: true,
      botUsername: "CadelytBot",
      activeToken: null,
      tokenExpiresAt: null,
      chatIdMasked: "...7890",
    });
    vi.mocked(telegramSettingsFunctions.sendTelegramTestAlert).mockResolvedValue({
      ok: true,
      messageId: 555,
    });

    renderWithClient(<TelegramSettingsCard />);

    const testBtn = await screen.findByText("Send Test Alert");
    fireEvent.click(testBtn);

    await waitFor(() => {
      expect(telegramSettingsFunctions.sendTelegramTestAlert).toHaveBeenCalledTimes(1);
    });
  });
});
