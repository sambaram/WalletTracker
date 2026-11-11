import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WalletActivityPanel } from "./WalletActivityPanel";
import * as activityFunctions from "@/lib/activity.functions";

// Mock server functions imported from activity.functions
vi.mock("@/lib/activity.functions", async (importOriginal) => {
  const actual = await importOriginal<typeof activityFunctions>();
  return {
    ...actual,
    listWalletActivity: vi.fn(),
    syncWalletActivity: vi.fn(),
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

describe("WalletActivityPanel Component", () => {
  const WALLET_ID = "11111111-2222-3333-4444-555555555555";
  const WALLET_ADDRESS = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("1. Renders loading skeletons while activity is being fetched", () => {
    // Return a pending promise to keep query in loading state
    vi.mocked(activityFunctions.listWalletActivity).mockReturnValue(new Promise(() => {}));

    const { container } = renderWithClient(
      <WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />,
    );

    expect(screen.getByText("Recent activity")).toBeInTheDocument();
    expect(screen.getByText(/9WzDXwBb/)).toBeInTheDocument();
    // Skeleton items rendered in loading state
    const skeletons = container.querySelectorAll(".animate-pulse");
    expect(skeletons.length).toBeGreaterThanOrEqual(1);
  });

  it("2. Renders empty activity state when no rows are stored", async () => {
    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    expect(
      await screen.findByText(
        "No stored activity yet. Select “Refresh” to fetch recent transactions from Solana.",
      ),
    ).toBeInTheDocument();
  });

  it("3. Successfully renders activity rows from fixture data", async () => {
    const fixtureRow: activityFunctions.ActivityRow = {
      id: "row-1",
      signature: "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
      slot: 123456,
      block_time: "2026-10-26T12:00:00.000Z",
      status: "success",
      classification: "transfer",
      fee_lamports: 5000,
      involvement: "SIGNER_FEE_PAYER",
      is_fee_payer: true,
      wallet_fee_lamports: 5000,
      transaction_fee_lamports: 5000,
      token_deltas: [
        {
          mint: "So11111111111111111111111111111111111111112",
          amountDelta: "1000000000",
          decimals: 9,
          uiAmountDelta: 1,
        },
      ],
      created_at: "2026-10-26T12:00:00.000Z",
    };

    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [fixtureRow],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    expect(await screen.findByText("Success")).toBeInTheDocument();
    expect(screen.getByText("Transfer")).toBeInTheDocument();
    expect(screen.getByText("0.000005000 SOL")).toBeInTheDocument();
    expect(screen.getByText("(1 token delta)")).toBeInTheDocument();
    expect(screen.getByText("Solscan")).toBeInTheDocument();
  });

  it("4. Renders error state and safe user-facing message on query failure", async () => {
    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: false,
      error: "Could not load activity for this wallet.",
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    expect(
      await screen.findByText("Could not load activity for this wallet."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Try again/i })).toBeInTheDocument();
  });

  it("5. Displays partial-sync notice when refresh encounters unavailable transactions", async () => {
    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [],
      truncated: false,
    });
    vi.mocked(activityFunctions.syncWalletActivity).mockResolvedValue({
      ok: true,
      inserted: 2,
      duplicates: 0,
      unavailable: 3,
      partial: true,
      checkpoint_saved: true,
      inserted_activity_ids: ["id-1", "id-2"],
      last_synced_at: new Date().toISOString(),
      configured: true,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    const refreshBtn = await screen.findByRole("button", { name: /Refresh/i });
    fireEvent.click(refreshBtn);

    expect(
      await screen.findByText(
        "Partial data: 3 transaction(s) could not be fully loaded from the RPC.",
      ),
    ).toBeInTheDocument();
  });

  it("6. Displays up-to-date notice when duplicate transactions are detected with zero new inserts", async () => {
    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [],
      truncated: false,
    });
    vi.mocked(activityFunctions.syncWalletActivity).mockResolvedValue({
      ok: true,
      inserted: 0,
      duplicates: 5,
      unavailable: 0,
      partial: false,
      checkpoint_saved: true,
      inserted_activity_ids: [],
      last_synced_at: new Date().toISOString(),
      configured: true,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    const refreshBtn = await screen.findByRole("button", { name: /Refresh/i });
    fireEvent.click(refreshBtn);

    expect(
      await screen.findByText("Already up to date — no new transactions found."),
    ).toBeInTheDocument();
  });

  it("7. Displays checkpoint save failure message when checkpoint fails to advance", async () => {
    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [],
      truncated: false,
    });
    vi.mocked(activityFunctions.syncWalletActivity).mockResolvedValue({
      ok: true,
      inserted: 1,
      duplicates: 0,
      unavailable: 0,
      partial: false,
      checkpoint_saved: false,
      inserted_activity_ids: ["id-1"],
      last_synced_at: new Date().toISOString(),
      configured: true,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    const refreshBtn = await screen.findByRole("button", { name: /Refresh/i });
    fireEvent.click(refreshBtn);

    expect(
      await screen.findByText(activityFunctions.CHECKPOINT_SAVE_FAILED_MESSAGE),
    ).toBeInTheDocument();
  });

  it("8. Renders 'Observed Only' badge and 0 SOL fee for observed transactions", async () => {
    const observedRow: activityFunctions.ActivityRow = {
      id: "row-obs-1",
      signature: "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
      slot: 123456,
      block_time: "2026-10-26T12:00:00.000Z",
      status: "success",
      classification: "swap",
      fee_lamports: 0,
      token_deltas: [],
      created_at: "2026-10-26T12:00:00.000Z",
      involvement: "OBSERVED_ONLY",
      is_signer: false,
      is_fee_payer: false,
      is_writable: false,
      wallet_fee_lamports: 0,
      transaction_fee_lamports: 5000,
    };

    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [observedRow],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    expect(await screen.findByText("Observed Only")).toBeInTheDocument();
    expect(screen.getByText("0 SOL")).toBeInTheDocument();
  });

  it("9. Displays mandated callout banner and fee details when OBSERVED_ONLY row is expanded", async () => {
    const observedRow: activityFunctions.ActivityRow = {
      id: "row-obs-details",
      signature: "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
      slot: 123456,
      block_time: "2026-10-26T12:00:00.000Z",
      status: "success",
      classification: "swap",
      fee_lamports: 0,
      token_deltas: [],
      token_metadata_status: "complete",
      created_at: "2026-10-26T12:00:00.000Z",
      involvement: "OBSERVED_ONLY",
      is_signer: false,
      is_fee_payer: false,
      is_writable: false,
      wallet_fee_lamports: 0,
      transaction_fee_lamports: 5000,
    };

    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [observedRow],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    const rowClickable = await screen.findByText("Swap");
    fireEvent.click(rowClickable);

    expect(
      screen.getByText("Observed in transaction — no wallet action or balance impact."),
    ).toBeInTheDocument();
    expect(screen.getByText("Tracked Wallet Fee: 0 SOL")).toBeInTheDocument();
    expect(screen.getByText("Transaction Network Fee: 0.000005000 SOL")).toBeInTheDocument();
  });

  it("10. Displays failure reason, instruction index, and program ID when failed row is expanded", async () => {
    const failedRow: activityFunctions.ActivityRow = {
      id: "row-failed-1",
      signature: "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
      slot: 123456,
      block_time: "2026-10-26T12:00:00.000Z",
      status: "failed",
      classification: "swap",
      fee_lamports: 5000,
      token_deltas: [],
      created_at: "2026-10-26T12:00:00.000Z",
      failure_message: "Too much slippage / Slippage exceeded",
      failure_instruction_index: 2,
      failure_program_id: "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
    };

    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [failedRow],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    const rowClickable = await screen.findByText("Failed");
    fireEvent.click(rowClickable);

    expect(screen.getByText("Failure Details")).toBeInTheDocument();
    expect(screen.getByText("Too much slippage / Slippage exceeded")).toBeInTheDocument();
    expect(screen.getByText(/Instruction index: 2/)).toBeInTheDocument();
    expect(screen.getByText(/Program ID: 6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P/)).toBeInTheDocument();
  });

  it("11. Displays MEV tip details correctly for attempted reverted vs committed tips", async () => {
    const mevRow: activityFunctions.ActivityRow = {
      id: "row-mev-1",
      signature: "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
      slot: 123456,
      block_time: "2026-10-26T12:00:00.000Z",
      status: "failed",
      classification: "swap",
      fee_lamports: 5000,
      token_deltas: [],
      created_at: "2026-10-26T12:00:00.000Z",
      mev_tip: {
        provider: "jito",
        recipient: "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5",
        amount_lamports: 10_000_000,
        status: "ATTEMPTED_REVERTED",
      },
    };

    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [mevRow],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    const rowClickable = await screen.findByText("Failed");
    fireEvent.click(rowClickable);

    expect(screen.getByText("MEV Tip Details")).toBeInTheDocument();
    expect(
      screen.getByText("Attempted MEV tip: 0.01 SOL to jito (reverted with transaction)"),
    ).toBeInTheDocument();
  });

  it("12. A failed transaction with MEV tip never displays a successfully paid tip", async () => {
    const failedMevRow: activityFunctions.ActivityRow = {
      id: "row-failed-mev-never-committed",
      signature: "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
      slot: 123456,
      block_time: "2026-10-26T12:00:00.000Z",
      status: "failed",
      classification: "swap",
      fee_lamports: 5000,
      token_deltas: [],
      created_at: "2026-10-26T12:00:00.000Z",
      // Even if status says COMMITTED in raw data, failed transaction must revert it
      mev_tip: {
        provider: "helius",
        recipient: "3KCKozbAaF75qEU33jtzozcJ29yJuaLJTy2jFdzUY8bT",
        amount_lamports: 250_000,
        status: "COMMITTED",
      },
    };

    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [failedMevRow],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    const rowClickable = await screen.findByText("Failed");
    fireEvent.click(rowClickable);

    expect(
      screen.getByText("Attempted MEV tip: 0.00025 SOL to helius (reverted with transaction)"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Committed MEV tip/)).not.toBeInTheDocument();
  });

  it("13. Does not display partial-sync warning when unavailable count is 0 even if partial is true", async () => {
    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [],
      truncated: false,
    });
    vi.mocked(activityFunctions.syncWalletActivity).mockResolvedValue({
      ok: true,
      inserted: 0,
      duplicates: 2,
      unavailable: 0,
      partial: true,
      checkpoint_saved: true,
      inserted_activity_ids: [],
      last_synced_at: new Date().toISOString(),
      configured: true,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    const refreshBtn = await screen.findByRole("button", { name: /Refresh/i });
    fireEvent.click(refreshBtn);

    // Must NOT show partial warning when incomplete count is 0
    expect(screen.queryByText(/Partial data: 0 transaction/)).not.toBeInTheDocument();
    expect(screen.queryByText(/could not be fully loaded from the RPC/)).not.toBeInTheDocument();
    // Instead falls through to up-to-date notice
    expect(
      await screen.findByText("Already up to date — no new transactions found."),
    ).toBeInTheDocument();
  });

  it("14. Table header displays 'Wallet Fee' and details show both Tracked Wallet Fee and Transaction Network Fee", async () => {
    const row: activityFunctions.ActivityRow = {
      id: "row-header-check",
      signature: "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
      slot: 123456,
      block_time: "2026-10-26T12:00:00.000Z",
      status: "success",
      classification: "transfer",
      fee_lamports: 5000,
      token_deltas: [],
      created_at: "2026-10-26T12:00:00.000Z",
      wallet_fee_lamports: 5000,
      transaction_fee_lamports: 5000,
      is_fee_payer: true,
    };

    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [row],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    // Table header must be 'Wallet Fee', not ambiguous 'Fee'
    expect(await screen.findByRole("columnheader", { name: "Wallet Fee" })).toBeInTheDocument();

    // Expand details
    const statusBadge = await screen.findByText("Success");
    fireEvent.click(statusBadge);

    expect(screen.getByText("Tracked Wallet Fee: 0.000005000 SOL")).toBeInTheDocument();
    expect(screen.getByText("Transaction Network Fee: 0.000005000 SOL")).toBeInTheDocument();
  });

  it("15. Does not attribute third-party network fees to tracked wallet for legacy or observed records", async () => {
    const legacyThirdPartyRow: activityFunctions.ActivityRow = {
      id: "row-legacy-third-party",
      signature: "22nq7RFzQhTpCk9UpWPE3FnRw1fuM5PWyqCibv9TrkEgf9nQ7skFCd8L9QVhRWBiKjWsV3xS2tnqwWfj8FaLUNzV",
      slot: 467122382,
      block_time: "2026-10-26T12:00:00.000Z",
      status: "failed",
      classification: "swap",
      fee_lamports: 5923,
      token_deltas: [],
      created_at: "2026-10-26T12:00:00.000Z",
      involvement: "OBSERVED_ONLY",
      is_fee_payer: false,
      wallet_fee_lamports: 0,
      transaction_fee_lamports: 5923,
    };

    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [legacyThirdPartyRow],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    expect(await screen.findByText("Observed Only")).toBeInTheDocument();
    // Table column for Wallet Fee must display 0 SOL, NOT the 3rd party 5923 lamports
    expect(screen.getByText("0 SOL")).toBeInTheDocument();

    const failedBadge = await screen.findByText("Failed");
    fireEvent.click(failedBadge);

    expect(screen.getByText("Tracked Wallet Fee: 0 SOL")).toBeInTheDocument();
    expect(screen.getByText("Transaction Network Fee: 0.000005923 SOL")).toBeInTheDocument();
  });
});
