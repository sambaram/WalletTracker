import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  CADELYT_BILLING_ADDRESS,
  EXPIRY_GRACE_MS,
  extractNativeSolTransfer,
  findNativeSolTransferTo,
  isRetryablePaymentStatus,
  isValidSolanaSignature,
  verifySolanaPayment,
  type InvoiceDetails,
} from "./solana-payment.server";
import type { RawTransaction, RpcConfig } from "./solana-rpc.server";
import { MAINNET_BETA_GENESIS_HASH, resetMainnetRpcCache } from "./solana-rpc.server";

const mockRpcConfig: RpcConfig = {
  url: "https://solana-mainnet.mock.local",
  host: "solana-mainnet.mock.local",
  timeoutMs: 5000,
};

const SENDER = "SenderAddress1111111111111111111111111111111";
const ATTACKER = "Attackr1111111111111111111111111111111111111"; // 44 chars = valid base58 address

const sampleInvoice: InvoiceDetails = {
  id: "inv-123",
  userId: "user-456",
  planId: "pro",
  amountLamports: 100_000_000n, // 0.1 SOL
  recipientAddress: CADELYT_BILLING_ADDRESS,
  expiresAt: new Date(1700003600 * 1000), // blockTime 1700003600
  network: "mainnet-beta",
  status: "pending",
  createdAt: new Date(1700000000 * 1000),
};

const validSig =
  "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc";

/**
 * Mock JSON-RPC transport.
 *
 * `getGenesisHash` is answered with the pinned mainnet-beta hash because the
 * verifier now refuses to trust any endpoint it cannot prove is mainnet-beta.
 * Every other method returns `responseObj`, so each test still controls the
 * `getTransaction` payload exactly as before.
 */
function buildMockRpcFetch(responseObj: unknown, options: { genesis?: string } = {}): typeof fetch {
  const genesis = options.genesis ?? MAINNET_BETA_GENESIS_HASH;
  return vi.fn(async (_input: unknown, init?: { body?: string }) => {
    let method = "";
    try {
      method = JSON.parse(String(init?.body ?? "{}")).method ?? "";
    } catch {
      method = "";
    }
    const result = method === "getGenesisHash" ? genesis : responseObj;
    return {
      ok: true,
      status: 200,
      json: async () => ({ jsonrpc: "2.0", id: 1, result }),
    } as unknown as Response;
  }) as unknown as typeof fetch;
}

/**
 * Wraps an arbitrary transport so `getGenesisHash` is answered with the mainnet
 * hash. Used by the cases that need custom failure injection (throw, 429,
 * malformed body) for `getTransaction` only.
 */
function withMainnetGenesis(inner: typeof fetch): typeof fetch {
  return vi.fn(async (input: unknown, init?: { body?: string }) => {
    let method = "";
    try {
      method = JSON.parse(String(init?.body ?? "{}")).method ?? "";
    } catch {
      method = "";
    }
    if (method === "getGenesisHash") {
      return {
        ok: true,
        status: 200,
        json: async () => ({ jsonrpc: "2.0", id: 1, result: MAINNET_BETA_GENESIS_HASH }),
      } as unknown as Response;
    }
    return inner(input as never, init as never);
  }) as unknown as typeof fetch;
}

/**
 * Counts `getTransaction` calls recorded by a vi.fn() transport.
 *
 * The cluster check now issues `getGenesisHash` first, so "no network call at
 * all" is no longer the right assertion — what matters is that no *transaction*
 * evidence was fetched.
 */
function getTransactionCalls(fetchImpl: typeof fetch): number {
  const calls = (fetchImpl as unknown as { mock?: { calls: unknown[][] } }).mock?.calls ?? [];
  return calls.filter((call) => {
    try {
      return (
        JSON.parse(String((call[1] as { body?: string } | undefined)?.body ?? "{}")).method ===
        "getTransaction"
      );
    } catch {
      return false;
    }
  }).length;
}

/** A parsed `system::transfer` instruction as returned by jsonParsed encoding. */
function systemTransfer(destination: string, lamports: number, source = SENDER) {
  return {
    program: "system",
    programId: "11111111111111111111111111111111",
    parsed: { type: "transfer", info: { destination, lamports, source } },
    stackHeight: null,
  };
}

/** A real SPL-token instruction: parses fine but is not a native SOL transfer. */
function otherInstruction() {
  return {
    program: "spl-token",
    programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    parsed: { type: "transfer", info: { destination: CADELYT_BILLING_ADDRESS, amount: "1" } },
    stackHeight: null,
  };
}

type TxOverrides = {
  slot?: number;
  blockTime?: number | null;
  version?: string | number;
  accountKeys?: (string | { pubkey: string })[];
  instructions?: unknown[];
  loadedAddresses?: { writable?: string[]; readonly?: string[] };
  preBalances?: number[] | null;
  postBalances?: number[] | null;
  err?: unknown;
  meta?: Record<string, unknown> | null;
};

/**
 * Builds a transaction that genuinely contains a qualifying native-SOL transfer
 * of `amount` lamports from SENDER to `destination`.
 *
 * NOTE: the previous fixture for the "valid payment" test contained
 * `instructions: []`, i.e. no transfer at all — it passed only because the old
 * verifier trusted a net balance delta. That is exactly the gap this suite now
 * pins down.
 */
function buildTx(
  overrides: TxOverrides = {},
  destination = CADELYT_BILLING_ADDRESS,
  amount = 100_000_000,
): RawTransaction {
  const accountKeys = overrides.accountKeys ?? [SENDER, destination];
  const base: RawTransaction = {
    slot: overrides.slot ?? 100_000,
    blockTime: overrides.blockTime === undefined ? 1_700_001_000 : overrides.blockTime,
    transaction: {
      message: {
        accountKeys,
        instructions: overrides.instructions ?? [systemTransfer(destination, amount)],
        recentBlockhash: "mockhash",
        ...(overrides.loadedAddresses ? { loadedAddresses: overrides.loadedAddresses } : {}),
      },
      signatures: [validSig],
    },
    meta: {
      err: overrides.err ?? null,
      preBalances:
        overrides.preBalances === undefined ? [500_000_000, 10_000_000] : overrides.preBalances,
      postBalances:
        overrides.postBalances === undefined
          ? [500_000_000 - amount - 5_000, 10_000_000 + amount]
          : overrides.postBalances,
      preTokenBalances: [],
      postTokenBalances: [],
    },
  };
  if (overrides.version !== undefined) base.version = overrides.version;
  if (overrides.meta !== undefined) {
    base.meta = overrides.meta as RawTransaction["meta"];
  }
  return base;
}

describe("solana-payment.server", () => {
  describe("isValidSolanaSignature", () => {
    it("accepts base58 signatures of valid length", () => {
      expect(isValidSolanaSignature(validSig)).toBe(true);
    });

    it("rejects non-base58 or malformed strings", () => {
      expect(isValidSolanaSignature("")).toBe(false);
      expect(isValidSolanaSignature("not-a-sig")).toBe(false);
      expect(isValidSolanaSignature("0OIl")).toBe(false); // invalid base58 chars
    });
  });

  describe("extractNativeSolTransfer", () => {
    it("calculates positive balance difference for recipient", () => {
      const mockTx: RawTransaction = {
        slot: 12345,
        transaction: {
          message: {
            accountKeys: ["SenderAddress1111111111111111111111111111111", CADELYT_BILLING_ADDRESS],
            instructions: [],
            recentBlockhash: "mockhash",
          },
          signatures: [validSig],
        },
        meta: {
          preBalances: [500_000_000, 10_000_000],
          postBalances: [399_995_000, 110_000_000], // net +100,000,000 to recipient
          err: null,
        },
      };

      const result = extractNativeSolTransfer(mockTx, CADELYT_BILLING_ADDRESS);
      expect(result.amountLamports).toBe(100_000_000n);
      expect(result.sender).toBe("SenderAddress1111111111111111111111111111111");
    });

    it("returns 0 if recipient is not in accountKeys", () => {
      const mockTx: RawTransaction = {
        slot: 12345,
        transaction: {
          message: {
            accountKeys: ["SenderAddress1111111111111111111111111111111"],
            instructions: [],
            recentBlockhash: "mockhash",
          },
          signatures: [validSig],
        },
        meta: {
          preBalances: [500_000_000],
          postBalances: [499_995_000],
          err: null,
        },
      };

      const result = extractNativeSolTransfer(mockTx, CADELYT_BILLING_ADDRESS);
      expect(result.amountLamports).toBe(0n);
    });
  });

  describe("verifySolanaPayment", () => {
    // The verifier memoises a confirmed mainnet verdict per RPC URL. Clear it so
    // each case independently exercises the cluster check.
    beforeEach(() => {
      resetMainnetRpcCache();
    });

    it("verifies a genuine native-SOL transfer matching the invoice", async () => {
      const fetchImpl = buildMockRpcFetch(buildTx());
      const res = await verifySolanaPayment(mockRpcConfig, sampleInvoice, validSig, fetchImpl);

      expect(res.status).toBe("verified");
      expect(res.retryable).toBe(false);
      expect(res.amountPaidLamports).toBe(100_000_000n);
      expect(res.recipientAddress).toBe(CADELYT_BILLING_ADDRESS);
      // Sender comes from the parsed instruction, not from accountKeys[0].
      expect(res.senderAddress).toBe(SENDER);
    });

    it("rejects a matching balance delta when there is no transfer instruction", async () => {
      // Regression: this exact shape (the old "valid payment" fixture) was
      // accepted because the verifier trusted the delta alone.
      const tx = buildTx({ instructions: [] });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("wrong_recipient");
    });

    it("rejects an unrelated deposit even though the recipient balance rose by the invoice amount", async () => {
      const tx = buildTx({ instructions: [systemTransfer(ATTACKER, 100_000_000)] });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("wrong_recipient");
    });

    it("rejects multiple transfers whose combined amount matches the invoice", async () => {
      const tx = buildTx({
        instructions: [
          systemTransfer(CADELYT_BILLING_ADDRESS, 50_000_000),
          systemTransfer(CADELYT_BILLING_ADDRESS, 50_000_000),
        ],
        postBalances: [400_000_000, 110_000_000],
      });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("ambiguous_transfer");
    });

    it("accepts one qualifying transfer when unrelated transfers are also present", async () => {
      const tx = buildTx({
        instructions: [
          systemTransfer(ATTACKER, 1_000),
          systemTransfer(CADELYT_BILLING_ADDRESS, 100_000_000),
          otherInstruction(),
        ],
      });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("verified");
      expect(res.amountPaidLamports).toBe(100_000_000n);
    });

    it("rejects an SPL-token transfer to the treasury as proof of payment (asset spoofing)", async () => {
      // The transaction contains only an SPL-token instruction that mentions
      // the treasury, while the balance delta still looks like +100M lamports.
      // Token movement is not native SOL payment; attribution must fail closed.
      const tx = buildTx({ instructions: [otherInstruction()] });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );

      expect(res.status).toBe("wrong_recipient");
      expect(res.amountPaidLamports).toBeUndefined();
    });

    it("rejects a transfer to an address other than the invoice recipient", async () => {
      const tx = buildTx({}, ATTACKER);
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("wrong_recipient");
    });

    it("rejects a transfer that predates the invoice", async () => {
      const tx = buildTx({ blockTime: 1_600_000_000 });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("invoice_mismatch");
    });

    it("accepts a transaction inside the documented expiry grace window", async () => {
      const tx = buildTx({
        blockTime:
          Math.floor(sampleInvoice.expiresAt.getTime() / 1000) + EXPIRY_GRACE_MS / 1000 - 1,
      });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("verified");
    });

    it("rejects an already used signature (replay protection)", async () => {
      const checkReplay = vi.fn().mockResolvedValue(true);
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        withMainnetGenesis(vi.fn()),
        checkReplay,
      );

      expect(res.status).toBe("already_used");
      expect(checkReplay).toHaveBeenCalledWith(validSig);
    });

    // REGRESSION (BILLING-12): a failing replay-ledger lookup must not be read
    // as "signature is unused". Before the fix, the DB adapter returned `false`
    // on error and verification proceeded as if the ledger were provably clean.
    it("fails closed when the replay ledger lookup throws", async () => {
      const fetchImpl = buildMockRpcFetch(null);
      const ledgerError = vi.fn().mockRejectedValue(new Error("Signature ledger lookup failed"));

      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        withMainnetGenesis(fetchImpl as unknown as typeof fetch),
        ledgerError,
      );

      expect(res.status).toBe("inconclusive");
      expect(res.retryable).toBe(true);
      // Fail closed: no getTransaction call may be made against a ledger we cannot read.
      expect(getTransactionCalls(fetchImpl as unknown as typeof fetch)).toBe(0);
    });

    it("handles transaction not found (unconfirmed / dropped)", async () => {
      const fetchImpl = buildMockRpcFetch(null);
      const res = await verifySolanaPayment(mockRpcConfig, sampleInvoice, validSig, fetchImpl);

      expect(res.status).toBe("not_found");
      expect(res.retryable).toBe(true);
    });

    it("rejects failed on-chain transactions", async () => {
      const mockTx: RawTransaction = {
        slot: 100000,
        blockTime: 1700001000,
        transaction: {
          message: {
            accountKeys: ["SenderAddress1111111111111111111111111111111", CADELYT_BILLING_ADDRESS],
            instructions: [],
            recentBlockhash: "mockhash",
          },
          signatures: [validSig],
        },
        meta: {
          preBalances: [500_000_000, 10_000_000],
          postBalances: [499_995_000, 10_000_000],
          err: { InstructionError: [0, "Custom"] },
        },
      };

      const fetchImpl = buildMockRpcFetch(mockTx);
      const res = await verifySolanaPayment(mockRpcConfig, sampleInvoice, validSig, fetchImpl);

      expect(res.status).toBe("failed_on_chain");
    });

    it("rejects a transfer that sent less than the required amount", async () => {
      const tx = buildTx({}, CADELYT_BILLING_ADDRESS, 50_000_000);
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );

      expect(res.status).toBe("insufficient_amount");
      expect(res.amountPaidLamports).toBe(50_000_000n);
    });

    it("accepts a deliberate overpayment", async () => {
      const tx = buildTx({}, CADELYT_BILLING_ADDRESS, 120_000_000);
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("verified");
      expect(res.amountPaidLamports).toBe(120_000_000n);
    });

    it("fails closed on an unsupported transaction version", async () => {
      const tx = buildTx({ version: 1 });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("unsupported_transaction");
    });

    it("accepts explicit legacy transactions", async () => {
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(buildTx({ version: "legacy" })),
      );
      expect(res.status).toBe("verified");
    });

    it("accepts a v0 transaction that uses no lookup tables", async () => {
      // Only the non-privilege-escalating v0 shape (full accountKeys, no
      // lookup-table accounts) is accepted; see the lookup-table test below.
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(buildTx({ version: 0 })),
      );
      expect(res.status).toBe("verified");
    });

    it("fails closed when accounts come from a lookup table", async () => {
      const tx = buildTx({ loadedAddresses: { writable: [ATTACKER] } });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("unsupported_transaction");
    });

    it("fails closed on compiled (non-JSONParsed) instructions", async () => {
      const tx = buildTx({
        instructions: [
          { programId: "11111111111111111111111111111111", accounts: [0, 1], data: "3Bxs4" },
        ],
      });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("malformed_transaction");
    });

    it("fails closed when balance arrays are missing", async () => {
      const tx = buildTx({ preBalances: null, postBalances: null });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("malformed_transaction");
    });

    it("fails closed when pre/post balance arrays are inconsistent", async () => {
      const tx = buildTx({ preBalances: [500_000_000, 10_000_000], postBalances: [399_995_000] });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("malformed_transaction");
    });

    it("fails closed when the recipient is not an indexed account", async () => {
      const tx = buildTx({ accountKeys: [SENDER, ATTACKER] });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("malformed_transaction");
    });

    it("does not accept when the recipient balance did not actually move", async () => {
      // Instruction claims 100M but the recipient balance is unchanged: the
      // delta cannot be attributed to that transfer.
      const tx = buildTx({ postBalances: [399_995_000, 10_000_000] });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("inconclusive");
      expect(res.retryable).toBe(true);
    });

    it("fails closed on a non-integer transfer amount", async () => {
      const tx = buildTx({
        instructions: [
          {
            program: "system",
            parsed: {
              type: "transfer",
              info: {
                destination: CADELYT_BILLING_ADDRESS,
                lamports: "100000000.5",
                source: SENDER,
              },
            },
          },
        ],
      });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("malformed_transaction");
    });

    it("fails closed when the transaction metadata is missing", async () => {
      const tx = buildTx();
      delete tx.meta;
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );
      expect(res.status).toBe("inconclusive");
    });

    it("fails closed when the err field is absent (success cannot be proven)", async () => {
      // `meta` exists but does not prove execution succeeded. A missing `err`
      // is not the same as `err === null`; hold the payment as retryable.
      const tx = buildTx({
        meta: {
          preBalances: [500_000_000, 10_000_000],
          postBalances: [399_995_000, 110_000_000],
          preTokenBalances: [],
          postTokenBalances: [],
        },
      });
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(tx),
      );

      expect(res.status).toBe("inconclusive");
      expect(res.retryable).toBe(true);
    });

    it("fails closed when blockTime is null (timing cannot be proven)", async () => {
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        buildMockRpcFetch(buildTx({ blockTime: null })),
      );
      expect(res.status).toBe("inconclusive");
    });

    it("rejects expired transactions", async () => {
      const mockTx: RawTransaction = {
        slot: 100000,
        blockTime: 1700010000, // beyond invoice expiresAt + 5m skew
        transaction: {
          message: {
            accountKeys: ["SenderAddress1111111111111111111111111111111", CADELYT_BILLING_ADDRESS],
            instructions: [],
            recentBlockhash: "mockhash",
          },
          signatures: [validSig],
        },
        meta: {
          preBalances: [500_000_000, 10_000_000],
          postBalances: [399_995_000, 110_000_000],
          err: null,
        },
      };

      const fetchImpl = buildMockRpcFetch(mockTx);
      const res = await verifySolanaPayment(mockRpcConfig, sampleInvoice, validSig, fetchImpl);

      expect(res.status).toBe("expired");
    });

    it("returns a retryable inconclusive state when the trusted RPC is unreachable", async () => {
      const fetchImpl = vi.fn().mockRejectedValue(new TypeError("network down"));
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        withMainnetGenesis(fetchImpl as unknown as typeof fetch),
      );
      expect(res.status).toBe("inconclusive");
      expect(res.retryable).toBe(true);
    });

    it("returns a retryable inconclusive state when the RPC rate limits us", async () => {
      const fetchImpl = vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        json: async () => ({}),
      } as unknown as Response);
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        withMainnetGenesis(fetchImpl as unknown as typeof fetch),
      );
      expect(res.status).toBe("inconclusive");
      expect(res.retryable).toBe(true);
    });

    // REGRESSION (FIN-01): the invoice `network` column is server-written, so it
    // only records intent. The evidence comes from the configured endpoint. A
    // devnet/testnet RPC can serve an identical treasury transfer, so the
    // verifier must refuse any endpoint it cannot prove is mainnet-beta.
    it("rejects a payment when the RPC endpoint is not mainnet-beta", async () => {
      const devnetGenesis = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"; // devnet
      const fetchImpl = buildMockRpcFetch(buildTx(), { genesis: devnetGenesis });

      const res = await verifySolanaPayment(mockRpcConfig, sampleInvoice, validSig, fetchImpl);

      expect(res.status).toBe("unsupported_network");
      // A wrong cluster is a configuration defect, not a transient failure.
      expect(res.retryable).toBe(false);
      expect(getTransactionCalls(fetchImpl)).toBe(0);
    });

    it("does not settle on a devnet transfer even when every other check would pass", async () => {
      // The transaction itself is perfect: right treasury, right amount, success,
      // finalized, in the grace window. Only the endpoint is wrong.
      const fetchImpl = buildMockRpcFetch(buildTx(), {
        genesis: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
      });
      const res = await verifySolanaPayment(mockRpcConfig, sampleInvoice, validSig, fetchImpl);
      expect(res.status).not.toBe("verified");
    });

    it("fails closed but retryably when the cluster cannot be proven", async () => {
      // Only getGenesisHash fails; the endpoint may come back later.
      const fetchImpl = vi.fn(async (_input: unknown, init?: { body?: string }) => {
        const method = JSON.parse(String(init?.body ?? "{}")).method;
        if (method === "getGenesisHash") throw new TypeError("cluster unreachable");
        return {
          ok: true,
          status: 200,
          json: async () => ({ jsonrpc: "2.0", id: 1, result: buildTx() }),
        } as unknown as Response;
      }) as unknown as typeof fetch;

      const res = await verifySolanaPayment(mockRpcConfig, sampleInvoice, validSig, fetchImpl);
      // Cannot prove the cluster yet -> inconclusive (retryable), never accepted.
      expect(res.status).toBe("inconclusive");
      expect(res.retryable).toBe(true);
    });

    it("fails closed (not retryable) on a malformed RPC payload", async () => {
      const fetchImpl = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ jsonrpc: "2.0", id: 1, result: { slot: "not-a-number" } }),
      } as unknown as Response);
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        withMainnetGenesis(fetchImpl as unknown as typeof fetch),
      );
      expect(res.status).toBe("malformed_transaction");
      expect(res.retryable).toBe(false);
    });

    it("rejects a forged invoice recipient before contacting the RPC", async () => {
      const fetchImpl = vi.fn();
      const res = await verifySolanaPayment(
        mockRpcConfig,
        { ...sampleInvoice, recipientAddress: "not-a-real-address" },
        validSig,
        fetchImpl as unknown as typeof fetch,
      );
      expect(res.status).toBe("invoice_mismatch");
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it("rejects a forged non-positive invoice amount", async () => {
      const res = await verifySolanaPayment(
        mockRpcConfig,
        { ...sampleInvoice, amountLamports: 0n },
        validSig,
        vi.fn() as unknown as typeof fetch,
      );
      expect(res.status).toBe("invoice_mismatch");
    });

    it("rejects an invoice issued for another network", async () => {
      const res = await verifySolanaPayment(
        mockRpcConfig,
        { ...sampleInvoice, network: "devnet" },
        validSig,
        vi.fn() as unknown as typeof fetch,
      );
      expect(res.status).toBe("unsupported_network");
    });

    it("rejects an invoice that is not pending (no double entitlement)", async () => {
      for (const status of ["paid", "expired", "failed"] as const) {
        const res = await verifySolanaPayment(
          mockRpcConfig,
          { ...sampleInvoice, status },
          validSig,
          vi.fn() as unknown as typeof fetch,
        );
        expect(res.status).toBe("invoice_not_payable");
      }
    });

    it("rejects a malformed signature with a distinct status", async () => {
      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        "not-a-signature",
        vi.fn() as unknown as typeof fetch,
      );
      expect(res.status).toBe("invalid_signature");
    });

    it("marks only propagation/infrastructure outcomes as retryable", () => {
      expect(isRetryablePaymentStatus("not_found")).toBe(true);
      expect(isRetryablePaymentStatus("inconclusive")).toBe(true);
      expect(isRetryablePaymentStatus("verified")).toBe(false);
      expect(isRetryablePaymentStatus("failed_on_chain")).toBe(false);
      expect(isRetryablePaymentStatus("already_used")).toBe(false);
      expect(isRetryablePaymentStatus("ambiguous_transfer")).toBe(false);
      expect(isRetryablePaymentStatus("insufficient_amount")).toBe(false);
    });
    it("enforces finalized commitment for robust on-chain settlement", async () => {
      const fetchSpy = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          jsonrpc: "2.0",
          id: 1,
          result: buildTx(),
        }),
      } as unknown as Response);

      const res = await verifySolanaPayment(
        mockRpcConfig,
        sampleInvoice,
        validSig,
        withMainnetGenesis(fetchSpy as unknown as typeof fetch),
      );
      expect(res.status).toBe("verified");
      // The cluster check is also a call, so locate the getTransaction request.
      const txCall = (fetchSpy.mock.calls as unknown[][]).find((c) => {
        try {
          return (
            JSON.parse(String((c[1] as { body?: string } | undefined)?.body)).method ===
            "getTransaction"
          );
        } catch {
          return false;
        }
      });
      expect(txCall).toBeDefined();
      const body = JSON.parse(String((txCall?.[1] as { body?: string } | undefined)?.body)) as {
        params: unknown[];
      };
      const rpcOptions = body.params[1] as { commitment?: string };
      expect(rpcOptions.commitment).toBe("finalized");
    });
  });

  describe("findNativeSolTransferTo", () => {
    it("returns ok with instruction index, source and exact integer amount", () => {
      const finding = findNativeSolTransferTo(
        buildTx({
          instructions: [otherInstruction(), systemTransfer(CADELYT_BILLING_ADDRESS, 7_500)],
        }),
        CADELYT_BILLING_ADDRESS,
      );
      expect(finding.kind).toBe("ok");
      if (finding.kind !== "ok") throw new Error("unreachable");
      expect(finding.instructionIndex).toBe(1);
      expect(finding.source).toBe(SENDER);
      expect(finding.destination).toBe(CADELYT_BILLING_ADDRESS);
      expect(finding.amountLamports).toBe(7_500n);
    });

    it("reports none when the message has no instructions at all", () => {
      expect(
        findNativeSolTransferTo(buildTx({ instructions: [] }), CADELYT_BILLING_ADDRESS).kind,
      ).toBe("none");
    });

    it("ignores non-system programs that merely mention the recipient", () => {
      const finding = findNativeSolTransferTo(
        buildTx({ instructions: [otherInstruction()] }),
        CADELYT_BILLING_ADDRESS,
      );
      expect(finding.kind).toBe("none");
    });
  });
});

describe("USDC settlement verification", () => {
  const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const USDC_RECIPIENT = "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw";
  const SOURCE_ATA = ATTACKER;

  const usdcInvoice: InvoiceDetails = {
    id: "inv-usdc",
    userId: "user-456",
    planId: "lifetime",
    amountLamports: 49_000_000n, // 49 USDC (6 decimals)
    recipientAddress: USDC_RECIPIENT,
    treasuryAddress: CADELYT_BILLING_ADDRESS,
    asset: "usdc",
    expiresAt: new Date(1700003600 * 1000),
    network: "mainnet-beta",
    status: "pending",
    createdAt: new Date(1700000000 * 1000),
  };

  function transferInstruction(
    overrides: {
      type?: string;
      mint?: string;
      destination?: string;
      amount?: string;
    } = {},
  ) {
    return {
      program: "spl-token",
      programId: TOKEN_PROGRAM,
      parsed: {
        type: overrides.type ?? "transferChecked",
        info: {
          source: SOURCE_ATA,
          mint: overrides.mint ?? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
          destination: overrides.destination ?? USDC_RECIPIENT,
          authority: SENDER,
          tokenAmount: {
            amount: overrides.amount ?? "49000000",
            decimals: 6,
            uiAmount: 49,
            uiAmountString: "49",
          },
        },
      },
      stackHeight: null,
    };
  }

  function buildUsdcTx(
    options: {
      instruction?: ReturnType<typeof transferInstruction>;
      owner?: string;
      preAmount?: string;
      postAmount?: string;
    } = {},
  ) {
    return {
      slot: 100_000,
      blockTime: 1_700_001_000,
      version: "legacy",
      transaction: {
        message: {
          accountKeys: [
            SENDER,
            SOURCE_ATA,
            USDC_RECIPIENT,
            "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
            TOKEN_PROGRAM,
            CADELYT_BILLING_ADDRESS,
          ],
          instructions: [options.instruction ?? transferInstruction()],
          recentBlockhash: "mockhash",
        },
        signatures: [validSig],
      },
      meta: {
        err: null,
        fee: 5000,
        preBalances: [1_000_000_000, 0, 0, 0, 0, 0],
        postBalances: [999_995_000, 0, 0, 0, 0, 0],
        preTokenBalances: [
          {
            accountIndex: 2,
            mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
            owner: options.owner ?? CADELYT_BILLING_ADDRESS,
            uiTokenAmount: {
              amount: options.preAmount ?? "0",
              decimals: 6,
              uiAmount: 0,
              uiAmountString: "0",
            },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 2,
            mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
            owner: options.owner ?? CADELYT_BILLING_ADDRESS,
            uiTokenAmount: {
              amount: options.postAmount ?? "49000000",
              decimals: 6,
              uiAmount: 49,
              uiAmountString: "49",
            },
          },
        ],
        innerInstructions: [],
      },
    };
  }

  it("verifies a USDC transferChecked to the treasury token account", async () => {
    const fetchImpl = buildMockRpcFetch(buildUsdcTx());
    const res = await verifySolanaPayment(mockRpcConfig, usdcInvoice, validSig, fetchImpl);
    expect(res.status).toBe("verified");
    expect(res.asset).toBe("usdc");
    expect(res.amountPaidLamports).toBe(49_000_000n);
    expect(res.recipientAddress).toBe(USDC_RECIPIENT);
  });

  it("rejects a token account not owned by the treasury", async () => {
    const fetchImpl = buildMockRpcFetch(buildUsdcTx({ owner: ATTACKER }));
    const res = await verifySolanaPayment(mockRpcConfig, usdcInvoice, validSig, fetchImpl);
    expect(res.status).toBe("wrong_recipient");
  });

  it("rejects a non-USDC mint", async () => {
    const fetchImpl = buildMockRpcFetch(
      buildUsdcTx({
        instruction: transferInstruction({
          mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
        }),
      }),
    );
    const res = await verifySolanaPayment(mockRpcConfig, usdcInvoice, validSig, fetchImpl);
    expect(res.status).toBe("wrong_asset");
  });

  it("rejects a plain transfer without transferChecked evidence", async () => {
    const fetchImpl = buildMockRpcFetch(
      buildUsdcTx({ instruction: transferInstruction({ type: "transfer" }) }),
    );
    const res = await verifySolanaPayment(mockRpcConfig, usdcInvoice, validSig, fetchImpl);
    expect(res.status).toBe("wrong_recipient");
  });

  it("rejects an underpaid USDC transfer", async () => {
    const fetchImpl = buildMockRpcFetch(
      buildUsdcTx({
        instruction: transferInstruction({ amount: "1000000" }),
        postAmount: "1000000",
      }),
    );
    const res = await verifySolanaPayment(mockRpcConfig, usdcInvoice, validSig, fetchImpl);
    expect(res.status).toBe("insufficient_amount");
  });

  it("refuses a USDC invoice without a provable treasury owner", async () => {
    const fetchImpl = buildMockRpcFetch(buildUsdcTx());
    const res = await verifySolanaPayment(
      mockRpcConfig,
      { ...usdcInvoice, treasuryAddress: null },
      validSig,
      fetchImpl,
    );
    expect(res.status).toBe("invoice_mismatch");
  });
});
