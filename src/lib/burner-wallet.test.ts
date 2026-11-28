import { describe, expect, it } from "vitest";
import {
  BURNER_MIN_SOL,
  extractOutboundSolTransfer,
  formatBurnerRotationLine,
  type BurnerRotationIntel,
  type TransferScanTransaction,
} from "./burner-wallet";

const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const BURNER = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const OTHER = "So11111111111111111111111111111111111111112";

function tx(instructions: unknown[], innerInstructions?: unknown[]): TransferScanTransaction {
  return {
    transaction: {
      message: {
        accountKeys: [WALLET, BURNER, OTHER],
        instructions,
      },
    },
    ...(innerInstructions ? { meta: { innerInstructions } } : {}),
  };
}

function systemTransfer(source: string, destination: string, lamports: number | string) {
  return {
    program: "system",
    programId: "11111111111111111111111111111111",
    parsed: {
      type: "transfer",
      info: { source, destination, lamports },
    },
  };
}

describe("extractOutboundSolTransfer", () => {
  it("reports the outbound transfer to a different address", () => {
    expect(
      extractOutboundSolTransfer(tx([systemTransfer(WALLET, BURNER, 15_000_000_000)]), WALLET),
    ).toEqual({ destination: BURNER, lamports: "15000000000" });
  });

  it("reports the largest single outbound transfer", () => {
    const parsed = extractOutboundSolTransfer(
      tx([
        systemTransfer(WALLET, OTHER, 2_000_000_000),
        systemTransfer(WALLET, BURNER, 9_000_000_000),
      ]),
      WALLET,
    );
    expect(parsed?.destination).toBe(BURNER);
    expect(parsed?.lamports).toBe("9000000000");
  });

  it("reads inner instructions", () => {
    const parsed = extractOutboundSolTransfer(
      tx([], [{ index: 0, instructions: [systemTransfer(WALLET, BURNER, 5_000_000_000)] }]),
      WALLET,
    );
    expect(parsed?.destination).toBe(BURNER);
  });

  it("ignores inbound, self, dust, non-system and non-transfer instructions", () => {
    expect(
      extractOutboundSolTransfer(tx([systemTransfer(BURNER, WALLET, 15_000_000_000)]), WALLET),
    ).toBeNull();
    expect(
      extractOutboundSolTransfer(tx([systemTransfer(WALLET, WALLET, 15_000_000_000)]), WALLET),
    ).toBeNull();
    expect(
      extractOutboundSolTransfer(tx([systemTransfer(WALLET, BURNER, 999_999_999)]), WALLET),
    ).toBeNull();
    expect(
      extractOutboundSolTransfer(
        tx([
          {
            program: "token",
            parsed: {
              type: "transfer",
              info: { source: WALLET, destination: BURNER, lamports: 1_000_000_000 },
            },
          },
        ]),
        WALLET,
      ),
    ).toBeNull();
  });

  it("returns null without a wallet or transaction", () => {
    expect(extractOutboundSolTransfer(null, WALLET)).toBeNull();
    expect(extractOutboundSolTransfer(tx([]), "")).toBeNull();
  });
});

describe("formatBurnerRotationLine", () => {
  const intel = (overrides: Partial<BurnerRotationIntel> = {}): BurnerRotationIntel => ({
    destination: BURNER,
    lamports: "15000000000",
    sourceAddress: WALLET,
    sol: 15,
    destinationIsFresh: true,
    destinationLabel: null,
    ...overrides,
  });

  it("prints the rotation and the one-tap follow command", () => {
    expect(formatBurnerRotationLine(intel())).toBe(
      `🔗 Burner rotation · 15 SOL → <code>${BURNER}</code>\n↳ Reply <code>/watch ${BURNER}</code> to follow it`,
    );
  });

  it("stays silent when the destination is not fresh or is a known venue", () => {
    expect(formatBurnerRotationLine(intel({ destinationIsFresh: false }))).toBeNull();
    expect(formatBurnerRotationLine(intel({ destinationLabel: "Binance" }))).toBeNull();
    expect(formatBurnerRotationLine(intel({ sol: BURNER_MIN_SOL - 0.01 }))).toBeNull();
    expect(formatBurnerRotationLine(null)).toBeNull();
  });
});
