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
});
