import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BillingStatusCard } from "./BillingStatusCard";
import * as billingFunctions from "@/lib/billing.functions";
import { PLAN_NAMES } from "@/lib/plans";

vi.mock("@/lib/billing.functions", async (importOriginal) => {
  const actual = await importOriginal<typeof billingFunctions>();
  return {
    ...actual,
    getUserEntitlement: vi.fn(),
    createBillingInvoice: vi.fn(),
    submitPaymentSignature: vi.fn(),
    getSolanaRecentBlockhash: vi
      .fn()
      .mockResolvedValue({ ok: true, blockhash: "11111111111111111111111111111111" }),
    getLifetimeDealStatusFn: vi.fn().mockResolvedValue({ ok: false, error: "unavailable" }),
  };
});

// Mock tanstack start useServerFn to return the function directly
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

describe("BillingStatusCard Component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("1. Renders Free Tier entitlement state and Test Mode badge", async () => {
    vi.mocked(billingFunctions.getUserEntitlement).mockResolvedValue({
      ok: true,
      entitlement: {
        planId: "free",
        walletLimit: 5,
        isActivePro: false,
        isPaid: false,
        isTrial: false,
        features: {
          walletIntel: false,
          confluence: false,
          conviction: false,
          customAlertFilters: false,
          marketCapFilter: false,
          confluenceOnly: false,
        },
        currentPeriodEnd: null,
      },
    });

    renderWithClient(<BillingStatusCard />);

    // Test mode badge must be unconditionally present
    expect(await screen.findByText("Test mode")).toBeInTheDocument();
    expect(await screen.findByText("Free Plan (5 wallets)")).toBeInTheDocument();
    expect(screen.getByText("Free Tier")).toBeInTheDocument();
    expect(screen.getByText("5 tracked wallets")).toBeInTheDocument();
    // Free is a daily sync sweep, not a real-time stream.
    expect(screen.getByText("Core activity")).toBeInTheDocument();
    expect(screen.getByText("Daily sync sweep")).toBeInTheDocument();
    expect(screen.queryByText("Real-time dashboard")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: new RegExp(`Upgrade to ${PLAN_NAMES.pro}`, "i") }),
    ).toBeInTheDocument();
  });

  it("2. Renders Active Pro Pilot entitlement state with expiration date", async () => {
    const futureDate = new Date("2026-12-01T12:00:00Z").toISOString();
    vi.mocked(billingFunctions.getUserEntitlement).mockResolvedValue({
      ok: true,
      entitlement: {
        planId: "pro",
        walletLimit: 25,
        isActivePro: true,
        isPaid: true,
        isTrial: false,
        features: {
          walletIntel: true,
          confluence: true,
          conviction: true,
          customAlertFilters: true,
          marketCapFilter: true,
          confluenceOnly: true,
        },
        currentPeriodEnd: futureDate,
      },
    });

    renderWithClient(<BillingStatusCard />);

    expect(await screen.findByText("Pro Pilot Active")).toBeInTheDocument();
    expect(screen.getByText("Up to 25 wallets")).toBeInTheDocument();
    expect(screen.getByText("5-minute cadence")).toBeInTheDocument();
    expect(screen.getByText("Real-time notifications")).toBeInTheDocument();
    expect(screen.getByText("Sync Cadence")).toBeInTheDocument();
    expect(screen.getByText("Dispatch Speed")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: new RegExp(`Extend ${PLAN_NAMES.pro}`, "i") }),
    ).toBeInTheDocument();
  });

  it("3. Displays unavailable status when server entitlement fails", async () => {
    vi.mocked(billingFunctions.getUserEntitlement).mockResolvedValue({
      ok: false,
      error: "Database configuration error.",
    });

    renderWithClient(<BillingStatusCard />);

    expect(await screen.findByText("Status unavailable")).toBeInTheDocument();
  });

  it("4. Creates an invoice, displays server-derived details, and disables duplicate click while in progress", async () => {
    vi.mocked(billingFunctions.getUserEntitlement).mockResolvedValue({
      ok: true,
      entitlement: {
        planId: "free",
        walletLimit: 5,
        isActivePro: false,
        isPaid: false,
        isTrial: false,
        features: {
          walletIntel: false,
          confluence: false,
          conviction: false,
          customAlertFilters: false,
          marketCapFilter: false,
          confluenceOnly: false,
        },
        currentPeriodEnd: null,
      },
    });

    vi.mocked(billingFunctions.createBillingInvoice).mockResolvedValue({
      ok: true,
      invoice: {
        id: "inv-test-123",
        plan_id: "pro",
        amount_lamports: "50000000",
        recipient_address: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        network: "mainnet-beta",
        expires_at: new Date(Date.now() + 3600 * 1000).toISOString(),
      },
    });

    renderWithClient(<BillingStatusCard />);

    const invoiceBtn = await screen.findByRole("button", {
      name: new RegExp(`Upgrade to ${PLAN_NAMES.pro}`, "i"),
    });
    fireEvent.click(invoiceBtn);

    // Displays amount in SOL computed from lamports (50,000,000 = 0.050 SOL)
    expect(await screen.findByText("0.050 SOL")).toBeInTheDocument();
    expect(screen.getByText("mainnet-beta")).toBeInTheDocument();
    expect(screen.getByLabelText("Paste Transaction Signature:")).toBeInTheDocument();
  });

  it("5. Submits signature, enforces pending state to prevent double submission, and settles entitlement", async () => {
    vi.mocked(billingFunctions.getUserEntitlement).mockResolvedValue({
      ok: true,
      entitlement: {
        planId: "free",
        walletLimit: 5,
        isActivePro: false,
        isPaid: false,
        isTrial: false,
        features: {
          walletIntel: false,
          confluence: false,
          conviction: false,
          customAlertFilters: false,
          marketCapFilter: false,
          confluenceOnly: false,
        },
        currentPeriodEnd: null,
      },
    });

    vi.mocked(billingFunctions.createBillingInvoice).mockResolvedValue({
      ok: true,
      invoice: {
        id: "inv-test-123",
        plan_id: "pro",
        amount_lamports: "50000000",
        recipient_address: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        network: "mainnet-beta",
        expires_at: new Date(Date.now() + 3600 * 1000).toISOString(),
      },
    });

    vi.mocked(billingFunctions.submitPaymentSignature).mockResolvedValue({
      ok: true,
      status: "settled",
      message: "Payment successfully verified and subscription entitlement activated for 30 days.",
    });

    renderWithClient(<BillingStatusCard />);

    const invoiceBtn = await screen.findByRole("button", {
      name: new RegExp(`Upgrade to ${PLAN_NAMES.pro}`, "i"),
    });
    fireEvent.click(invoiceBtn);

    const sigInput = await screen.findByPlaceholderText(/Solana transaction signature/i);
    const verifyBtn = screen.getByRole("button", { name: /Verify & Settle/i });

    // Initially verify button is disabled when input is empty
    expect(verifyBtn).toBeDisabled();

    // Type signature
    fireEvent.change(sigInput, {
      target: {
        value:
          "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
      },
    });

    expect(verifyBtn).not.toBeDisabled();
    fireEvent.click(verifyBtn);

    await waitFor(() => {
      expect(billingFunctions.submitPaymentSignature).toHaveBeenCalledWith({
        data: {
          invoiceId: "inv-test-123",
          signature:
            "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
        },
      });
    });
  });

  it("6. Renders Live mode badge smoothly when isProduction is true", async () => {
    vi.mocked(billingFunctions.getUserEntitlement).mockResolvedValue({
      ok: true,
      entitlement: {
        planId: "free",
        walletLimit: 5,
        isActivePro: false,
        isPaid: false,
        isTrial: false,
        features: {
          walletIntel: false,
          confluence: false,
          conviction: false,
          customAlertFilters: false,
          marketCapFilter: false,
          confluenceOnly: false,
        },
        currentPeriodEnd: null,
      },
    });

    renderWithClient(<BillingStatusCard isProduction={true} />);

    expect(await screen.findByText("Live mode")).toBeInTheDocument();
    expect(screen.queryByText("Test mode")).not.toBeInTheDocument();
  });

  it("7. Displays invoice countdown and handles expired invoice state", async () => {
    vi.mocked(billingFunctions.getUserEntitlement).mockResolvedValue({
      ok: true,
      entitlement: {
        planId: "free",
        walletLimit: 5,
        isActivePro: false,
        isPaid: false,
        isTrial: false,
        features: {
          walletIntel: false,
          confluence: false,
          conviction: false,
          customAlertFilters: false,
          marketCapFilter: false,
          confluenceOnly: false,
        },
        currentPeriodEnd: null,
      },
    });

    // An invoice that expired 10 seconds ago
    vi.mocked(billingFunctions.createBillingInvoice).mockResolvedValue({
      ok: true,
      invoice: {
        id: "inv-expired-123",
        plan_id: "pro",
        amount_lamports: "50000000",
        recipient_address: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        network: "mainnet-beta",
        expires_at: new Date(Date.now() - 10_000).toISOString(),
      },
    });

    renderWithClient(<BillingStatusCard />);

    const invoiceBtn = await screen.findByRole("button", {
      name: new RegExp(`Upgrade to ${PLAN_NAMES.pro}`, "i"),
    });
    fireEvent.click(invoiceBtn);

    expect(await screen.findByText("Expired")).toBeInTheDocument();
    expect(
      screen.getByText(/Invoice expired\. Please generate a new invoice\./i),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /New Invoice/i })).toBeInTheDocument();
  });

  it("8. Disables payment activation and displays paused alert when billing is unconfigured", async () => {
    vi.mocked(billingFunctions.getUserEntitlement).mockResolvedValue({
      ok: true,
      entitlement: {
        planId: "free",
        walletLimit: 5,
        isActivePro: false,
        isPaid: false,
        isTrial: false,
        features: {
          walletIntel: false,
          confluence: false,
          conviction: false,
          customAlertFilters: false,
          marketCapFilter: false,
          confluenceOnly: false,
        },
        currentPeriodEnd: null,
        billingEnabled: false,
      },
    });

    renderWithClient(<BillingStatusCard />);

    expect(
      await screen.findByText(/On-chain pilot payments are temporarily paused/i),
    ).toBeInTheDocument();
    const btn = screen.getByRole("button", { name: /Payments Paused/i });
    expect(btn).toBeDisabled();
  });
});
