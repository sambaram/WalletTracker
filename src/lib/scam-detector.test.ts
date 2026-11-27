import { describe, expect, it } from "vitest";
import type { AmlTransactionRisk } from "./aml-sanctions";
import {
  classifyTrackingNoiseLevel,
  DEFAULT_TRACKING_ALERT_PREFERENCES,
  detectAddressPoisoning,
  detectSpamTokenActivity,
  filterTrackingActivities,
  looksLikeTrackedAddress,
  shouldDeliverTrackingActivity,
  type ScamActivityLike,
} from "./scam-detector";

const TRACKED = "ABCDxxxxxxxxxxxxxxxxxxxxxxxxWXYZ";
const PREFIX_ONLY = "ABCDzzzzzzzzzzzzzzzzzzzzzzzz1111";
const SUFFIX_ONLY = "9999zzzzzzzzzzzzzzzzzzzzzzzzWXYZ";
const PREFIX_AND_SUFFIX = "ABCDyyyyyyyyyyyyyyyyyyyyyyyyWXYZ";
const MINT_A = "MintA111111111111111111111111111111111111";
const MINT_B = "MintB111111111111111111111111111111111111";
const BRIDGE_PROGRAM = "wormDTUJ6AWPNvk59vGQbDvGJmqbDTdgWgAqcLBCgUb";

function amlRisk(overrides: Partial<AmlTransactionRisk> = {}): AmlTransactionRisk {
  return {
    score: 0,
    level: "low",
    sanctioned_counterparties: [],
    flagged_programs: [],
    signals: [],
    counterparties_checked: 0,
    ...overrides,
  };
}

function activity(overrides: Partial<ScamActivityLike> = {}): ScamActivityLike {
  return {
    signature: "5".repeat(88),
    status: "success",
    involvement: "SIGNER_FEE_PAYER",
    is_signer: true,
    sol_delta_lamports: "-1000000000",
    token_deltas: [],
    ...overrides,
  };
}

describe("address poisoning / lookalike spoofing", () => {
  it("identifies edge matches without treating the tracked wallet as a lookalike", () => {
    expect(looksLikeTrackedAddress(TRACKED, TRACKED).isLookalike).toBe(false);
    expect(looksLikeTrackedAddress(TRACKED, PREFIX_AND_SUFFIX).match).toBe("prefix_and_suffix");
    expect(looksLikeTrackedAddress(TRACKED, PREFIX_ONLY).match).toBe("prefix_only");
    expect(looksLikeTrackedAddress(TRACKED, SUFFIX_ONLY).match).toBe("suffix_only");
  });

  it("flags a prefix-and-suffix lookalike with a micro-SOL transfer", () => {
    const result = detectAddressPoisoning(
      TRACKED,
      [
        { address: TRACKED, transferLamports: 1 },
        { address: PREFIX_AND_SUFFIX, transferLamports: 42_000 },
      ],
      { microTransferLamports: 50_000n },
    );

    expect(result.detected).toBe(true);
    expect(result.attacks).toHaveLength(1);
    expect(result.attacks[0]).toMatchObject({
      address: PREFIX_AND_SUFFIX,
      match: "prefix_and_suffix",
      hasMicroSolTransfer: true,
      isPoisoningAttempt: true,
    });
    expect(result.signals.map((signal) => signal.code)).toContain("MICRO_SOL_LOOKALIKE_TRANSFER");
  });

  it("flags an explicit zero-token transfer to a suffix-only lookalike", () => {
    const result = detectAddressPoisoning(TRACKED, [
      {
        address: SUFFIX_ONLY,
        tokenDeltas: [{ mint: MINT_A, amountDelta: "0" }],
      },
    ]);

    expect(result.detected).toBe(true);
    expect(result.attacks[0]?.hasZeroTokenTransfer).toBe(true);
    expect(result.signals.map((signal) => signal.code)).toContain("ZERO_TOKEN_LOOKALIKE_TRANSFER");
  });

  it("keeps an edge-only match as a candidate when transfer evidence is absent", () => {
    const result = detectAddressPoisoning(TRACKED, [
      { address: PREFIX_ONLY },
      { address: PREFIX_ONLY, transferLamports: 50_001 },
    ]);

    expect(result.detected).toBe(false);
    expect(result.candidates).toHaveLength(1);
    expect(result.attacks).toHaveLength(0);
  });

  it("does not flag ordinary value transfers to a lookalike above the dust threshold", () => {
    const result = detectAddressPoisoning(TRACKED, [
      { address: PREFIX_AND_SUFFIX, transferLamports: 1_000_000_000 },
    ]);

    expect(result.detected).toBe(false);
    expect(result.candidates[0]?.hasMicroSolTransfer).toBe(false);
  });
});

describe("spam and phishing token detection", () => {
  it("detects multiple unsolicited unrecognized token mints in one transaction", () => {
    const result = detectSpamTokenActivity({
      status: "success",
      involvement: "OBSERVED_ONLY",
      is_signer: false,
      token_deltas: [
        { mint: MINT_A, amountDelta: "1", uiAmountDelta: 0.25 },
        { mint: MINT_B, amountDelta: "3", uiAmountDelta: 0.75 },
      ],
    });

    expect(result.riskLevel).toBe("PHISHING");
    expect(result.hasSpam).toBe(true);
    expect(result.unrecognizedMints).toEqual([MINT_A, MINT_B]);
    expect(result.fractionalLotMints).toEqual([MINT_A, MINT_B]);
    expect(result.signals.map((signal) => signal.code)).toContain("MULTIPLE_UNRECOGNIZED_MINTS");
  });

  it("ignores mints already known in wallet history", () => {
    const result = detectSpamTokenActivity(
      {
        is_signer: false,
        token_deltas: [{ mint: MINT_A, amountDelta: "10" }],
      },
      { knownMints: [MINT_A] },
    );

    expect(result.hasSpam).toBe(true);
    expect(result.unrecognizedMints).toEqual([]);
    expect(result.riskLevel).toBe("SUSPICIOUS");
  });

  it("promotes repeated unsolicited receipts of the same unrecognized mint", () => {
    const result = detectSpamTokenActivity([
      {
        signature: "sig-1",
        is_signer: false,
        token_deltas: [{ mint: MINT_A, amountDelta: "1" }],
      },
      {
        signature: "sig-2",
        is_signer: false,
        token_deltas: [{ mint: MINT_A, amountDelta: "1" }],
      },
    ]);

    expect(result.riskLevel).toBe("PHISHING");
    expect(result.signals.map((signal) => signal.code)).toContain("REPEATED_UNSOLICITED_MINT");
  });

  it("keeps repeated receipts of a known mint as suspicious rather than phishing", () => {
    const result = detectSpamTokenActivity(
      [
        {
          is_signer: false,
          token_deltas: [{ mint: MINT_A, amountDelta: "1" }],
        },
        {
          is_signer: false,
          token_deltas: [{ mint: MINT_A, amountDelta: "1" }],
        },
      ],
      { knownMints: [MINT_A] },
    );

    expect(result.riskLevel).toBe("SUSPICIOUS");
    expect(result.signals.map((signal) => signal.code)).not.toContain("REPEATED_UNSOLICITED_MINT");
  });

  it("reports repeated failed token/program interactions as suspicious evidence", () => {
    const failedRows: ScamActivityLike[] = [1, 2].map((index) => ({
      signature: `failed-${index}`,
      status: "failed",
      failure_program_id: "TokenProgram",
      token_deltas: [{ mint: MINT_A, amountDelta: "0" }],
    }));
    const result = detectSpamTokenActivity(failedRows);

    expect(result.riskLevel).toBe("SUSPICIOUS");
    expect(result.repeatedFailedAttempts).toBe(2);
    expect(result.signals.map((signal) => signal.code)).toContain("REPEATED_FAILED_TOKEN_ACTIVITY");
  });

  it("does not infer spam from a signed transaction with no token receipt", () => {
    expect(
      detectSpamTokenActivity({
        status: "success",
        is_signer: true,
        token_deltas: [],
      }).riskLevel,
    ).toBe("NONE");
  });
});

describe("classifyTrackingNoiseLevel precedence", () => {
  it("classifies sanctions as THREAT_SCAMMER", () => {
    const sanctioned = amlRisk({
      score: 100,
      level: "critical",
      sanctioned_counterparties: [
        {
          address: "42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi",
          list: "OFAC_SDN",
          entityName: "Test",
          program: "OFAC",
        },
      ],
    });

    expect(classifyTrackingNoiseLevel(activity({ aml: sanctioned, sol_delta_lamports: "0" }))).toBe(
      "THREAT_SCAMMER",
    );
  });

  it("classifies known cross-chain bridge interactions as BRIDGE_OR_PRIVACY", () => {
    expect(
      classifyTrackingNoiseLevel(
        activity({
          classification: "other",
          programIds: [BRIDGE_PROGRAM],
          sol_delta_lamports: "0",
        }),
      ),
    ).toBe("BRIDGE_OR_PRIVACY");
  });

  it("classifies micro inbound SOL from a non-signer as NOISE_DUST", () => {
    expect(
      classifyTrackingNoiseLevel(
        activity({
          involvement: "OBSERVED_ONLY",
          is_signer: false,
          sol_delta_lamports: "1000",
        }),
      ),
    ).toBe("NOISE_DUST");
  });

  it("classifies a zero-impact external observation as NOISE_OBSERVED", () => {
    expect(
      classifyTrackingNoiseLevel(
        activity({
          involvement: "OBSERVED_ONLY",
          is_signer: false,
          sol_delta_lamports: "0",
        }),
      ),
    ).toBe("NOISE_OBSERVED");
  });

  it("keeps a normal signed movement as HIGH_SIGNAL", () => {
    expect(classifyTrackingNoiseLevel(activity())).toBe("HIGH_SIGNAL");
  });
});

describe("tracking alert preferences", () => {
  it("hides observed-only and dust rows by default", () => {
    expect(
      shouldDeliverTrackingActivity(
        activity({
          involvement: "OBSERVED_ONLY",
          is_signer: false,
          sol_delta_lamports: "0",
        }),
        "NOISE_OBSERVED",
      ),
    ).toBe(false);
    expect(
      shouldDeliverTrackingActivity(activity({ sol_delta_lamports: "1000" }), "NOISE_DUST"),
    ).toBe(false);
  });

  it("allows noise when the corresponding preference is disabled", () => {
    expect(
      shouldDeliverTrackingActivity(activity(), "NOISE_OBSERVED", {
        ...DEFAULT_TRACKING_ALERT_PREFERENCES,
        hideObservedOnly: false,
      }),
    ).toBe(true);
    expect(
      shouldDeliverTrackingActivity(activity(), "NOISE_DUST", {
        ...DEFAULT_TRACKING_ALERT_PREFERENCES,
        hideMicroDust: false,
      }),
    ).toBe(true);
  });

  it("always prioritizes a verified threat when AML threat alerts are enabled", () => {
    expect(
      shouldDeliverTrackingActivity(activity({ sol_delta_lamports: "0" }), "THREAT_SCAMMER"),
    ).toBe(true);
    expect(
      shouldDeliverTrackingActivity(activity({ sol_delta_lamports: "0" }), "THREAT_SCAMMER", {
        ...DEFAULT_TRACKING_ALERT_PREFERENCES,
        hideMicroDust: true,
        hideObservedOnly: true,
        alertOnAmlThreat: false,
      }),
    ).toBe(false);
  });

  it("applies minSolThreshold only when a measured SOL movement is below it", () => {
    expect(
      shouldDeliverTrackingActivity(activity({ sol_delta_lamports: "-5000" }), "HIGH_SIGNAL", {
        ...DEFAULT_TRACKING_ALERT_PREFERENCES,
        minSolThreshold: 0.01,
      }),
    ).toBe(false);
    expect(
      shouldDeliverTrackingActivity(activity({ sol_delta_lamports: "-100000000" }), "HIGH_SIGNAL", {
        ...DEFAULT_TRACKING_ALERT_PREFERENCES,
        minSolThreshold: 0.01,
      }),
    ).toBe(true);
  });

  it("does not suppress bridge/privacy activity by the SOL threshold", () => {
    expect(
      shouldDeliverTrackingActivity(activity({ sol_delta_lamports: "0" }), "BRIDGE_OR_PRIVACY", {
        ...DEFAULT_TRACKING_ALERT_PREFERENCES,
        minSolThreshold: 10,
      }),
    ).toBe(true);
  });

  it("never suppresses verified DEX swaps regardless of threshold or noise flags", () => {
    expect(
      shouldDeliverTrackingActivity(
        activity({ classification: "swap", sol_delta_lamports: "0" }),
        "HIGH_SIGNAL",
        {
          ...DEFAULT_TRACKING_ALERT_PREFERENCES,
          minSolThreshold: 100,
          hideMicroDust: true,
          hideObservedOnly: true,
        },
      ),
    ).toBe(true);
  });

  it("filters a mixed batch while retaining threat priority", () => {
    const rows = [
      activity({
        id: "threat",
        aml: amlRisk({
          score: 100,
          level: "critical",
          sanctioned_counterparties: [
            {
              address: "42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi",
              list: "OFAC_SDN",
              entityName: "Test",
              program: "OFAC",
            },
          ],
        }),
      }),
      activity({
        id: "observed",
        involvement: "OBSERVED_ONLY",
        is_signer: false,
        sol_delta_lamports: "0",
      }),
      activity({ id: "signal" }),
    ];
    const result = filterTrackingActivities(rows);

    expect(result.deliver.map((row) => row.id)).toEqual(["threat", "signal"]);
    expect(result.suppressed.map((entry) => entry.level)).toEqual(["NOISE_OBSERVED"]);
    expect(result.counts.THREAT_SCAMMER).toBe(1);
  });
});
