import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { WalletActivityPanel } from "./WalletActivityPanel";
import * as activityFunctions from "@/lib/activity.functions";
import type { AmlSignal, AmlTransactionRisk } from "@/lib/aml-sanctions";
import { shortAddress } from "@/lib/solana";

// Capture the live-activity callback so the presentation of incoming rows can be asserted.
const liveActivity = vi.hoisted(() => ({
  onNewActivity: null as ((row: activityFunctions.ActivityRow) => void) | null,
}));

vi.mock("@/hooks/useLiveActivity", () => ({
  useLiveActivity: (opts: { onNewActivity?: (row: activityFunctions.ActivityRow) => void }) => {
    liveActivity.onNewActivity = opts.onNewActivity ?? null;
    return { status: "polling" as const };
  },
}));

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

function amlRisk(score: number, signals: AmlSignal[]): AmlTransactionRisk {
  return {
    score,
    level: score >= 85 ? "critical" : score >= 50 ? "high" : score >= 15 ? "medium" : "low",
    sanctioned_counterparties: [],
    flagged_programs: [],
    signals,
    counterparties_checked: 4,
  };
}

function dustSignal(): AmlSignal {
  return {
    code: "DUSTING_INBOUND_MICRO_SOL",
    severity: "medium",
    weight: 15,
    label: "Micro-SOL Inbound Dust",
    detail: "Unsolicited inbound transfer of 1000 lamports without wallet signature.",
  };
}

function baseRow(
  input: Partial<activityFunctions.ActivityRow> &
    Pick<activityFunctions.ActivityRow, "id" | "signature">,
): activityFunctions.ActivityRow {
  return {
    slot: 600,
    block_time: "2026-11-25T12:00:00.000Z",
    status: "success",
    classification: "swap",
    fee_lamports: 5000,
    token_deltas: [],
    created_at: "2026-11-25T12:00:00.000Z",
    involvement: "SIGNER_FEE_PAYER",
    is_fee_payer: true,
    wallet_fee_lamports: 5000,
    transaction_fee_lamports: 5000,
    ...input,
  };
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
      signature:
        "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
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

    expect(await screen.findByText("Could not load activity for this wallet.")).toBeInTheDocument();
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
      signature:
        "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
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
    expect(screen.getByText("0 SOL · Not fee payer")).toBeInTheDocument();
  });

  it("9. Displays mandated callout banner and fee details when OBSERVED_ONLY row is expanded", async () => {
    const observedRow: activityFunctions.ActivityRow = {
      id: "row-obs-details",
      signature:
        "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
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
      signature:
        "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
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
    expect(
      screen.getByText(/Program ID: 6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P/),
    ).toBeInTheDocument();
  });

  it("11. Displays MEV tip details correctly for attempted reverted vs committed tips", async () => {
    const mevRow: activityFunctions.ActivityRow = {
      id: "row-mev-1",
      signature:
        "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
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
      signature:
        "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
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
      signature:
        "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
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

    // Table header must be 'Value' and 'Entity / Wallet'
    expect(await screen.findByRole("columnheader", { name: "Value" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Entity / Wallet" })).toBeInTheDocument();

    // Expand details
    const statusBadge = await screen.findByText("Success");
    fireEvent.click(statusBadge);

    expect(screen.getByText("Tracked Wallet Fee: 0.000005000 SOL")).toBeInTheDocument();
    expect(screen.getByText("Transaction Network Fee: 0.000005000 SOL")).toBeInTheDocument();
  });

  it("15. Does not attribute third-party network fees to tracked wallet for legacy or observed records", async () => {
    const legacyThirdPartyRow: activityFunctions.ActivityRow = {
      id: "row-legacy-third-party",
      signature:
        "22nq7RFzQhTpCk9UpWPE3FnRw1fuM5PWyqCibv9TrkEgf9nQ7skFCd8L9QVhRWBiKjWsV3xS2tnqwWfj8FaLUNzV",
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
    // Table column for Wallet Fee must display the non-payer label, NOT the 3rd party 5923 lamports
    expect(screen.getByText("0 SOL · Not fee payer")).toBeInTheDocument();

    const revertedBadge = await screen.findByText("Reverted · External");
    fireEvent.click(revertedBadge);

    expect(screen.getByText("Tracked Wallet Fee: 0 SOL")).toBeInTheDocument();
    expect(screen.getByText("Transaction Network Fee: 0.000005923 SOL")).toBeInTheDocument();
  });

  it("16. Filters rows by signature, classification, and token mint search", async () => {
    const swapRow: activityFunctions.ActivityRow = {
      id: "row-search-swap",
      signature: "SwapSignature11111111111111111111111111111111111111111",
      slot: 100,
      block_time: "2026-10-26T12:00:00.000Z",
      status: "success",
      classification: "swap",
      fee_lamports: 5000,
      token_deltas: [
        {
          mint: "MintSwap1111111111111111111111111111111111111111",
          amountDelta: "1",
          decimals: 0,
          uiAmountDelta: 1,
        },
      ],
      created_at: "2026-10-26T12:00:00.000Z",
    };
    const transferRow: activityFunctions.ActivityRow = {
      id: "row-search-transfer",
      signature: "TransferSignature222222222222222222222222222222222222",
      slot: 101,
      block_time: "2026-10-26T12:01:00.000Z",
      status: "failed",
      classification: "transfer",
      fee_lamports: 5000,
      token_deltas: [
        {
          mint: "MintTransfer222222222222222222222222222222222222",
          amountDelta: "2",
          decimals: 0,
          uiAmountDelta: 2,
        },
      ],
      created_at: "2026-10-26T12:01:00.000Z",
    };

    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [swapRow, transferRow],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    const search = await screen.findByPlaceholderText("Filter by signature, type, or token...");
    expect(await screen.findByText("Swap")).toBeInTheDocument();
    expect(screen.getByText("Transfer")).toBeInTheDocument();

    // Token mint match
    fireEvent.change(search, { target: { value: "MintSwap" } });
    expect(screen.getByText("Swap")).toBeInTheDocument();
    expect(screen.queryByText("Transfer")).not.toBeInTheDocument();

    // Signature match (case-insensitive)
    fireEvent.change(search, { target: { value: "transfersignature" } });
    expect(screen.getByText("Transfer")).toBeInTheDocument();
    expect(screen.queryByText("Swap")).not.toBeInTheDocument();

    // Classification match (case-insensitive)
    fireEvent.change(search, { target: { value: "swap" } });
    expect(screen.getByText("Swap")).toBeInTheDocument();
    expect(screen.queryByText("Transfer")).not.toBeInTheDocument();
  });

  it("17. Applies type and status filters consistently with the displayed labels", async () => {
    const swapRow: activityFunctions.ActivityRow = {
      id: "row-filter-swap",
      signature: "FilterSwapSignature111111111111111111111111111111111111",
      slot: 200,
      block_time: "2026-10-26T12:00:00.000Z",
      status: "success",
      classification: "swap",
      fee_lamports: 5000,
      token_deltas: [],
      created_at: "2026-10-26T12:00:00.000Z",
    };
    const transferRow: activityFunctions.ActivityRow = {
      id: "row-filter-transfer",
      signature: "FilterTransferSignature222222222222222222222222222222222",
      slot: 201,
      block_time: "2026-10-26T12:01:00.000Z",
      status: "failed",
      classification: "transfer",
      fee_lamports: 5000,
      token_deltas: [],
      created_at: "2026-10-26T12:01:00.000Z",
    };

    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [swapRow, transferRow],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    expect(await screen.findByText("Swap")).toBeInTheDocument();

    // Type filter: Swaps only
    fireEvent.click(screen.getByRole("button", { name: "Swaps" }));
    expect(screen.getByText("Swap")).toBeInTheDocument();
    expect(screen.queryByText("Transfer")).not.toBeInTheDocument();

    // Type filter: All, then status filter: Failed Only
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.click(screen.getByRole("button", { name: "Failed Only" }));
    expect(screen.getByText("Transfer")).toBeInTheDocument();
    expect(screen.queryByText("Swap")).not.toBeInTheDocument();

    // Status filter: Successful
    fireEvent.click(screen.getByRole("button", { name: "Successful" }));
    expect(screen.getByText("Swap")).toBeInTheDocument();
    expect(screen.queryByText("Transfer")).not.toBeInTheDocument();

    // Status filter: All Status restores both rows
    fireEvent.click(screen.getByRole("button", { name: "All Status" }));
    expect(screen.getByText("Swap")).toBeInTheDocument();
    expect(screen.getByText("Transfer")).toBeInTheDocument();
  });

  it("17b. Filters distinctly by Buys, Sells, Swaps, and Transfers without grouping", async () => {
    const buyRow: activityFunctions.ActivityRow = {
      id: "row-buy-1",
      signature: "BuySig11111111111111111111111111111111111111111111111111",
      slot: 300,
      block_time: "2026-10-26T13:00:00.000Z",
      status: "success",
      classification: "swap",
      fee_lamports: 5000,
      sol_delta_lamports: "-500000000",
      token_deltas: [
        {
          mint: "WINSTONmint1111111111111111111111111111111111",
          amountDelta: "2000000000",
          decimals: 6,
          uiAmountDelta: 2000,
        },
      ],
      created_at: "2026-10-26T13:00:00.000Z",
    };
    const sellRow: activityFunctions.ActivityRow = {
      id: "row-sell-1",
      signature: "SellSig222222222222222222222222222222222222222222222222",
      slot: 301,
      block_time: "2026-10-26T13:01:00.000Z",
      status: "success",
      classification: "swap",
      fee_lamports: 5000,
      sol_delta_lamports: "400000000",
      token_deltas: [
        {
          mint: "WINSTONmint1111111111111111111111111111111111",
          amountDelta: "-1000000000",
          decimals: 6,
          uiAmountDelta: -1000,
        },
      ],
      created_at: "2026-10-26T13:01:00.000Z",
    };
    const quoteSwapRow: activityFunctions.ActivityRow = {
      id: "row-swap-quote-1",
      signature: "SwapSig333333333333333333333333333333333333333333333333",
      slot: 302,
      block_time: "2026-10-26T13:02:00.000Z",
      status: "success",
      classification: "swap",
      fee_lamports: 5000,
      sol_delta_lamports: "-1000000000",
      token_deltas: [
        {
          mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
          amountDelta: "200000000",
          decimals: 6,
          uiAmountDelta: 200,
        },
      ],
      created_at: "2026-10-26T13:02:00.000Z",
    };

    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [buyRow, sellRow, quoteSwapRow],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    // By default ("Clean Signals"), all 3 clean rows are displayed
    expect(await screen.findByText("BUY")).toBeInTheDocument();
    expect(screen.getByText("SELL")).toBeInTheDocument();
    expect(screen.getByText("SWAP")).toBeInTheDocument();

    // Filter to Buys only
    fireEvent.click(screen.getByRole("button", { name: "Buys" }));
    expect(screen.getByText("BUY")).toBeInTheDocument();
    expect(screen.queryByText("SELL")).not.toBeInTheDocument();
    expect(screen.queryByText("SWAP")).not.toBeInTheDocument();

    // Filter to Sells only
    fireEvent.click(screen.getByRole("button", { name: "Sells" }));
    expect(screen.getByText("SELL")).toBeInTheDocument();
    expect(screen.queryByText("BUY")).not.toBeInTheDocument();
    expect(screen.queryByText("SWAP")).not.toBeInTheDocument();

    // Filter to Swaps only (quote swaps)
    fireEvent.click(screen.getByRole("button", { name: "Swaps" }));
    expect(screen.getByText("SWAP")).toBeInTheDocument();
    expect(screen.queryByText("BUY")).not.toBeInTheDocument();
    expect(screen.queryByText("SELL")).not.toBeInTheDocument();
  });

  it("18. Announces incoming live rows with the same formatted classification label used in the table", async () => {
    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [],
      truncated: false,
    });
    const infoSpy = vi.spyOn(toast, "info").mockImplementation(() => "test-toast");

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);
    await screen.findByText(
      "No stored activity yet. Select “Refresh” to fetch recent transactions from Solana.",
    );

    const liveRow: activityFunctions.ActivityRow = {
      id: "row-live-swap",
      signature: "LiveSignature333333333333333333333333333333333333333333",
      slot: 300,
      block_time: "2026-10-26T12:00:00.000Z",
      status: "success",
      classification: "swap",
      fee_lamports: 5000,
      token_deltas: [],
      created_at: "2026-10-26T12:00:00.000Z",
    };

    act(() => {
      liveActivity.onNewActivity?.(liveRow);
    });

    // The toast must show "Swap" (the table label), never the raw backend value "swap".
    expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining("(Swap)"));
    expect(infoSpy).not.toHaveBeenCalledWith(expect.stringContaining("(swap)"));

    infoSpy.mockRestore();
  });

  it("19. Presents a failed OBSERVED_ONLY row as Reverted · External with an outline badge", async () => {
    const revertedExternalRow: activityFunctions.ActivityRow = {
      id: "row-reverted-external",
      signature: "RevertedExternalSignature111111111111111111111111111111",
      slot: 400,
      block_time: "2026-10-26T12:00:00.000Z",
      status: "failed",
      classification: "swap",
      fee_lamports: 5000,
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
      rows: [revertedExternalRow],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    const badge = await screen.findByText("Reverted · External");
    expect(badge).toBeInTheDocument();
    // Must not present an externally observed failure as a wallet "Failed" transaction.
    expect(screen.queryByText("Failed")).not.toBeInTheDocument();
    // Outline variant, not the destructive variant used for real wallet failures.
    expect(badge.className).not.toContain("hover:bg-destructive");
    expect(badge.className).not.toContain("bg-destructive");
    expect(screen.getByText("0 SOL · Not fee payer")).toBeInTheDocument();
  });

  it("20. Removes the Snipe action entirely — only Inspect and Solscan remain", async () => {
    const row = baseRow({
      id: "row-no-snipe",
      signature: "PureActionSignatureEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE",
      classification: "swap",
      token_deltas: [
        {
          mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
          amountDelta: "1000000",
          decimals: 6,
          uiAmountDelta: 1,
        },
      ],
    });

    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [row],
      truncated: false,
    });

    const { container } = renderWithClient(
      <WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} isPro />,
    );

    expect(await screen.findByRole("button", { name: "Inspect" })).toBeInTheDocument();
    expect(screen.getByText("Solscan")).toBeInTheDocument();
    expect(screen.queryByText(/snipe/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /snipe/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /snipe/i })).not.toBeInTheDocument();
    expect(container.querySelectorAll('a[href*="jup.ag"]')).toHaveLength(0);
  }, 20_000);

  it("21. Clean Signals hides OBSERVED_ONLY and dust rows and reports hidden noise", async () => {
    const cleanRow = baseRow({
      id: "clean-row",
      signature: "CleanSignalAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      classification: "swap",
    });
    const observedRow = baseRow({
      id: "observed-noise-row",
      signature: "ObservedNoiseBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
      classification: "transfer",
      involvement: "OBSERVED_ONLY",
      is_fee_payer: false,
      wallet_fee_lamports: 0,
    });
    const dustRow = baseRow({
      id: "dust-noise-row",
      signature: "DustNoiseCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC",
      classification: "transfer",
      aml: amlRisk(15, [dustSignal()]),
    });

    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [cleanRow, observedRow, dustRow],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    expect(await screen.findByText("Clean Signals")).toBeInTheDocument();
    expect(screen.getByTestId("noise-stats")).toHaveTextContent("2 noise rows flagged");

    fireEvent.click(screen.getByRole("button", { name: "Clean Signals" }));

    expect(screen.getByTestId("noise-stats")).toHaveTextContent("2 noise rows hidden");
    expect(screen.getByText(shortAddress(cleanRow.signature, 8))).toBeInTheDocument();
    expect(screen.queryByText(shortAddress(observedRow.signature, 8))).toBeNull();
    expect(screen.queryByText(shortAddress(dustRow.signature, 8))).toBeNull();
  }, 20_000);

  it("22. Threats & AML surfaces AML-scored and genuinely failed rows only", async () => {
    const safeRow = baseRow({
      id: "safe-row",
      signature: "SafeRowDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD",
      classification: "swap",
    });
    const amlRow = baseRow({
      id: "aml-row",
      signature: "AmlRowEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE",
      classification: "transfer",
      aml: amlRisk(15, [dustSignal()]),
    });
    const failedRow = baseRow({
      id: "failed-row",
      signature: "FailedRowFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF",
      status: "failed",
      failure_message: "Slippage exceeded",
    });
    const observedFailedRow = baseRow({
      id: "observed-failed-row",
      signature: "ObservedFailedGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG",
      status: "failed",
      involvement: "OBSERVED_ONLY",
      is_fee_payer: false,
      wallet_fee_lamports: 0,
    });

    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [safeRow, amlRow, failedRow, observedFailedRow],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    expect(await screen.findByText("Threats & AML")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Threats & AML" }));

    expect(screen.getByTestId("noise-stats")).toHaveTextContent("1 noise row hidden");
    expect(screen.queryByText(shortAddress(safeRow.signature, 8))).toBeNull();
    expect(screen.getByText(shortAddress(amlRow.signature, 8))).toBeInTheDocument();
    expect(screen.getByText(shortAddress(failedRow.signature, 8))).toBeInTheDocument();
    expect(screen.queryByText(shortAddress(observedFailedRow.signature, 8))).toBeNull();
  }, 20_000);

  it("23. Renders OFAC, MIXER, BRIDGE and DUST badges from aml.signals", async () => {
    const row = baseRow({
      id: "badges-row",
      signature: "BadgesRowHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH",
      aml: amlRisk(100, [
        {
          code: "OFAC_COUNTERPARTY",
          severity: "critical",
          weight: 100,
          label: "OFAC SDN Match",
          detail: "Sanctioned counterparty participated in account keys.",
        },
        {
          code: "PRIVACY_MIXER_PROGRAM",
          severity: "high",
          weight: 45,
          label: "Privacy Pool: Elusiv",
          detail: "Transaction interacted with a shielded privacy pool.",
        },
        {
          code: "CROSS_CHAIN_BRIDGE",
          severity: "medium",
          weight: 15,
          label: "Bridge Hop: Wormhole",
          detail: "Transaction invoked a cross-chain bridge.",
        },
        dustSignal(),
      ]),
    });

    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [row],
      truncated: false,
    });

    renderWithClient(<WalletActivityPanel walletId={WALLET_ID} address={WALLET_ADDRESS} />);

    expect(await screen.findByText("OFAC")).toBeInTheDocument();
    expect(screen.getByText("MIXER")).toBeInTheDocument();
    expect(screen.getByText("BRIDGE")).toBeInTheDocument();
    expect(screen.getByText("DUST")).toBeInTheDocument();
    expect(screen.getByText("AML 100")).toBeInTheDocument();
  }, 20_000);

  it("24. Renders compact mode with compact stream badge, capped rows and focus navigation", async () => {
    const row = baseRow({
      id: "compact-1",
      signature: "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc",
      classification: "swap",
    });
    vi.mocked(activityFunctions.listWalletActivity).mockResolvedValue({
      ok: true,
      rows: [row],
      truncated: false,
    });
    const handleFocus = vi.fn();
    const handleClose = vi.fn();

    renderWithClient(
      <WalletActivityPanel
        walletId={WALLET_ID}
        address={WALLET_ADDRESS}
        compact={true}
        onFocusFullScreen={handleFocus}
        onClose={handleClose}
      />,
    );

    expect(await screen.findByText("Compact Stream")).toBeInTheDocument();
    expect(screen.getByText("Recent activity")).toBeInTheDocument();
    expect(await screen.findByText("Clean Signals")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Buys" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sells" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Swaps" })).toBeInTheDocument();
    expect(screen.getByText("Open Full Live Activity Engine ↗")).toBeInTheDocument();

    const focusBtn = screen.getByRole("button", { name: /Focus Full Screen/i });
    fireEvent.click(focusBtn);
    expect(handleFocus).toHaveBeenCalledTimes(1);

    const closeBtn = screen.getByRole("button", { name: /Close activity preview/i });
    fireEvent.click(closeBtn);
    expect(handleClose).toHaveBeenCalledTimes(1);
  });
});
