import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TransactionForensicsDrawer } from "@/components/dashboard/TransactionForensicsDrawer";
import { WalletActivityPanel } from "@/components/site/WalletActivityPanel";
import { BillingStatusCard } from "@/components/site/BillingStatusCard";
import * as activityFunctions from "@/lib/activity.functions";
import * as billingFunctions from "@/lib/billing.functions";

vi.mock("@/lib/activity.functions", async (importOriginal) => {
  const actual = await importOriginal<typeof activityFunctions>();
  return {
    ...actual,
    listWalletActivity: vi.fn(),
    syncWalletActivity: vi.fn(),
  };
});

vi.mock("@/lib/billing.functions", async (importOriginal) => {
  const actual = await importOriginal<typeof billingFunctions>();
  return {
    ...actual,
    getUserEntitlement: vi.fn(),
    createBillingInvoice: vi.fn(),
    submitPaymentSignature: vi.fn(),
  };
});

vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    useServerFn: (fn: any) => fn,
  };
});

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const WALLET = "ASxBrscA8wwRGayKU5WKvQfFBndkNThqhHoJcmpQLaqr";
const WALLET_ID = "11111111-2222-3333-4444-555555555555";
const SIG =
  "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc";

describe("Phase L.1 UI Regression Suite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("TransactionForensicsDrawer — Priorities 1, 2, 5", () => {
    it("renders signed positive SOL delta, explicit fee-exclusion label, and token delta even when uiAmountDelta is null", () => {
      const row: activityFunctions.ActivityRow = {
        id: "tx-swap-1",
        signature: SIG,
        slot: 468070310,
        block_time: "2026-11-11T09:00:00.000Z",
        status: "success",
        fee_lamports: 55_777,
        classification: "swap",
        sol_delta_lamports: "606619324",
        is_signer: true,
        is_fee_payer: true,
        is_writable: true,
        involvement: "SIGNER_FEE_PAYER",
        wallet_fee_lamports: 55_777,
        transaction_fee_lamports: 55_777,
        token_deltas: [
          {
            mint: "TiMSdJrkVwUpeEWJpuqRvHt4wVS7uH77LbNPGGVJXNw",
            amountDelta: "-81658579550",
            decimals: 6,
            uiAmountDelta: null,
          },
          {
            mint: "MintHuge1111111111111111111111111111111111",
            amountDelta: "18446744073709551615",
            decimals: 9,
            uiAmountDelta: null,
          },
        ],
        created_at: "2026-11-11T09:00:00.000Z",
      };

      render(
        <TransactionForensicsDrawer
          row={row}
          isOpen={true}
          onClose={() => {}}
          walletAddress={WALLET}
        />,
      );

      expect(screen.getByText("+0.606619324 SOL")).toBeInTheDocument();
      expect(
        screen.getByText(/Excludes wallet network fee paid by fee payer/i),
      ).toBeInTheDocument();
      expect(screen.getAllByText("0.000055777 SOL")).toHaveLength(2);
      expect(screen.getByText("-81658.57955")).toBeInTheDocument();
      expect(screen.queryByText("-81658579550")).not.toBeInTheDocument();
      expect(screen.getByText("+18446744073.709551615")).toBeInTheDocument();
    });

    it("renders negative SOL delta for sender and Unavailable when metadata is absent on legacy rows", () => {
      const legacyRow: activityFunctions.ActivityRow = {
        id: "tx-legacy-1",
        signature: SIG,
        slot: 100,
        block_time: null,
        status: "unknown",
        fee_lamports: null,
        classification: "unknown",
        token_deltas: [],
        created_at: "2026-10-01T00:00:00.000Z",
      };

      const { rerender } = render(
        <TransactionForensicsDrawer
          row={legacyRow}
          isOpen={true}
          onClose={() => {}}
          walletAddress={WALLET}
        />,
      );

      expect(screen.getByText("Unavailable")).toBeInTheDocument();
      // Empty token data is described as "recorded", never as "occurred":
      // missing metadata must not become a claim that no balance moved.
      expect(
        screen.getByText(
          "No token balance delta recorded for this tracked wallet in this transaction.",
        ),
      ).toBeInTheDocument();
      // Header status badge must show Unknown (never Failed) when status is unknown
      expect(screen.getAllByText("Unknown").length).toBeGreaterThanOrEqual(2);

      rerender(
        <TransactionForensicsDrawer
          row={{
            ...legacyRow,
            status: "success",
            classification: "transfer",
            involvement: "OBSERVED_ONLY",
            is_fee_payer: false,
            is_signer: false,
            wallet_fee_lamports: 0,
            transaction_fee_lamports: 5000,
            sol_delta_lamports: "0",
          }}
          isOpen={true}
          onClose={() => {}}
          walletAddress={WALLET}
        />,
      );

      expect(screen.getAllByText("0 SOL").length).toBeGreaterThanOrEqual(2);
      expect(
        screen.getByText(/Observed-only involvement — wallet did not initiate this transaction/i),
      ).toBeInTheDocument();

      rerender(
        <TransactionForensicsDrawer
          row={{
            ...legacyRow,
            status: "success",
            classification: "transfer",
            involvement: "SIGNER_FEE_PAYER",
            is_fee_payer: true,
            is_signer: true,
            wallet_fee_lamports: 5000,
            transaction_fee_lamports: 5000,
            sol_delta_lamports: "-1500000000",
          }}
          isOpen={true}
          onClose={() => {}}
          walletAddress={WALLET}
        />,
      );
      expect(screen.getByText("-1.5 SOL")).toBeInTheDocument();
    });

    it("separates failed status, reverted category, and ATTEMPTED_REVERTED Jito tip", () => {
      const failedJitoRow: activityFunctions.ActivityRow = {
        id: "tx-jito-fail",
        signature: SIG,
        slot: 468070556,
        block_time: "2026-11-11T09:05:00.000Z",
        status: "failed",
        fee_lamports: 105_000,
        classification: "other",
        sol_delta_lamports: "0",
        is_fee_payer: true,
        is_signer: true,
        wallet_fee_lamports: 105_000,
        transaction_fee_lamports: 105_000,
        failure_message: "Custom error 0x1770 (6000) in instruction #0",
        failure_instruction_index: 0,
        failure_program_id: "term9YPb9mzAsABaqN71A4xdbxHmpBNZavpBiQKZzN3",
        mev_tip: {
          provider: "jito",
          recipient: "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe",
          amount_lamports: 100_000,
          status: "ATTEMPTED_REVERTED",
        },
        token_deltas: [],
        created_at: "2026-11-11T09:05:00.000Z",
      };

      render(
        <TransactionForensicsDrawer
          row={failedJitoRow}
          isOpen={true}
          onClose={() => {}}
          walletAddress={WALLET}
        />,
      );

      expect(screen.getByText("Failed")).toBeInTheDocument();
      expect(screen.getByText("Other")).toBeInTheDocument();
      expect(screen.getByText("Reverted on-chain")).toBeInTheDocument();
      expect(
        screen.getByText(/Attempted MEV tip: 0.0001 SOL to jito \(reverted with transaction\)/i),
      ).toBeInTheDocument();
      expect(screen.getByText(/Status: ATTEMPTED_REVERTED/i)).toBeInTheDocument();
      expect(screen.queryByText(/Committed MEV tip/i)).not.toBeInTheDocument();
    });

    it("never presents unverified or UNKNOWN MEV tips as committed (Gate A / B enforcement)", () => {
      const unknownMevRow: activityFunctions.ActivityRow = {
        id: "tx-mev-unknown-status",
        signature: SIG,
        slot: 468070999,
        block_time: "2026-11-11T09:10:00.000Z",
        status: "success",
        fee_lamports: 5_000,
        classification: "swap",
        sol_delta_lamports: "0",
        is_fee_payer: true,
        is_signer: true,
        wallet_fee_lamports: 5_000,
        transaction_fee_lamports: 5_000,
        mev_tip: {
          provider: "jito",
          recipient: "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe",
          amount_lamports: 100_000,
          status: "UNKNOWN" as any,
        },
        token_deltas: [],
        created_at: "2026-11-11T09:10:00.000Z",
      };

      render(
        <TransactionForensicsDrawer
          row={unknownMevRow}
          isOpen={true}
          onClose={() => {}}
          walletAddress={WALLET}
        />,
      );

      expect(
        screen.getByText(
          /Unverified MEV tip \(UNVERIFIED\): 0.0001 SOL to jito — not confirmed as paid/i,
        ),
      ).toBeInTheDocument();
      expect(screen.getByText(/Status: UNKNOWN/i)).toBeInTheDocument();
      expect(screen.queryByText(/Committed MEV tip/i)).not.toBeInTheDocument();
    });

    it("renders prominent warning notice when token deltas exist but metadata is partial", () => {
      const partialWithDeltasRow: activityFunctions.ActivityRow = {
        id: "tx-partial-with-deltas",
        signature: SIG,
        slot: 44,
        block_time: "2026-11-11T09:00:00.000Z",
        status: "success",
        fee_lamports: 5_000,
        classification: "swap",
        token_deltas: [
          {
            mint: "TiMSdJrkVwUpeEWJpuqRvHt4wVS7uH77LbNPGGVJXNw",
            amountDelta: "1000000",
            decimals: 6,
            uiAmountDelta: 1,
          },
        ],
        token_metadata_status: "partial",
        involvement: "SIGNER_FEE_PAYER",
        is_fee_payer: true,
        wallet_fee_lamports: 5_000,
        transaction_fee_lamports: 5_000,
        created_at: "2026-11-11T09:00:00.000Z",
      };

      render(
        <TransactionForensicsDrawer
          row={partialWithDeltasRow}
          isOpen={true}
          onClose={() => {}}
          walletAddress={WALLET}
        />,
      );

      expect(screen.getByText(/Token Metadata Notice \(PARTIAL\)/i)).toBeInTheDocument();
      expect(
        screen.getByText(
          /Token balance metadata incomplete — some token accounts could not be attributed to this wallet/i,
        ),
      ).toBeInTheDocument();
      expect(screen.getByText(/TiMSdJ/)).toBeInTheDocument();
    });

    it("renders Role Unknown and unavailable token/fee messaging without claiming participation", () => {
      const unknownRoleRow: activityFunctions.ActivityRow = {
        id: "tx-unknown-role",
        signature: SIG,
        slot: 42,
        block_time: "2026-11-11T09:00:00.000Z",
        status: "success",
        fee_lamports: null,
        classification: "unknown",
        token_deltas: [],
        token_metadata_status: "unavailable",
        involvement: "UNKNOWN",
        is_fee_payer: false,
        wallet_fee_lamports: null,
        transaction_fee_lamports: null,
        created_at: "2026-11-11T09:00:00.000Z",
      };

      render(
        <TransactionForensicsDrawer
          row={unknownRoleRow}
          isOpen={true}
          onClose={() => {}}
          walletAddress={WALLET}
        />,
      );

      expect(screen.getByText("Role Unknown")).toBeInTheDocument();
      expect(screen.getByText(/involvement could not be determined/i)).toBeInTheDocument();
      expect(screen.queryByText(/Participating Signer/i)).not.toBeInTheDocument();
      expect(
        screen.getByText("Token balance metadata unavailable for this transaction."),
      ).toBeInTheDocument();
      expect(screen.getByText("Wallet fee unavailable for this record.")).toBeInTheDocument();
    });

    it("marks partial token metadata as incomplete instead of claiming no movement", () => {
      const partialRow: activityFunctions.ActivityRow = {
        id: "tx-partial-token-meta",
        signature: SIG,
        slot: 43,
        block_time: "2026-11-11T09:00:00.000Z",
        status: "success",
        fee_lamports: 5_000,
        classification: "swap",
        token_deltas: [],
        token_metadata_status: "partial",
        involvement: "SIGNER_FEE_PAYER",
        is_fee_payer: true,
        wallet_fee_lamports: 5_000,
        transaction_fee_lamports: 5_000,
        created_at: "2026-11-11T09:00:00.000Z",
      };

      render(
        <TransactionForensicsDrawer
          row={partialRow}
          isOpen={true}
          onClose={() => {}}
          walletAddress={WALLET}
        />,
      );

      expect(
        screen.getByText(
          "Token balance metadata incomplete — some token accounts could not be attributed to this wallet.",
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/No token balance delta recorded/i)).not.toBeInTheDocument();
    });
  });

  describe("WalletActivityPanel — Token metadata availability", () => {
    it("shows unavailable token metadata and Role Unknown without implying no movement", async () => {
      const row: activityFunctions.ActivityRow = {
        id: "panel-meta-unavailable",
        signature: SIG,
        slot: 77,
        block_time: null,
        status: "unknown",
        fee_lamports: null,
        classification: "unknown",
        token_deltas: [],
        token_metadata_status: "unavailable",
        involvement: "UNKNOWN",
        is_fee_payer: false,
        created_at: "2026-11-11T09:00:00.000Z",
      };

      vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
        ok: true,
        rows: [row],
        truncated: false,
      });

      renderWithQuery(<WalletActivityPanel walletId={WALLET_ID} address={WALLET} />);

      expect(await screen.findByText("Role Unknown")).toBeInTheDocument();
      const unknownLabels = await screen.findAllByText("Unknown");
      fireEvent.click(unknownLabels[0]!);

      expect(
        await screen.findByText("Token balance metadata unavailable for this transaction."),
      ).toBeInTheDocument();
      expect(
        screen.queryByText(
          "No token balance delta recorded for this tracked wallet in this transaction.",
        ),
      ).not.toBeInTheDocument();
    });
  });

  describe("WalletActivityPanel — Signed SOL Delta & BigInt Token Delta Formatting", () => {
    it("displays signed SOL delta with exclusion note and decimal-scaled token delta on row expansion", async () => {
      const row: activityFunctions.ActivityRow = {
        id: "panel-row-1",
        signature: SIG,
        slot: 468070574,
        block_time: "2026-11-11T09:10:00.000Z",
        status: "success",
        fee_lamports: 14_330,
        classification: "transfer",
        sol_delta_lamports: "-1000000000",
        is_fee_payer: true,
        wallet_fee_lamports: 14_330,
        transaction_fee_lamports: 14_330,
        token_deltas: [
          {
            mint: "TiMSdJrkVwUpeEWJpuqRvHt4wVS7uH77LbNPGGVJXNw",
            amountDelta: "-81658579550",
            decimals: 6,
            uiAmountDelta: null,
          },
        ],
        created_at: "2026-11-11T09:10:00.000Z",
      };

      vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
        ok: true,
        rows: [row],
        truncated: false,
      });

      renderWithQuery(<WalletActivityPanel walletId={WALLET_ID} address={WALLET} />);

      const transferCell = await screen.findByText("Transfer");
      fireEvent.click(transferCell);

      expect(await screen.findByText("-1 SOL")).toBeInTheDocument();
      expect(
        screen.getByText(/Excludes wallet network fee paid by fee payer/i),
      ).toBeInTheDocument();
      expect(screen.getByText("-81658.57955")).toBeInTheDocument();
      expect(screen.queryByText("-81658579550")).not.toBeInTheDocument();
    });

    it("shows Unavailable without asserting observed-only fee semantics when SOL metadata is absent", async () => {
      const legacyRow: activityFunctions.ActivityRow = {
        id: "panel-legacy-no-sol-meta",
        signature: SIG,
        slot: 100,
        block_time: null,
        status: "unknown",
        fee_lamports: null,
        classification: "unknown",
        token_deltas: [],
        created_at: "2026-10-01T00:00:00.000Z",
        // Historical rows stored OBSERVED_ONLY even when tx metadata could not
        // be fetched; the UI must not turn missing balance data into a claim.
        involvement: "OBSERVED_ONLY",
        is_fee_payer: false,
      };

      vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
        ok: true,
        rows: [legacyRow],
        truncated: false,
      });

      renderWithQuery(<WalletActivityPanel walletId={WALLET_ID} address={WALLET} />);

      const unknownLabels = await screen.findAllByText("Unknown");
      fireEvent.click(unknownLabels[0]!);

      expect(await screen.findByText("Unavailable")).toBeInTheDocument();
      expect(
        screen.getByText("Raw pre/post balance metadata unavailable for this record."),
      ).toBeInTheDocument();
      expect(
        screen.queryByText(/wallet did not initiate this transaction/),
      ).not.toBeInTheDocument();
    });

    it("WalletActivityPanel never presents unverified UNKNOWN MEV tips as committed on row expansion", async () => {
      const rowWithUnknownTip: activityFunctions.ActivityRow = {
        id: "panel-unknown-mev-tip",
        signature: SIG,
        slot: 468071000,
        block_time: "2026-11-11T09:12:00.000Z",
        status: "success",
        fee_lamports: 5000,
        classification: "swap",
        token_deltas: [],
        created_at: "2026-11-11T09:12:00.000Z",
        mev_tip: {
          provider: "jito",
          recipient: "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe",
          amount_lamports: 500_000,
          status: "UNKNOWN" as any,
        },
      };

      vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
        ok: true,
        rows: [rowWithUnknownTip],
        truncated: false,
      });

      renderWithQuery(<WalletActivityPanel walletId={WALLET_ID} address={WALLET} />);

      const swapBadge = await screen.findByText("Success");
      fireEvent.click(swapBadge);

      expect(
        await screen.findByText(
          /Unverified MEV tip \(UNVERIFIED\): 0.0005 SOL to jito — not confirmed as paid/i,
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Committed MEV tip/i)).not.toBeInTheDocument();
    });
  });

  describe("BillingStatusCard — Runtime Production vs Test Mode Signal", () => {
    it("shows Live mode when server entitlement reports isProduction: true without hardcoded prop", async () => {
      vi.mocked(billingFunctions.getUserEntitlement).mockResolvedValue({
        ok: true,
        entitlement: {
          planId: "free",
          walletLimit: 3,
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
          isProduction: true,
        },
      });

      renderWithQuery(<BillingStatusCard />);
      expect(await screen.findByText("Live mode")).toBeInTheDocument();
      expect(screen.queryByText("Test mode")).not.toBeInTheDocument();
    });

    it("shows Test mode when server entitlement reports isProduction: false", async () => {
      vi.mocked(billingFunctions.getUserEntitlement).mockResolvedValue({
        ok: true,
        entitlement: {
          planId: "free",
          walletLimit: 3,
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
          isProduction: false,
        },
      });

      renderWithQuery(<BillingStatusCard />);
      expect(await screen.findByText("Test mode")).toBeInTheDocument();
      expect(screen.queryByText("Live mode")).not.toBeInTheDocument();
    });
  });
});
