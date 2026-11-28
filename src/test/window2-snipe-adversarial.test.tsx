/**
 * Window 2 — security audit & read-only market explorer suite.
 *
 * The sniping surface is intentionally gone. This suite locks that in:
 *  1. The forensics drawer renders no swap/snipe control and no Jupiter link.
 *  2. Token market explorers are read-only links plus a copy-mint action.
 *  3. The Security, Counterparty & AML Forensics Audit renders the risk score,
 *     blocked OFAC counterparties, mixer/bridge hops and every signal.
 *  4. Wallet-address search surfaces still degrade gracefully for hostile input.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TransactionForensicsDrawer } from "@/components/dashboard/TransactionForensicsDrawer";
import { WalletTrackerForm } from "@/components/dashboard/WalletTrackerForm";
import { HeroWalletSearch } from "@/components/site/HeroWalletSearch";
import type { ActivityRow } from "@/lib/activity.functions";
import type { AmlSignal, AmlTransactionRisk } from "@/lib/aml-sanctions";

const toastMock = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  message: vi.fn(),
  info: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WALLET = "ASxBrscA8wwRGayKU5WKvQfFBndkNThqhHoJcmpQLaqr";
const SIGNATURE = `5${"a".repeat(63)}`;

const OFAC_ADDRESS = "42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi";
const MIXER_PROGRAM = "4CgyHKuP6yi1vbmcdsArngEKcETR4nZupqYEMk2hEoQd";
const BRIDGE_PROGRAM = "worm2ZoG2kUd4vFXhvjh93UUH596ayRfgQ2MgjNMTth";

function amlSignals(): AmlSignal[] {
  return [
    {
      code: "OFAC_COUNTERPARTY",
      severity: "critical",
      weight: 100,
      label: "OFAC SDN Match (ILLICIT-DRUGS-EO14059)",
      detail: `SOKOLOVSKI, Rolan (${OFAC_ADDRESS}) participated in transaction account keys.`,
      address: OFAC_ADDRESS,
    },
    {
      code: "PRIVACY_MIXER_PROGRAM",
      severity: "high",
      weight: 45,
      label: "Privacy Pool: Elusiv Privacy Pool",
      detail: `Transaction interacted with shielded/privacy pool program ${MIXER_PROGRAM}.`,
      address: MIXER_PROGRAM,
    },
    {
      code: "CROSS_CHAIN_BRIDGE",
      severity: "medium",
      weight: 15,
      label: "Bridge Hop: Wormhole Core Bridge",
      detail: `Transaction invoked cross-chain bridge program ${BRIDGE_PROGRAM}.`,
      address: BRIDGE_PROGRAM,
    },
  ];
}

function amlFixture(): AmlTransactionRisk {
  return {
    score: 100,
    level: "critical",
    sanctioned_counterparties: [
      {
        address: OFAC_ADDRESS,
        list: "OFAC_SDN",
        entityName: "SOKOLOVSKI, Rolan",
        program: "ILLICIT-DRUGS-EO14059",
        uid: "56360",
      },
    ],
    flagged_programs: [
      { programId: MIXER_PROGRAM, name: "Elusiv Privacy Pool", category: "privacy_mixer" },
      { programId: BRIDGE_PROGRAM, name: "Wormhole Core Bridge", category: "cross_chain_bridge" },
    ],
    signals: amlSignals(),
    counterparties_checked: 7,
  };
}

beforeEach(() => {
  toastMock.error.mockClear();
  toastMock.success.mockClear();
  toastMock.message.mockClear();
  toastMock.info.mockClear();
});

function rowFixture(overrides: Partial<ActivityRow> = {}): ActivityRow {
  return {
    id: "row-1",
    signature: SIGNATURE,
    slot: 123,
    block_time: "2026-11-23T00:00:00.000Z",
    status: "success",
    fee_lamports: 5000,
    classification: "swap",
    token_deltas: [
      {
        mint: MINT,
        amountDelta: "-1000000",
        decimals: 6,
        uiAmountDelta: -1,
      },
    ],
    created_at: "2026-11-23T00:00:00.000Z",
    involvement: "SIGNER_FEE_PAYER",
    is_signer: true,
    is_fee_payer: true,
    is_writable: true,
    sol_delta_lamports: "-5000000",
    has_sol_balance_change: true,
    token_metadata_status: "complete",
    wallet_fee_lamports: 5000,
    transaction_fee_lamports: 5000,
    ...overrides,
  };
}

function sampleIntelligence(aml: AmlTransactionRisk): NonNullable<ActivityRow["intelligence"]> {
  return {
    is_signer: true,
    is_fee_payer: true,
    is_writable: true,
    sol_delta_lamports: "-5000000",
    has_sol_balance_change: true,
    has_token_balance_change: true,
    wallet_fee_lamports: 5000,
    transaction_fee_lamports: 5000,
    involvement: "SIGNER_FEE_PAYER",
    wallet: {
      is_signer: true,
      is_fee_payer: true,
      is_writable: true,
      sol_delta_lamports: "-5000000",
      has_sol_balance_change: true,
      has_token_balance_change: true,
      wallet_fee_lamports: 5000,
      transaction_fee_lamports: 5000,
      involvement: "SIGNER_FEE_PAYER",
    },
    mev_tip: null,
    failure: null,
    aml,
  };
}

function renderDrawer({
  row = rowFixture(),
  isPro = false,
}: {
  row?: ActivityRow;
  isPro?: boolean;
} = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <TransactionForensicsDrawer
        row={row}
        isOpen
        onClose={() => {}}
        walletAddress={WALLET}
        isPro={isPro}
      />
    </QueryClientProvider>,
  );
}

describe("Window 2 — Snipe removal", () => {
  it("renders no Snipe control, custom amount input, or Jupiter link", () => {
    const { container } = renderDrawer({ isPro: true });

    expect(screen.queryByText(/snipe/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /snipe/i })).toBeNull();
    expect(screen.queryByLabelText(/custom snipe amount/i)).toBeNull();
    expect(screen.queryByText(/jupiter/i)).toBeNull();
    expect(screen.queryByText("0.5 SOL")).toBeNull();
    expect(screen.queryByText("2.0 SOL")).toBeNull();
    expect(container.querySelectorAll('a[href*="jup.ag"]')).toHaveLength(0);
  });

  it("renders read-only token market and contract explorers", () => {
    renderDrawer();

    expect(screen.getByText("Token Market & Contract Explorers")).toBeInTheDocument();

    const dexScreener = screen.getByRole("link", { name: /DexScreener/i });
    const photon = screen.getByRole("link", { name: /Photon/i });
    const solscanMint = screen.getByRole("link", { name: /Solscan Mint/i });

    expect(dexScreener).toHaveAttribute("href", `https://dexscreener.com/solana/${MINT}`);
    expect(photon).toHaveAttribute("href", `https://photon-sol.tinyastro.io/en/lp/${MINT}`);
    expect(solscanMint).toHaveAttribute("href", `https://solscan.io/account/${MINT}`);

    for (const link of [dexScreener, photon, solscanMint]) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }

    expect(
      screen.getByText(/never builds, signs, or routes a swap from this drawer/i),
    ).toBeInTheDocument();
  });

  it("copies the token mint without creating any execution path", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    renderDrawer();
    fireEvent.click(screen.getByRole("button", { name: "Copy Token Mint" }));

    expect(writeText).toHaveBeenCalledWith(MINT);
    expect(toastMock.success).toHaveBeenCalledWith("Copied Token Mint to clipboard");
    expect(screen.queryByRole("button", { name: /snipe/i })).toBeNull();
  });
});

describe("Window 2 — Security, Counterparty & AML Forensics Audit", () => {
  it("renders risk score, OFAC counterparties, mixer/bridge hops, and every signal", () => {
    renderDrawer({ row: rowFixture({ aml: amlFixture() }) });

    expect(screen.getByText(/Security, Counterparty & AML Forensics Audit/)).toBeInTheDocument();
    expect(screen.getByTestId("aml-risk-score")).toHaveTextContent("100/100");
    expect(screen.getByText(/critical risk/i)).toBeInTheDocument();
    expect(screen.getByText("7 counterparties screened")).toBeInTheDocument();

    // Blocked OFAC counterparty
    expect(screen.getByText("SOKOLOVSKI, Rolan")).toBeInTheDocument();
    expect(screen.getAllByText(/ILLICIT-DRUGS-EO14059/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(OFAC_ADDRESS)).toBeInTheDocument();

    // Privacy pool and bridge hops
    expect(screen.getByText("Elusiv Privacy Pool")).toBeInTheDocument();
    expect(screen.getByText("Wormhole Core Bridge")).toBeInTheDocument();
    expect(screen.getByText(MIXER_PROGRAM)).toBeInTheDocument();
    expect(screen.getByText(BRIDGE_PROGRAM)).toBeInTheDocument();

    // Signal-level detail
    expect(screen.getByText(/OFAC SDN Match/)).toBeInTheDocument();
    expect(screen.getByText(/Privacy Pool: Elusiv Privacy Pool/)).toBeInTheDocument();
    expect(screen.getByText(/Bridge Hop: Wormhole Core Bridge/)).toBeInTheDocument();
    expect(screen.getByText(/participated in transaction account keys/i)).toBeInTheDocument();
  });

  it("reads the AML envelope from row.intelligence when row.aml is absent", () => {
    renderDrawer({
      row: rowFixture({ aml: null, intelligence: sampleIntelligence(amlFixture()) }),
    });

    expect(screen.getByTestId("aml-risk-score")).toHaveTextContent("100/100");
    expect(screen.getByText("SOKOLOVSKI, Rolan")).toBeInTheDocument();
  });

  it("renders a neutral audit notice when no AML envelope exists", () => {
    renderDrawer();

    expect(screen.getByText(/No AML risk envelope is attached/i)).toBeInTheDocument();
    expect(screen.queryByTestId("aml-risk-score")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Window 2 — wallet-address search fuzz (Hero + Dashboard)
// ---------------------------------------------------------------------------

const HOSTILE_WALLET_INPUTS = [
  "",
  "   ",
  "not-an-address",
  "1".repeat(500),
  "a".repeat(500),
  "0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl",
  "0x742d35Cc6634C0532925a3b844Bc454e4438f44e",
  "'; DROP TABLE tracked_wallets; --",
  "11111111111111111111111111111111; DROP TABLE users",
  '<script>alert("xss")</script>',
  "javascript:alert(1)",
  "＄ｗａｌｌｅｔ１２３４５６７８９０",
  "🙈".repeat(40),
  "11111111111111111111111111111111\u0000",
];

const FRIENDLY_EMPTY_ERROR = "Please paste or type a Solana wallet address.";
const FRIENDLY_INVALID_ERROR =
  "Invalid Solana public address format (must be 32-44 base58 characters).";
const STACK_TRACE_PATTERN =
  /TypeError|ReferenceError|SyntaxError|is not a function|\bat .+:\d+:\d+/;

describe("Window 2 — wallet address search fuzz", () => {
  it("hero search degrades gracefully for every hostile address", () => {
    const onStartTracking = vi.fn();
    const { container } = render(<HeroWalletSearch onStartTracking={onStartTracking} />);
    const input = screen.getByPlaceholderText(/Paste any Solana wallet/i);
    const inspect = screen.getByRole("button", { name: /^Inspect$/i });

    for (const value of HOSTILE_WALLET_INPUTS) {
      fireEvent.change(input, { target: { value } });
      fireEvent.click(inspect);

      const expected = value.trim() === "" ? FRIENDLY_EMPTY_ERROR : FRIENDLY_INVALID_ERROR;
      expect(screen.getByText(expected)).toBeInTheDocument();

      // Graceful degradation: the drawer never opens, no server call is made,
      // no markup is injected, and no internal exception text reaches the DOM.
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(onStartTracking).not.toHaveBeenCalled();
      expect(container.querySelector("script")).toBeNull();
      expect(container.querySelector('a[href^="javascript:"], [src^="javascript:"]')).toBeNull();
      expect(container.textContent ?? "").not.toMatch(STACK_TRACE_PATTERN);
    }
  }, 20_000);

  it("dashboard tracker refuses every hostile address without calling the server", () => {
    const onAddWallet = vi.fn().mockResolvedValue({ ok: true });
    const { container } = render(
      <WalletTrackerForm onAddWallet={onAddWallet} walletCount={0} walletLimit={3} />,
    );
    const input = screen.getByPlaceholderText(/e\.g\. 4vw54/i);
    const form = container.querySelector("form")!;

    for (const value of HOSTILE_WALLET_INPUTS) {
      onAddWallet.mockClear();
      fireEvent.change(input, { target: { value } });
      fireEvent.submit(form);

      if (value.trim() !== "") {
        expect(input).toHaveAttribute("aria-invalid", "true");
        expect(screen.getByText("Invalid Solana Address")).toBeInTheDocument();
      }
      expect(screen.getByRole("button", { name: /Track Wallet/i })).toBeDisabled();
      expect(onAddWallet).not.toHaveBeenCalled();
    }

    // Only the fixed, human-readable message is surfaced — never raw errors.
    expect(toastMock.error).toHaveBeenCalled();
    const messages = toastMock.error.mock.calls.map(([message]) => String(message)).join("\n");
    expect(messages).toContain("Please enter a Solana public address");
    expect(messages).toContain("Not a valid Solana public address");
    expect(messages).not.toMatch(STACK_TRACE_PATTERN);
  }, 20_000);

  it("accepts a legitimate address whose base58 starts with a zero byte", async () => {
    // Regression guard for the base58 decoder: 32 leading `1` characters are
    // the all-ones System Program id (32 zero bytes), a real Solana address.
    const onAddWallet = vi.fn().mockResolvedValue({ ok: true });
    const systemProgramId = "11111111111111111111111111111111";
    render(<WalletTrackerForm onAddWallet={onAddWallet} walletCount={0} walletLimit={3} />);

    const input = screen.getByPlaceholderText(/e\.g\. 4vw54/i);
    fireEvent.change(input, { target: { value: `  ${systemProgramId}  ` } });

    expect(input).toHaveAttribute("aria-invalid", "false");
    expect(screen.getByText("Valid Base58")).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: /Track Wallet/i });
    expect(submit).toBeEnabled();

    fireEvent.click(submit);
    await waitFor(() => {
      expect(onAddWallet).toHaveBeenCalledWith({
        address: systemProgramId,
        label: "",
        tags: [],
      });
    });
  });

  it("hero search opens the forensics drawer for a valid address without any snipe control", async () => {
    const onStartTracking = vi.fn();
    const { container } = render(<HeroWalletSearch onStartTracking={onStartTracking} />);
    fireEvent.change(screen.getByPlaceholderText(/Paste any Solana wallet/i), {
      target: { value: "11111111111111111111111111111111" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Inspect$/i }));

    expect(screen.queryByText(FRIENDLY_INVALID_ERROR)).toBeNull();
    expect(container.textContent ?? "").not.toMatch(STACK_TRACE_PATTERN);
    expect(onStartTracking).not.toHaveBeenCalled();
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /snipe/i })).toBeNull();
    expect(screen.queryByText(/snipe/i)).toBeNull();
  });
});
