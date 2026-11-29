import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BillingStatusCard } from "./BillingStatusCard";

vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
}));

vi.mock("@/lib/wallet/standard", () => ({
  getAvailableWallets: vi.fn().mockReturnValue([
    {
      name: "Phantom",
      adapter: {
        isConnected: () => true,
        account: { address: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw" },
        connect: vi.fn(),
        disconnect: vi.fn(),
        signAndSendTransaction: vi.fn().mockResolvedValue({ signature: "mock-txid-123" }),
      },
    },
  ]),
}));

const mockGetUserEntitlement = vi.fn();
const mockCreateBillingInvoice = vi.fn();
const mockSubmitPaymentSignature = vi.fn();
const mockGetSolanaRecentBlockhash = vi
  .fn()
  .mockResolvedValue({ ok: true, blockhash: "11111111111111111111111111111111" });

vi.mock("@/lib/billing.functions", () => ({
  getUserEntitlement: () => mockGetUserEntitlement(),
  createBillingInvoice: (args: unknown) => mockCreateBillingInvoice(args),
  submitPaymentSignature: (args: unknown) => mockSubmitPaymentSignature(args),
  getSolanaRecentBlockhash: () => mockGetSolanaRecentBlockhash(),
  getLifetimeDealStatusFn: vi.fn().mockResolvedValue({
    ok: true,
    status: {
      totalSlots: 20,
      takenSlots: 0,
      remainingSlots: 20,
      userSlot: null,
      userStatus: null,
      userOwnsLifetime: false,
    },
  }),
}));

describe("BillingStatusCard — Wallet-First & Renewal Flow", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });
    vi.clearAllMocks();
  });

  const renderCard = () =>
    render(
      <QueryClientProvider client={queryClient}>
        <BillingStatusCard isProduction={false} />
      </QueryClientProvider>,
    );

  it("renders Manual Renewal as default active model", async () => {
    mockGetUserEntitlement.mockResolvedValue({
      ok: true,
      entitlement: {
        planId: "free",
        walletLimit: 3,
        isActivePro: false,
        currentPeriodEnd: null,
        billingEnabled: true,
      },
    });

    renderCard();

    await waitFor(() => {
      expect(screen.getByText("Renewal Model:")).toBeInTheDocument();
      expect(screen.getByText("Manual Renewal")).toBeInTheDocument();
      expect(screen.getByText(/Per-period wallet approval/)).toBeInTheDocument();
      expect(screen.getByText("Auto-Renew")).toBeInTheDocument();
      expect(screen.getByText("Roadmap")).toBeInTheDocument();
    });
  });

  it("renders 1-Click Pay button and manual signature input when invoice is active", async () => {
    mockGetUserEntitlement.mockResolvedValue({
      ok: true,
      entitlement: {
        planId: "free",
        walletLimit: 3,
        isActivePro: false,
        currentPeriodEnd: null,
        billingEnabled: true,
      },
    });

    mockCreateBillingInvoice.mockResolvedValue({
      ok: true,
      invoice: {
        id: "inv-active-test",
        user_id: "usr-1",
        plan_id: "pro",
        amount_lamports: 50_000_000n,
        recipient_address: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        network: "mainnet-beta",
        status: "pending",
        expires_at: new Date(Date.now() + 3600 * 1000).toISOString(),
      },
    });

    renderCard();

    // Click to generate invoice with QR/manual flow
    const btn = await screen.findByRole("button", { name: /Pay from another wallet \/ QR/i });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(screen.getByText(/1-Click Pay 0.050 SOL with Connected Wallet/i)).toBeInTheDocument();
      expect(screen.getByText(/or submit signature manually/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Paste Transaction Signature:/i)).toBeInTheDocument();
    });
  });
});
