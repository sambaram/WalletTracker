/**
 * Window 2 — adversarial snipe input suite.
 *
 * Covers the two user-facing snipe entry points:
 *  1. Telegram `/snipe <mint> <amount>` and inline-keyboard callback data.
 *  2. The forensics drawer's "Custom Snipe Amount" field.
 *
 * Goal: every malformed amount must fail closed (no executable path, no link
 * change), and the outbound Jupiter link must never carry an attacker value.
 */

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TransactionForensicsDrawer } from "@/components/dashboard/TransactionForensicsDrawer";
import type { ActivityRow } from "@/lib/activity.functions";
import { parseTelegramActionUpdate } from "@/lib/telegram-link-webhook";
import { CADELYT_TREASURY_WALLET } from "@/lib/jupiter-swap.server";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const WALLET = "ASxBrscA8wwRGayKU5WKvQfFBndkNThqhHoJcmpQLaqr";
const SIGNATURE = `5${"a".repeat(63)}`;

function messageUpdate(text: string) {
  return {
    update_id: 1,
    message: {
      text,
      chat: { id: 4242, type: "private" },
      from: { id: 4242, is_bot: false },
    },
  };
}

function callbackUpdate(data: string) {
  return {
    update_id: 2,
    callback_query: {
      id: "cb-1",
      data,
      message: { chat: { id: 4242 } },
    },
  };
}

describe("Window 2 — Telegram /snipe command input stress", () => {
  const malformedAmounts = [
    "0",
    "-5",
    "-100",
    "1000000",
    "999999999",
    "1000.0001",
    "0.0000000001",
    "1.5000000001",
    "NaN",
    "Infinity",
    "-Infinity",
    "1e3",
    "1e309",
    ".5",
    "5.",
    "1.5.5",
    "0x10",
    "١٢",
    "1.5🥇",
    "1.5; DROP TABLE users;--",
    '" OR 1=1--',
    "9".repeat(400),
    "\u0000",
  ];

  it("fails closed on every malformed /snipe amount", () => {
    for (const amount of malformedAmounts) {
      const parsed = parseTelegramActionUpdate(messageUpdate(`/snipe ${MINT} ${amount}`));
      expect(parsed.kind).toBe("ignored");
    }
  });

  it("accepts only bounded, finite, positive amounts", () => {
    const cases: Array<[string, number]> = [
      ["1.5", 1.5],
      ["0.5", 0.5],
      ["0.01", 0.01],
      ["1000", 1000],
      // 1 lamport: the smallest representable SOL amount. It stays a preview
      // link only; the webhook never builds or signs a transaction.
      ["0.000000001", 1e-9],
      // Trailing zeros beyond lamport scale are numerically exact.
      ["1.5000000000", 1.5],
    ];

    for (const [amount, expected] of cases) {
      const parsed = parseTelegramActionUpdate(messageUpdate(`/snipe ${MINT} ${amount}`));
      expect(parsed).toMatchObject({
        kind: "snipe_command",
        tokenMint: MINT,
        amountSol: expected,
      });
    }
  });

  it("tolerates whitespace padding but not embedded junk", () => {
    expect(parseTelegramActionUpdate(messageUpdate(`  /snipe   ${MINT}   1.5   `))).toMatchObject({
      kind: "snipe_command",
      tokenMint: MINT,
      amountSol: 1.5,
    });

    for (const text of [
      `/snipe ${MINT} 1.5 SOL`,
      `/snipe ${MINT} 1.5x`,
      `/snipe ${MINT} 1.5,`,
      `/snipe ${MINT} 1,5`,
    ]) {
      expect(parseTelegramActionUpdate(messageUpdate(text)).kind).toBe("ignored");
    }
  });

  it("rejects mint strings that could inject markup or query parameters", () => {
    const maliciousMints = [
      "<script>alert(1)</script>",
      `${MINT}&ref=ATTACKER`,
      `${MINT}?ref=ATTACKER`,
      `${MINT}#frag`,
      "short",
      "0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl",
    ];

    for (const mint of maliciousMints) {
      const parsed = parseTelegramActionUpdate(messageUpdate(`/snipe ${mint} 1`));
      expect(parsed.kind).toBe("ignored");
    }
  });

  it("gives a fake but shape-valid Base58 mint nothing beyond a preview link", () => {
    // Base58 shape (32–44 chars) is the only check possible without an RPC
    // mint-existence lookup. A syntactically valid nonexistent mint must not
    // unlock anything: this flow only builds a preview URL, never a transaction.
    const fakeMint = "1".repeat(32);
    expect(parseTelegramActionUpdate(messageUpdate(`/snipe ${fakeMint} 1`))).toMatchObject({
      kind: "snipe_command",
      tokenMint: fakeMint,
      amountSol: 1,
    });

    for (const badShape of ["1".repeat(31), "1".repeat(45), "0".repeat(32), "I".repeat(32)]) {
      expect(parseTelegramActionUpdate(messageUpdate(`/snipe ${badShape} 1`)).kind).toBe("ignored");
    }
  });
});

describe("Window 2 — Telegram inline-keyboard callback stress", () => {
  it("parses only well-formed decimal callback amounts", () => {
    for (const [amount, expected] of [
      ["0.5", 0.5],
      ["2.0", 2.0],
      ["1", 1],
    ] as const) {
      expect(parseTelegramActionUpdate(callbackUpdate(`snipe:${MINT}:${amount}`))).toMatchObject({
        kind: "callback_snipe",
        tokenMint: MINT,
        amountSol: expected,
      });
    }

    expect(parseTelegramActionUpdate(callbackUpdate(`snipe:${MINT}:custom`))).toMatchObject({
      kind: "callback_snipe_custom",
      tokenMint: MINT,
    });
  });

  it("fails closed on malformed callback amounts", () => {
    for (const amount of [
      "",
      "0",
      "-5",
      "-100",
      "999999999",
      "0.0000000001",
      "NaN",
      "Infinity",
      "abc",
      "1e999",
      "1.5.5",
      "0x10",
    ]) {
      const parsed = parseTelegramActionUpdate(callbackUpdate(`snipe:${MINT}:${amount}`));
      expect(parsed.kind).toBe("ignored");
    }
  });

  it("rejects callback data whose mint is not base58", () => {
    for (const mint of ["<script>", `${MINT}&ref=EVIL`, "short", ""]) {
      const parsed = parseTelegramActionUpdate(callbackUpdate(`snipe:${mint}:1`));
      expect(parsed.kind).toBe("ignored");
    }
  });
});

function rowFixture(): ActivityRow {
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
  };
}

function renderDrawer(isPro = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <TransactionForensicsDrawer
        row={rowFixture()}
        isOpen
        onClose={() => {}}
        walletAddress={WALLET}
        isPro={isPro}
      />
    </QueryClientProvider>,
  );
}

function jupiterHrefs(): string[] {
  return screen
    .getAllByRole("link")
    .map((link) => link.getAttribute("href") ?? "")
    .filter((href) => href.startsWith("https://jup.ag/"));
}

function snipeButton() {
  return screen.getByRole("button", { name: /^Snipe/ });
}

describe("Window 2 — Drawer custom snipe amount stress", () => {
  it("keeps the Jupiter link immutable for every malformed custom amount", () => {
    renderDrawer(false);
    const input = screen.getByLabelText("Custom Snipe Amount in SOL");
    const baseline = jupiterHrefs();

    expect(baseline).toHaveLength(2);
    for (const href of baseline) {
      const url = new URL(href);
      expect([...url.searchParams.keys()]).toEqual(["ref"]);
      expect(url.searchParams.get("ref")).toBe(CADELYT_TREASURY_WALLET);
    }

    const junkValues = [
      "-5",
      "-100",
      "0",
      "0.0000000001",
      "1000000",
      "999999999",
      "1000.0001",
      "NaN",
      "Infinity",
      "abc",
      "1.5; DROP TABLE users;--",
      "١٢",
      "1.5🥇",
      "<script>alert(1)</script>",
      "",
    ];

    for (const value of junkValues) {
      fireEvent.change(input, { target: { value } });
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(jupiterHrefs()).toEqual(baseline);
      expect(snipeButton()).toBeDisabled();
      expect(snipeButton()).toHaveTextContent("Snipe Custom");
    }
  }, 20_000);

  it("enables execution only inside the finite 0.01–1000 SOL window", () => {
    renderDrawer(false);
    const input = screen.getByLabelText("Custom Snipe Amount in SOL");

    const cases: Array<[string, boolean]> = [
      ["1.5", true],
      ["0.01", true],
      ["1000", true],
      ["0.009", false],
      ["0.0000000001", false],
      ["0.000000001", false],
      ["999999999", false],
      ["1000.0001", false],
      ["-100", false],
      ["0", false],
      ["-5", false],
    ];

    for (const [value, valid] of cases) {
      fireEvent.change(input, { target: { value } });
      expect(input).toHaveAttribute("aria-invalid", valid ? "false" : "true");
      expect(snipeButton()).toHaveTextContent(valid ? `Snipe ${value} SOL` : "Snipe Custom");
      if (valid) {
        expect(snipeButton()).toBeEnabled();
      } else {
        expect(snipeButton()).toBeDisabled();
      }
    }
  }, 20_000);

  it("emits no treasury ref for Pro and still ignores the amount field", () => {
    renderDrawer(true);
    const input = screen.getByLabelText("Custom Snipe Amount in SOL");
    fireEvent.change(input, { target: { value: "7.5" } });

    const hrefs = jupiterHrefs();
    expect(hrefs).toHaveLength(2);
    for (const href of hrefs) {
      const url = new URL(href);
      expect(url.searchParams.has("ref")).toBe(false);
      expect(url.searchParams.has("amount")).toBe(false);
      expect(url.toString()).not.toContain("7.5");
    }
  }, 20_000);
});
