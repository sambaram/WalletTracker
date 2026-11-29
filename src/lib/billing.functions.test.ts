import { describe, it, expect, vi } from "vitest";
import {
  createSupabaseBillingDb,
  executeCreateInvoice,
  executeSubmitPaymentSignature,
  computePlanLamports,
  getValidatedBillingAddress,
  evaluateUserEntitlement,
  type BillingActionDb,
} from "./billing.functions";
import { BILLING_SQLSTATE, type SettlementClient } from "./billing-settlement.server";
import { CADELYT_BILLING_ADDRESS, type InvoiceDetails } from "./solana-payment.server";
import type { RawTransaction, RpcConfig } from "./solana-rpc.server";
import { MAINNET_BETA_GENESIS_HASH } from "./solana-rpc.server";

const VALID_TREASURY = CADELYT_BILLING_ADDRESS;
const MOCK_RPC_CONFIG: RpcConfig = {
  url: "https://solana-mainnet.mock.local",
  host: "solana-mainnet.mock.local",
  timeoutMs: 5000,
};

const SENDER = "SenderAddress1111111111111111111111111111111";
const VALID_SIG =
  "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc";

function systemTransfer(destination: string, lamports: number, source = SENDER) {
  return {
    program: "system",
    programId: "11111111111111111111111111111111",
    parsed: { type: "transfer", info: { destination, lamports, source } },
    stackHeight: null,
  };
}

function buildMockRpcFetch(
  overrides: {
    err?: unknown;
    recipient?: string;
    amount?: number;
    sig?: string;
    blockTime?: number;
    preBalances?: number[];
    postBalances?: number[];
  } = {},
): typeof fetch {
  const recipient = overrides.recipient ?? VALID_TREASURY;
  const amount = overrides.amount ?? 50_000_000;
  const sig = overrides.sig ?? VALID_SIG;
  const preBalances = overrides.preBalances ?? [500_000_000, 10_000_000];
  const postBalances = overrides.postBalances ?? [500_000_000 - amount - 5000, 10_000_000 + amount];

  const tx: RawTransaction = {
    slot: 100_000,
    blockTime: overrides.blockTime ?? 1_700_001_000,
    version: "legacy",
    transaction: {
      message: {
        accountKeys: [SENDER, recipient],
        instructions: [systemTransfer(recipient, amount)],
        recentBlockhash: "mockhash",
      },
      signatures: [sig],
    },
    meta: {
      err: overrides.err ?? null,
      preBalances,
      postBalances,
      preTokenBalances: [],
      postTokenBalances: [],
    },
  };

  // `getGenesisHash` must report mainnet-beta: the verifier refuses to trust an
  // endpoint it cannot prove is mainnet. Everything else returns the transaction.
  return vi.fn(async (_input: unknown, init?: { body?: string }) => {
    let method = "";
    try {
      method = JSON.parse(String(init?.body ?? "{}")).method ?? "";
    } catch {
      method = "";
    }
    const result = method === "getGenesisHash" ? MAINNET_BETA_GENESIS_HASH : tx;
    return {
      ok: true,
      status: 200,
      json: async () => ({ jsonrpc: "2.0", id: 1, result }),
    } as unknown as Response;
  }) as unknown as typeof fetch;
}

function fakeDbClient() {
  const applied = new Map<string, string>();
  const ownedSignatures = new Set<string>();

  const client: SettlementClient = {
    isSignatureReused: async (sig) => ownedSignatures.has(sig),
    invoiceAlreadySettled: async (params) => applied.get(params.invoiceId) === params.signature,
    applyInvoicePayment: async (params) => {
      if (applied.get(params.invoiceId) === params.signature) {
        return { data: "already_applied", error: null };
      }
      if (ownedSignatures.has(params.signature)) {
        return { data: null, error: { code: BILLING_SQLSTATE.SIGNATURE_REUSED } };
      }
      ownedSignatures.add(params.signature);
      applied.set(params.invoiceId, params.signature);
      return { data: "applied", error: null };
    },
  };

  return { client, applied, ownedSignatures };
}

describe("billing.functions server operations", () => {
  const mockPlan = {
    id: "pro",
    name: "Pro",
    price_cents: 999,
    wallet_limit: 25,
  };

  describe("Treasury and Lamport Computation", () => {
    it("fails closed when treasury environment variable is missing", async () => {
      const res = getValidatedBillingAddress({});
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toMatch(/treasury address is not configured/i);
      }
    });

    it("fails closed when treasury address is malformed", async () => {
      const res = getValidatedBillingAddress({ CADELYT_BILLING_ADDRESS: "invalid-not-base58" });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toMatch(/treasury address configuration is invalid/i);
      }
    });

    it("computes explicit plan lamports and rejects non-positive overrides", () => {
      const def = computePlanLamports("pro", {});
      expect(def.ok).toBe(true);
      if (def.ok) expect(def.lamports).toBe(50_000_000n);

      const custom = computePlanLamports("pro", { PILOT_PRO_LAMPORTS: "60000000" });
      expect(custom.ok).toBe(true);
      if (custom.ok) expect(custom.lamports).toBe(60_000_000n);

      const negative = computePlanLamports("pro", { PILOT_PRO_LAMPORTS: "-100" });
      expect(negative.ok).toBe(false);

      const free = computePlanLamports("free", {});
      expect(free.ok).toBe(false);
    });

    it("prices the trial and starter tiers below Pro", () => {
      const trial = computePlanLamports("trial", {});
      const starter = computePlanLamports("starter", {});
      expect(trial.ok).toBe(true);
      expect(starter.ok).toBe(true);
      if (trial.ok) expect(trial.lamports).toBe(6_000_000n);
      if (starter.ok) expect(starter.lamports).toBe(20_000_000n);

      const starterOverride = computePlanLamports("starter", { STARTER_LAMPORTS: "30000000" });
      expect(starterOverride.ok).toBe(true);
      if (starterOverride.ok) expect(starterOverride.lamports).toBe(30_000_000n);

      const trialOverride = computePlanLamports("trial", { TRIAL_LAMPORTS: "7000000" });
      expect(trialOverride.ok).toBe(true);
      if (trialOverride.ok) expect(trialOverride.lamports).toBe(7_000_000n);
    });

    it("converts the USD list price when a SOL rate is configured", () => {
      // $19 at $190/SOL = 0.1 SOL = 100,000,000 lamports
      const starter = computePlanLamports("starter", { BILLING_SOL_USD: "190" });
      expect(starter.ok).toBe(true);
      if (starter.ok) expect(starter.lamports).toBe(100_000_000n);

      // $49 at $196/SOL = 0.25 SOL
      const pro = computePlanLamports("pro", { BILLING_SOL_USD: "196" });
      expect(pro.ok).toBe(true);
      if (pro.ok) expect(pro.lamports).toBe(250_000_000n);

      // A malformed rate is ignored in favour of the pilot amount.
      const malformed = computePlanLamports("pro", { BILLING_SOL_USD: "not-a-number" });
      expect(malformed.ok).toBe(true);
      if (malformed.ok) expect(malformed.lamports).toBe(50_000_000n);

      // An explicit lamport override always wins over the rate.
      const overridden = computePlanLamports("pro", {
        BILLING_SOL_USD: "196",
        PRO_LAMPORTS: "123",
      });
      expect(overridden.ok).toBe(true);
      if (overridden.ok) expect(overridden.lamports).toBe(123n);
    });
  });

  describe("Invoice Creation Authority and Validation", () => {
    it("executeCreateInvoice fails closed if plan does not exist", async () => {
      const mockDb: BillingActionDb = {
        getPlan: vi.fn().mockResolvedValue(null),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn(),
        settlementClient: {} as SettlementClient,
      };

      const res = await executeCreateInvoice(mockDb, "user-123", "nonexistent-plan", {
        CADELYT_BILLING_ADDRESS: VALID_TREASURY,
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toBe("Plan not found");
      }
      expect(mockDb.createInvoice).not.toHaveBeenCalled();
    });

    it("executeCreateInvoice refuses if treasury address is unconfigured", async () => {
      const mockDb: BillingActionDb = {
        getPlan: vi.fn().mockResolvedValue(mockPlan),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn(),
        settlementClient: {} as SettlementClient,
      };

      const res = await executeCreateInvoice(mockDb, "user-123", "pro", {});
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toMatch(/treasury address is not configured/i);
      }
      expect(mockDb.createInvoice).not.toHaveBeenCalled();
    });

    it("executeCreateInvoice successfully creates an invoice with computed lamports and expiry", async () => {
      const mockDb: BillingActionDb = {
        getPlan: vi.fn().mockResolvedValue(mockPlan),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn().mockResolvedValue({
          id: "inv-abc-123",
          user_id: "user-123",
          plan_id: "pro",
          amount_lamports: 50_000_000n,
          recipient_address: VALID_TREASURY,
          network: "mainnet-beta",
          status: "pending",
          expires_at: new Date(Date.now() + 3600 * 1000).toISOString(),
        }),
        getInvoice: vi.fn(),
        settlementClient: {} as SettlementClient,
      };

      const res = await executeCreateInvoice(mockDb, "user-123", "pro", {
        CADELYT_BILLING_ADDRESS: VALID_TREASURY,
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.invoice.id).toBe("inv-abc-123");
        expect(res.invoice.recipient_address).toBe(VALID_TREASURY);
        expect(res.invoice.amount_lamports).toBe("50000000");
      }
    });

    it("rejects the $5 trial when the account already paid for one", async () => {
      const createInvoice = vi.fn();
      const mockDb: BillingActionDb = {
        getPlan: vi.fn().mockResolvedValue({
          id: "trial",
          name: "7-day Trial",
          price_cents: 500,
          wallet_limit: 100,
        }),
        getUserSubscription: vi.fn(),
        countPaidInvoicesForPlan: vi.fn().mockResolvedValue(1),
        createInvoice,
        getInvoice: vi.fn(),
        settlementClient: {} as SettlementClient,
      };

      const res = await executeCreateInvoice(mockDb, "user-123", "trial", {
        CADELYT_BILLING_ADDRESS: VALID_TREASURY,
      });

      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error).toMatch(/trial has already been used/i);
      expect(createInvoice).not.toHaveBeenCalled();
    });

    it("refuses plans that are not purchasable", async () => {
      const mockDb: BillingActionDb = {
        getPlan: vi.fn().mockResolvedValue({
          id: "enterprise",
          name: "Enterprise",
          price_cents: 9900,
          wallet_limit: 500,
        }),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn(),
        settlementClient: {} as SettlementClient,
      };

      const res = await executeCreateInvoice(mockDb, "user-123", "enterprise", {
        CADELYT_BILLING_ADDRESS: VALID_TREASURY,
      });

      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error).toMatch(/unknown plan/i);
    });

    it("issues the 7-day trial invoice at the trial price", async () => {
      const mockDb: BillingActionDb = {
        getPlan: vi.fn().mockResolvedValue({
          id: "trial",
          name: "7-day Trial",
          price_cents: 500,
          wallet_limit: 100,
        }),
        getUserSubscription: vi.fn(),
        countPaidInvoicesForPlan: vi.fn().mockResolvedValue(0),
        createInvoice: vi.fn().mockImplementation(async (params) => ({
          id: "inv-trial",
          user_id: params.userId,
          plan_id: params.planId,
          amount_lamports: params.amountLamports,
          recipient_address: params.recipientAddress,
          network: params.network,
          status: "pending",
          expires_at: params.expiresAt.toISOString(),
        })),
        getInvoice: vi.fn(),
        settlementClient: {} as SettlementClient,
      };

      const res = await executeCreateInvoice(mockDb, "user-123", "trial", {
        CADELYT_BILLING_ADDRESS: VALID_TREASURY,
      });

      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.invoice.plan_id).toBe("trial");
        expect(res.invoice.amount_lamports).toBe("6000000");
      }
    });
  });

  describe("Failure Paths in Payment Settlement", () => {
    it("1. Rejects unowned invoice without touching RPC (ownership isolation)", async () => {
      const db = fakeDbClient();
      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue({
          id: "inv-1",
          userId: "other-user",
          planId: "pro",
          amountLamports: 50_000_000n,
          recipientAddress: VALID_TREASURY,
          network: "mainnet-beta",
          status: "pending",
          expiresAt: new Date(1_700_003_600 * 1000),
          createdAt: new Date(1_700_000_000 * 1000),
        }),
        settlementClient: db.client,
      };

      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        "inv-1",
        VALID_SIG,
        MOCK_RPC_CONFIG,
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toMatch(/Invoice does not belong to the requesting user/i);
      }
    });

    it("2. Rejects expired invoice", async () => {
      const db = fakeDbClient();
      const expiredInvoice = {
        id: "inv-expired",
        userId: "user-123",
        planId: "pro",
        amountLamports: 50_000_000n,
        recipientAddress: VALID_TREASURY,
        network: "mainnet-beta" as const,
        status: "pending" as const,
        expiresAt: new Date(1_700_000_500 * 1000), // expired before tx blockTime 1_700_001_000
        createdAt: new Date(1_700_000_000 * 1000),
      };

      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue(expiredInvoice),
        settlementClient: db.client,
      };

      const rpcFetch = buildMockRpcFetch({ blockTime: 1_700_001_000 });
      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        "inv-expired",
        VALID_SIG,
        MOCK_RPC_CONFIG,
        rpcFetch,
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toMatch(/expiration/i);
      }
    });

    it("3. Rejects on-chain transaction that failed (meta.err != null)", async () => {
      const db = fakeDbClient();
      const invoice = {
        id: "inv-1",
        userId: "user-123",
        planId: "pro",
        amountLamports: 50_000_000n,
        recipientAddress: VALID_TREASURY,
        network: "mainnet-beta" as const,
        status: "pending" as const,
        expiresAt: new Date(1_700_003_600 * 1000),
        createdAt: new Date(1_700_000_000 * 1000),
      };

      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue(invoice),
        settlementClient: db.client,
      };

      const rpcFetch = buildMockRpcFetch({ err: { InstructionError: [0, "Custom"] } });
      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        "inv-1",
        VALID_SIG,
        MOCK_RPC_CONFIG,
        rpcFetch,
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toMatch(/failed during on-chain execution/i);
      }
    });

    it("4. Rejects wrong recipient", async () => {
      const db = fakeDbClient();
      const invoice = {
        id: "inv-1",
        userId: "user-123",
        planId: "pro",
        amountLamports: 50_000_000n,
        recipientAddress: VALID_TREASURY,
        network: "mainnet-beta" as const,
        status: "pending" as const,
        expiresAt: new Date(1_700_003_600 * 1000),
        createdAt: new Date(1_700_000_000 * 1000),
      };

      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue(invoice),
        settlementClient: db.client,
      };

      const WRONG_RECIPIENT = "DifferentRecipient11111111111111111111111111";
      const rpcFetch = buildMockRpcFetch({ recipient: WRONG_RECIPIENT });

      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        "inv-1",
        VALID_SIG,
        MOCK_RPC_CONFIG,
        rpcFetch,
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toMatch(/wrong_recipient|recipient/i);
      }
    });

    it("5. Rejects insufficient amount paid", async () => {
      const db = fakeDbClient();
      const invoice = {
        id: "inv-1",
        userId: "user-123",
        planId: "pro",
        amountLamports: 50_000_000n, // requires 50M
        recipientAddress: VALID_TREASURY,
        network: "mainnet-beta" as const,
        status: "pending" as const,
        expiresAt: new Date(1_700_003_600 * 1000),
        createdAt: new Date(1_700_000_000 * 1000),
      };

      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue(invoice),
        settlementClient: db.client,
      };

      // Transfer only 25M lamports
      const rpcFetch = buildMockRpcFetch({
        amount: 25_000_000,
        postBalances: [500_000_000 - 25_000_000 - 5000, 10_000_000 + 25_000_000],
      });

      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        "inv-1",
        VALID_SIG,
        MOCK_RPC_CONFIG,
        rpcFetch,
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toMatch(/insufficient_amount|less than required/i);
      }
    });

    it("6. Rejects replayed signature already assigned to another invoice", async () => {
      const db = fakeDbClient();
      // Record signature as already used by another invoice
      db.ownedSignatures.add(VALID_SIG);
      db.applied.set("other-invoice", VALID_SIG);

      const invoice = {
        id: "inv-2",
        userId: "user-123",
        planId: "pro",
        amountLamports: 50_000_000n,
        recipientAddress: VALID_TREASURY,
        network: "mainnet-beta" as const,
        status: "pending" as const,
        expiresAt: new Date(1_700_003_600 * 1000),
        createdAt: new Date(1_700_000_000 * 1000),
      };

      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue(invoice),
        settlementClient: db.client,
      };

      const rpcFetch = buildMockRpcFetch();
      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        "inv-2",
        VALID_SIG,
        MOCK_RPC_CONFIG,
        rpcFetch,
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toMatch(/already been used/i);
      }
    });

    it("7. Handles duplicate submission idempotently when invoice already settled", async () => {
      const db = fakeDbClient();
      db.ownedSignatures.add(VALID_SIG);
      db.applied.set("inv-1", VALID_SIG); // already applied to inv-1

      const invoice = {
        id: "inv-1",
        userId: "user-123",
        planId: "pro",
        amountLamports: 50_000_000n,
        recipientAddress: VALID_TREASURY,
        network: "mainnet-beta" as const,
        // Production shape after settlement: paid, owns the signature, applied.
        status: "paid" as const,
        paymentSignature: VALID_SIG,
        settlementStatus: "applied" as const,
        expiresAt: new Date(1_700_003_600 * 1000),
        createdAt: new Date(1_700_000_000 * 1000),
      };

      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue(invoice),
        settlementClient: db.client,
      };

      const rpcFetch = buildMockRpcFetch();
      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        "inv-1",
        VALID_SIG,
        MOCK_RPC_CONFIG,
        rpcFetch,
      );

      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.status).toBe("already_settled");
      }
    });

    it("8. Successfully settles valid payment and calls applyInvoicePayment", async () => {
      const db = fakeDbClient();
      const invoice = {
        id: "inv-1",
        userId: "user-123",
        planId: "pro",
        amountLamports: 50_000_000n,
        recipientAddress: VALID_TREASURY,
        network: "mainnet-beta" as const,
        status: "pending" as const,
        expiresAt: new Date(1_700_003_600 * 1000),
        createdAt: new Date(1_700_000_000 * 1000),
      };

      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue(invoice),
        settlementClient: db.client,
      };

      const rpcFetch = buildMockRpcFetch();
      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        "inv-1",
        VALID_SIG,
        MOCK_RPC_CONFIG,
        rpcFetch,
      );

      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.status).toBe("settled");
        expect(res.payerAddress).toBe(SENDER);
      }
      expect(db.applied.get("inv-1")).toBe(VALID_SIG);
    });

    it("9. Holds an unconfirmed/pending transaction as retryable and never writes", async () => {
      const db = fakeDbClient();
      const apply = vi.spyOn(db.client, "applyInvoicePayment");
      const invoice = {
        id: "inv-1",
        userId: "user-123",
        planId: "pro",
        amountLamports: 50_000_000n,
        recipientAddress: VALID_TREASURY,
        network: "mainnet-beta" as const,
        status: "pending" as const,
        expiresAt: new Date(1_700_003_600 * 1000),
        createdAt: new Date(1_700_000_000 * 1000),
      };

      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue(invoice),
        settlementClient: db.client,
      };

      // At finalized commitment, a pending/unconfirmed transaction is not
      // returned by getTransaction (result: null) and must be retryable.
      const rpcFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ jsonrpc: "2.0", id: 1, result: null }),
      } as unknown as Response) as unknown as typeof fetch;

      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        "inv-1",
        VALID_SIG,
        MOCK_RPC_CONFIG,
        rpcFetch,
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.retryable).toBe(true);
        expect(res.error).toMatch(/not found|confirming|retry|dropped/i);
      }
      expect(apply).not.toHaveBeenCalled();
      expect(db.applied.size).toBe(0);
      expect(db.ownedSignatures.size).toBe(0);
    });

    it("10. Rejects a malformed transaction response as non-retryable and never writes", async () => {
      const db = fakeDbClient();
      const apply = vi.spyOn(db.client, "applyInvoicePayment");
      const invoice = {
        id: "inv-1",
        userId: "user-123",
        planId: "pro",
        amountLamports: 50_000_000n,
        recipientAddress: VALID_TREASURY,
        network: "mainnet-beta" as const,
        status: "pending" as const,
        expiresAt: new Date(1_700_003_600 * 1000),
        createdAt: new Date(1_700_000_000 * 1000),
      };

      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue(invoice),
        settlementClient: db.client,
      };

      // Schema-invalid RPC payload (slot must be a number).
      const rpcFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ jsonrpc: "2.0", id: 1, result: { slot: "not-a-number" } }),
      } as unknown as Response) as unknown as typeof fetch;

      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        "inv-1",
        VALID_SIG,
        MOCK_RPC_CONFIG,
        rpcFetch,
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.retryable).toBe(false);
        expect(res.error).toMatch(/unusable|malformed|failed closed/i);
      }
      expect(apply).not.toHaveBeenCalled();
      expect(db.applied.size).toBe(0);
    });

    it("records payer address and extends existing active Pro period without shortening", async () => {
      const db = fakeDbClient();
      const existingPeriodEnd = new Date(Date.now() + 10 * 86400 * 1000); // 10 days in the future
      let recordedPeriodDays = 0;

      // Wrap applyInvoicePayment to check the params
      const originalApply = db.client.applyInvoicePayment;
      db.client.applyInvoicePayment = async (params) => {
        recordedPeriodDays = params.periodDays;
        expect(params.payerAddress).toBe(SENDER);
        return originalApply(params);
      };

      const invoice: InvoiceDetails = {
        id: "inv-extend",
        userId: "user-123",
        planId: "pro",
        amountLamports: 50_000_000n,
        recipientAddress: VALID_TREASURY,
        network: "mainnet-beta" as const,
        status: "pending" as const,
        expiresAt: new Date(Date.now() + 3600 * 1000),
        createdAt: new Date(Date.now() - 60 * 1000),
      };

      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn().mockResolvedValue({
          plan_id: "pro",
          status: "active",
          current_period_end: existingPeriodEnd.toISOString(),
        }),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue(invoice),
        settlementClient: db.client,
      };

      const rpcFetch = buildMockRpcFetch({
        blockTime: Math.floor(Date.now() / 1000),
      });

      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        "inv-extend",
        VALID_SIG,
        MOCK_RPC_CONFIG,
        rpcFetch,
      );

      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.status).toBe("settled");
        expect(res.payerAddress).toBe(SENDER);
      }
      expect(recordedPeriodDays).toBe(30);
    });
  });

  describe("Entitlement Evaluation & Expiry Enforcement", () => {
    it("assigns Free entitlement (5 wallets) when user has no subscription record", () => {
      const ent = evaluateUserEntitlement(null);
      expect(ent.planId).toBe("free");
      expect(ent.walletLimit).toBe(5);
      expect(ent.isActivePro).toBe(false);
    });

    it("assigns Active Pro entitlement (100 wallets) when subscription is active and unexpired", () => {
      const future = new Date(Date.now() + 15 * 86400 * 1000).toISOString();
      const ent = evaluateUserEntitlement({
        plan_id: "pro",
        status: "active",
        current_period_end: future,
      });
      expect(ent.planId).toBe("pro");
      expect(ent.walletLimit).toBe(100);
      expect(ent.isActivePro).toBe(true);
      expect(ent.currentPeriodEnd).toBe(future);
    });

    it("assigns Starter entitlement (25 wallets, Wallet Intel only) for an active starter plan", () => {
      const future = new Date(Date.now() + 15 * 86400 * 1000).toISOString();
      const ent = evaluateUserEntitlement({
        plan_id: "starter",
        status: "active",
        current_period_end: future,
      });
      expect(ent.planId).toBe("starter");
      expect(ent.walletLimit).toBe(25);
      expect(ent.isPaid).toBe(true);
      expect(ent.isActivePro).toBe(false);
      expect(ent.features).toEqual({
        walletIntel: true,
        confluence: false,
        conviction: false,
        customAlertFilters: true,
        marketCapFilter: false,
        confluenceOnly: false,
      });
    });

    it("grants the full Pro feature set for an unexpired 7-day trial", () => {
      const future = new Date(Date.now() + 5 * 86400 * 1000).toISOString();
      const ent = evaluateUserEntitlement({
        plan_id: "trial",
        status: "active",
        current_period_end: future,
      });
      expect(ent.planId).toBe("pro");
      expect(ent.walletLimit).toBe(100);
      expect(ent.isTrial).toBe(true);
      expect(ent.isPaid).toBe(true);
      expect(ent.isActivePro).toBe(true);
      expect(ent.features).toEqual({
        walletIntel: true,
        confluence: true,
        conviction: true,
        customAlertFilters: true,
        marketCapFilter: true,
        confluenceOnly: true,
      });
    });

    it("drops an expired trial back to the 5-wallet Free tier", () => {
      const past = new Date(Date.now() - 60_000).toISOString();
      const ent = evaluateUserEntitlement({
        plan_id: "trial",
        status: "active",
        current_period_end: past,
      });
      expect(ent.planId).toBe("free");
      expect(ent.walletLimit).toBe(5);
      expect(ent.isTrial).toBe(false);
      expect(ent.isPaid).toBe(false);
      expect(ent.features.walletIntel).toBe(false);
    });

    it("drops back to Free entitlement (5 wallets) when subscription current_period_end has elapsed", () => {
      const past = new Date(Date.now() - 2 * 86400 * 1000).toISOString();
      const ent = evaluateUserEntitlement({
        plan_id: "pro",
        status: "active", // Status might still say active in DB before cron sweep
        current_period_end: past,
      });
      expect(ent.planId).toBe("free");
      expect(ent.walletLimit).toBe(5);
      expect(ent.isActivePro).toBe(false);
    });

    it("fails closed to Free when an active Pro period end is missing", () => {
      const ent = evaluateUserEntitlement({
        plan_id: "pro",
        status: "active",
        current_period_end: null,
      });
      expect(ent.planId).toBe("free");
      expect(ent.walletLimit).toBe(5);
      expect(ent.isActivePro).toBe(false);
    });

    it("fails closed to Free when an active Pro period end is malformed", () => {
      const ent = evaluateUserEntitlement({
        plan_id: "pro",
        status: "active",
        current_period_end: "not-a-date",
      });
      expect(ent.planId).toBe("free");
      expect(ent.walletLimit).toBe(5);
      expect(ent.isActivePro).toBe(false);
    });

    it("assigns Free entitlement when status is canceled or past_due", () => {
      const future = new Date(Date.now() + 15 * 86400 * 1000).toISOString();
      const ent = evaluateUserEntitlement({
        plan_id: "pro",
        status: "canceled",
        current_period_end: future,
      });
      expect(ent.planId).toBe("free");
      expect(ent.walletLimit).toBe(5);
      expect(ent.isActivePro).toBe(false);
    });

    // PARITY (Part 6): the database test `C7` asserts that an `active` row whose
    // plan_id has been downgraded to `free` yields 5. The application must agree,
    // otherwise the two entitlement layers disagree about the same user.
    it("assigns Free entitlement when plan_id is free even if status/period look Pro", () => {
      const future = new Date(Date.now() + 15 * 86400 * 1000).toISOString();
      const ent = evaluateUserEntitlement({
        plan_id: "free",
        status: "active",
        current_period_end: future,
      });
      expect(ent.planId).toBe("free");
      expect(ent.walletLimit).toBe(5);
      expect(ent.isActivePro).toBe(false);
    });
  });

  describe("Supabase billing adapter contract", () => {
    it("loads the signature and settlement marker needed for idempotent retries", async () => {
      let selectedColumns = "";
      const admin = {
        from: (table: string) => {
          expect(table).toBe("invoices");
          return {
            select: (columns: string) => {
              selectedColumns = columns;
              return {
                eq: () => ({
                  single: async () => ({
                    data: {
                      id: "inv-1",
                      user_id: "user-1",
                      plan_id: "pro",
                      amount_lamports: "50000000",
                      recipient_address: VALID_TREASURY,
                      network: "mainnet-beta",
                      status: "paid",
                      payment_signature: VALID_SIG,
                      settlement_status: "applied",
                      expires_at: new Date(1_700_003_600 * 1000).toISOString(),
                      created_at: new Date(1_700_000_000 * 1000).toISOString(),
                    },
                    error: null,
                  }),
                }),
              };
            },
          };
        },
      };

      const db = createSupabaseBillingDb(admin);
      const loaded = await db.getInvoice("inv-1");

      expect(selectedColumns).toContain("payment_signature");
      expect(selectedColumns).toContain("settlement_status");
      expect(loaded?.paymentSignature).toBe(VALID_SIG);
      expect(loaded?.settlementStatus).toBe("applied");
    });

    it("throws on a settlement-lookup failure instead of returning a definitive false", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const admin = {
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: null,
                  error: { code: "08006", message: "connection lost" },
                }),
              }),
            }),
          }),
        }),
      };

      const db = createSupabaseBillingDb(admin);
      await expect(
        db.settlementClient.invoiceAlreadySettled({ invoiceId: "inv-1", signature: VALID_SIG }),
      ).rejects.toThrow(/lookup failed/i);

      consoleSpy.mockRestore();
    });

    // REGRESSION (BILLING-12): `isSignatureReused` used to `return false` when
    // the ledger read failed, which turns "we could not read the replay ledger"
    // into "this signature is provably unused". It must throw so the verifier
    // reports `inconclusive` instead of continuing to settlement.
    it("fails closed when the replay-ledger lookup errors", async () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      let observedTable = "";
      let observedCount = "";
      const admin = {
        from: (table: string) => {
          observedTable = table;
          return {
            select: (_columns: string, opts: { count?: string; head?: boolean }) => {
              observedCount = opts?.count ?? "";
              return {
                eq: () => ({
                  // A head:true count query resolves to { count, error }.
                  then: (resolve: (v: unknown) => void) =>
                    resolve({ count: null, error: { code: "08006", message: "connection lost" } }),
                }),
              };
            },
          };
        },
      };

      const db = createSupabaseBillingDb(admin);
      await expect(db.settlementClient.isSignatureReused(VALID_SIG)).rejects.toThrow(
        /ledger lookup failed/i,
      );

      expect(observedTable).toBe("billing_payment_signatures");
      expect(observedCount).toBe("exact");
      consoleSpy.mockRestore();
    });

    it("reports a signature as reused when the ledger contains it", async () => {
      const admin = {
        from: () => ({
          select: () => ({
            eq: () => ({
              then: (resolve: (v: unknown) => void) => resolve({ count: 1, error: null }),
            }),
          }),
        }),
      };

      const db = createSupabaseBillingDb(admin);
      await expect(db.settlementClient.isSignatureReused(VALID_SIG)).resolves.toBe(true);
    });

    it("reports a signature as unused when the ledger is provably empty", async () => {
      const admin = {
        from: () => ({
          select: () => ({
            eq: () => ({
              then: (resolve: (v: unknown) => void) => resolve({ count: 0, error: null }),
            }),
          }),
        }),
      };

      const db = createSupabaseBillingDb(admin);
      await expect(db.settlementClient.isSignatureReused(VALID_SIG)).resolves.toBe(false);
    });
  });

  describe("Billing SQLSTATE Error Mapping Matrix (P0001, P0002, P0003, P0004)", () => {
    const baseInvoice = {
      id: "inv-sqlstate-test",
      userId: "user-123",
      planId: "pro",
      amountLamports: 50_000_000n,
      recipientAddress: VALID_TREASURY,
      network: "mainnet-beta" as const,
      status: "pending" as const,
      expiresAt: new Date(1_700_003_600 * 1000),
      createdAt: new Date(1_700_000_000 * 1000),
    };

    it("maps P0001 to rejected with 'Invoice not found or does not belong to the requesting user'", async () => {
      const db = fakeDbClient();
      db.client.applyInvoicePayment = async () => ({
        data: null,
        error: { code: BILLING_SQLSTATE.NOT_FOUND_OR_FOREIGN, message: "invoice not found" },
      });

      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue(baseInvoice),
        settlementClient: db.client,
      };

      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        baseInvoice.id,
        VALID_SIG,
        MOCK_RPC_CONFIG,
        buildMockRpcFetch(),
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toBe("Invoice not found or does not belong to the requesting user.");
        expect(res.retryable).toBe(false);
      }
    });

    it("maps P0002 to rejected with 'Invoice is not in a payable status or payment amount was insufficient'", async () => {
      const db = fakeDbClient();
      db.client.applyInvoicePayment = async () => ({
        data: null,
        error: { code: BILLING_SQLSTATE.NOT_PAYABLE, message: "invoice is not payable" },
      });

      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue(baseInvoice),
        settlementClient: db.client,
      };

      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        baseInvoice.id,
        VALID_SIG,
        MOCK_RPC_CONFIG,
        buildMockRpcFetch(),
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toBe(
          "Invoice is not in a payable status or payment amount was insufficient.",
        );
        expect(res.retryable).toBe(false);
      }
    });

    it("maps P0003 replay to 'This transaction signature has already been used for another invoice'", async () => {
      const db = fakeDbClient();
      db.client.applyInvoicePayment = async () => ({
        data: null,
        error: { code: BILLING_SQLSTATE.SIGNATURE_REUSED, message: "signature already used" },
      });
      db.client.invoiceAlreadySettled = async () => false;

      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue(baseInvoice),
        settlementClient: db.client,
      };

      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        baseInvoice.id,
        VALID_SIG,
        MOCK_RPC_CONFIG,
        buildMockRpcFetch(),
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toBe(
          "This transaction signature has already been used for another invoice.",
        );
        expect(res.retryable).toBe(false);
      }
    });

    it("maps P0004 to rejected with 'Invoice has expired. Please generate a new invoice.'", async () => {
      const db = fakeDbClient();
      db.client.applyInvoicePayment = async () => ({
        data: null,
        error: { code: BILLING_SQLSTATE.EXPIRED, message: "invoice expired" },
      });

      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue(baseInvoice),
        settlementClient: db.client,
      };

      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        baseInvoice.id,
        VALID_SIG,
        MOCK_RPC_CONFIG,
        buildMockRpcFetch(),
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toBe("Invoice has expired. Please generate a new invoice.");
        expect(res.retryable).toBe(false);
      }
    });

    it("maps unexpected database error to retryable inconclusive without granting entitlement", async () => {
      const db = fakeDbClient();
      db.client.applyInvoicePayment = async () => ({
        data: null,
        error: { code: "57P01", message: "admin shutdown" },
      });

      const mockDb: BillingActionDb = {
        getPlan: vi.fn(),
        getUserSubscription: vi.fn(),
        createInvoice: vi.fn(),
        getInvoice: vi.fn().mockResolvedValue(baseInvoice),
        settlementClient: db.client,
      };

      const res = await executeSubmitPaymentSignature(
        mockDb,
        "user-123",
        baseInvoice.id,
        VALID_SIG,
        MOCK_RPC_CONFIG,
        buildMockRpcFetch(),
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toBe("Settlement could not be recorded; retry later.");
        expect(res.retryable).toBe(true);
      }
    });
  });
});

describe("lifetime + USDC invoice creation", () => {
  const lifetimePlan = {
    id: "lifetime",
    name: "Founding Lifetime",
    price_cents: 4900,
    wallet_limit: 100,
  };
  const VALID_USDC_ATA = "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw";
  const EXPIRES = new Date(Date.now() + 3600_000).toISOString();

  function baseDb(overrides: Partial<BillingActionDb> = {}): BillingActionDb {
    return {
      getPlan: vi.fn().mockResolvedValue(lifetimePlan),
      getUserSubscription: vi.fn(),
      createInvoice: vi.fn(),
      getInvoice: vi.fn(),
      settlementClient: {} as SettlementClient,
      ...overrides,
    };
  }

  it("reserves a lifetime seat and charges exactly 49 USDC", async () => {
    const createLifetimeInvoice = vi.fn().mockResolvedValue({
      ok: true,
      invoice: {
        id: "inv-lifetime",
        user_id: "user-123",
        plan_id: "lifetime",
        amount_lamports: 49_000_000n,
        recipient_address: VALID_USDC_ATA,
        network: "mainnet-beta",
        status: "pending",
        expires_at: EXPIRES,
        asset: "usdc",
      },
    });
    const mockDb = baseDb({ createLifetimeInvoice });

    const res = await executeCreateInvoice(
      mockDb,
      "user-123",
      "lifetime",
      { CADELYT_BILLING_ADDRESS: VALID_TREASURY },
      { asset: "usdc", usdcRecipientAddress: VALID_USDC_ATA },
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.invoice.amount_lamports).toBe("49000000");
      expect(res.invoice.asset).toBe("usdc");
      expect(res.invoice.lifetime).toBe(true);
    }
    expect(createLifetimeInvoice).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user-123",
        amountBaseUnits: 49_000_000n,
        asset: "usdc",
        recipientAddress: VALID_USDC_ATA,
        treasuryAddress: VALID_TREASURY,
      }),
    );
    expect(mockDb.createInvoice).not.toHaveBeenCalled();
  });

  it("refuses lifetime SOL when no conversion rate is configured", async () => {
    const createLifetimeInvoice = vi.fn();
    const mockDb = baseDb({ createLifetimeInvoice });

    const res = await executeCreateInvoice(
      mockDb,
      "user-123",
      "lifetime",
      { CADELYT_BILLING_ADDRESS: VALID_TREASURY },
      { asset: "sol" },
    );

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/Lifetime SOL pricing is not configured/);
    expect(createLifetimeInvoice).not.toHaveBeenCalled();
  });

  it("propagates the sold-out error from the atomic seat RPC", async () => {
    const createLifetimeInvoice = vi.fn().mockResolvedValue({
      ok: false,
      error: "All 20 Founding Lifetime seats have been sold.",
    });
    const mockDb = baseDb({ createLifetimeInvoice });

    const res = await executeCreateInvoice(
      mockDb,
      "user-123",
      "lifetime",
      { CADELYT_BILLING_ADDRESS: VALID_TREASURY },
      { asset: "usdc", usdcRecipientAddress: VALID_USDC_ATA },
    );

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/seats have been sold/);
  });

  it("refuses a USDC invoice without a treasury token account", async () => {
    const mockDb = baseDb();

    const res = await executeCreateInvoice(
      mockDb,
      "user-123",
      "pro",
      { CADELYT_BILLING_ADDRESS: VALID_TREASURY },
      { asset: "usdc" },
    );

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/USDC checkout is temporarily unavailable/);
    expect(mockDb.createInvoice).not.toHaveBeenCalled();
  });
});
