import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  BILLING_SQLSTATE,
  settleVerifiedPayment,
  type SettlementClient,
} from "./billing-settlement.server";
import { CADELYT_BILLING_ADDRESS, type InvoiceDetails } from "./solana-payment.server";
import type { RawTransaction, RpcConfig } from "./solana-rpc.server";
import { MAINNET_BETA_GENESIS_HASH, resetMainnetRpcCache } from "./solana-rpc.server";

const config: RpcConfig = {
  url: "https://solana-mainnet.mock.local",
  host: "solana-mainnet.mock.local",
  timeoutMs: 5000,
};

const SENDER = "SenderAddress1111111111111111111111111111111";
const validSig =
  "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc";

const invoice: InvoiceDetails = {
  id: "inv-1",
  userId: "user-1",
  planId: "pro",
  amountLamports: 100_000_000n,
  recipientAddress: CADELYT_BILLING_ADDRESS,
  expiresAt: new Date(1_700_003_600 * 1000),
  network: "mainnet-beta",
  status: "pending",
  createdAt: new Date(1_700_000_000 * 1000),
};

function rpcFetch(): typeof fetch {
  const tx: RawTransaction = {
    slot: 100_000,
    blockTime: 1_700_001_000,
    version: "legacy",
    transaction: {
      message: {
        accountKeys: [SENDER, CADELYT_BILLING_ADDRESS],
        instructions: [
          {
            program: "system",
            parsed: {
              type: "transfer",
              info: { source: SENDER, destination: CADELYT_BILLING_ADDRESS, lamports: 100_000_000 },
            },
          },
        ],
      },
      signatures: [validSig],
    },
    meta: {
      err: null,
      preBalances: [500_000_000, 10_000_000],
      postBalances: [399_995_000, 110_000_000],
    },
  };
  // Answer `getGenesisHash` with mainnet-beta so the verifier's cluster pin
  // passes; every other method returns the prepared transaction.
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

/**
 * In-memory stand-in for `billing_apply_invoice_payment`. It models the
 * invariants the SQL function enforces: PRIMARY KEY(signature), serialised
 * application, and idempotency for an already-applied invoice.
 */
function fakeDatabase(options: { failWith?: { code?: string; message?: string } } = {}) {
  const applied = new Map<string, string>(); // invoiceId -> signature
  const ownedSignatures = new Set<string>();

  const client: SettlementClient = {
    isSignatureReused: async (sig) => ownedSignatures.has(sig),
    invoiceAlreadySettled: async (params) => applied.get(params.invoiceId) === params.signature,
    applyInvoicePayment: async (params) => {
      if (options.failWith) return { data: null, error: options.failWith };
      // Idempotent: same invoice, already applied.
      if (applied.get(params.invoiceId) === params.signature) {
        return { data: "already_applied", error: null };
      }
      // PRIMARY KEY(signature): a signature belongs to exactly one invoice.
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

describe("billing-settlement.server", () => {
  // Settlement now verifies the RPC cluster once per endpoint; keep each case
  // independent of the memoised verdict.
  beforeEach(() => {
    resetMainnetRpcCache();
  });

  it("settles a verified payment exactly once", async () => {
    const db = fakeDatabase();
    const outcome = await settleVerifiedPayment(
      { config, invoice, userId: "user-1", signature: validSig, fetchImpl: rpcFetch() },
      db.client,
    );

    expect(outcome.status).toBe("settled");
    expect(db.applied.get("inv-1")).toBe(validSig);
  });

  it("returns already_settled on a retry and does not extend twice", async () => {
    const db = fakeDatabase();
    const params = { config, invoice, userId: "user-1", signature: validSig };

    const first = await settleVerifiedPayment({ ...params, fetchImpl: rpcFetch() }, db.client);
    const second = await settleVerifiedPayment({ ...params, fetchImpl: rpcFetch() }, db.client);

    expect(first.status).toBe("settled");
    expect(second.status).toBe("already_settled");
    expect(db.applied.size).toBe(1);
  });

  it("refuses an invoice belonging to another user without any work", async () => {
    const db = fakeDatabase();
    const apply = vi.spyOn(db.client, "applyInvoicePayment");
    const fetchImpl = vi.fn();

    const outcome = await settleVerifiedPayment(
      {
        config,
        invoice,
        userId: "attacker",
        signature: validSig,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
      db.client,
    );

    expect(outcome.status).toBe("rejected");
    expect(outcome.verification.status).toBe("invoice_mismatch");
    expect(apply).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses the same signature for a second invoice (cross-invoice replay)", async () => {
    const db = fakeDatabase();
    const first = await settleVerifiedPayment(
      { config, invoice, userId: "user-1", signature: validSig, fetchImpl: rpcFetch() },
      db.client,
    );
    expect(first.status).toBe("settled");

    const otherInvoice: InvoiceDetails = { ...invoice, id: "inv-2", status: "pending" };
    const second = await settleVerifiedPayment(
      {
        config,
        invoice: otherInvoice,
        userId: "user-1",
        signature: validSig,
        fetchImpl: rpcFetch(),
      },
      db.client,
    );

    // The second invoice never owned the signature, so this is a replay, not an
    // idempotent retry. It must not be reported as a success for inv-2.
    expect(second.status).toBe("rejected_replay");
    expect(second.status).not.toBe("already_settled");
    expect(db.applied.has("inv-2")).toBe(false);
  });

  it("reports rejected_replay when the database owns the signature for another invoice", async () => {
    const db = fakeDatabase();
    // A signature allocated to another invoice makes the verifier pre-check
    // return `already_used`; ownership of THIS invoice is false.
    db.ownedSignatures.add(validSig);
    const apply = vi.spyOn(db.client, "applyInvoicePayment");

    const outcome = await settleVerifiedPayment(
      { config, invoice, userId: "user-1", signature: validSig, fetchImpl: rpcFetch() },
      db.client,
    );

    expect(outcome.status).toBe("rejected_replay");
    // The real SQL RPC checks underpayment before the signature PK, so a
    // 0-lamport replay would be misreported as P0002 if we called it here.
    expect(apply).not.toHaveBeenCalled();
    expect(db.applied.size).toBe(0);
  });

  it("reports already_settled on retry without a second settlement write", async () => {
    const db = fakeDatabase();
    const params = { config, invoice, userId: "user-1", signature: validSig };

    const first = await settleVerifiedPayment({ ...params, fetchImpl: rpcFetch() }, db.client);
    expect(first.status).toBe("settled");

    const apply = vi.spyOn(db.client, "applyInvoicePayment");
    const second = await settleVerifiedPayment({ ...params, fetchImpl: rpcFetch() }, db.client);

    expect(second.status).toBe("already_settled");
    expect(apply).not.toHaveBeenCalled();
  });

  it("treats a real paid-invoice retry with its own signature as idempotent success", async () => {
    // Production shape after 0007 settlement: status='paid', the invoice owns
    // the signature, and settlement_status='applied'. A retry after a lost
    // response must not be reported as an error.
    const db = fakeDatabase();
    db.ownedSignatures.add(validSig);
    db.applied.set("inv-1", validSig);

    const fetchImpl = vi.fn();
    const paidInvoice: InvoiceDetails = {
      ...invoice,
      status: "paid",
      paymentSignature: validSig,
      settlementStatus: "applied",
    };

    const outcome = await settleVerifiedPayment(
      {
        config,
        invoice: paidInvoice,
        userId: "user-1",
        signature: validSig,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
      db.client,
    );

    expect(outcome.status).toBe("already_settled");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(db.applied.size).toBe(1);
  });

  it("still refuses a paid invoice presented with a different signature without calling RPC", async () => {
    const db = fakeDatabase();
    const paidInvoice: InvoiceDetails = {
      ...invoice,
      status: "paid",
      paymentSignature: validSig,
      settlementStatus: "applied",
    };
    const differentSig = `${validSig.slice(0, -1)}d`;
    const fetchImpl = vi.fn();

    const outcome = await settleVerifiedPayment(
      {
        config,
        invoice: paidInvoice,
        userId: "user-1",
        signature: differentSig,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
      db.client,
    );

    expect(outcome.status).toBe("rejected");
    expect(outcome.verification.status).toBe("invoice_not_payable");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(db.applied.size).toBe(0);
  });

  it("returns inconclusive when the paid-retry settlement lookup fails", async () => {
    const db = fakeDatabase();
    db.client.invoiceAlreadySettled = async () => {
      throw new Error("connection reset");
    };
    const paidInvoice: InvoiceDetails = {
      ...invoice,
      status: "paid",
      paymentSignature: validSig,
      settlementStatus: "applied",
    };

    const outcome = await settleVerifiedPayment(
      {
        config,
        invoice: paidInvoice,
        userId: "user-1",
        signature: validSig,
        fetchImpl: vi.fn() as unknown as typeof fetch,
      },
      db.client,
    );

    expect(outcome.status).toBe("inconclusive");
  });

  it("returns inconclusive when the signature-reuse lookup fails after P0003", async () => {
    const db = fakeDatabase({ failWith: { code: BILLING_SQLSTATE.SIGNATURE_REUSED } });
    db.client.invoiceAlreadySettled = async () => {
      throw new Error("connection reset");
    };
    const apply = vi.spyOn(db.client, "applyInvoicePayment");

    const outcome = await settleVerifiedPayment(
      { config, invoice, userId: "user-1", signature: validSig, fetchImpl: rpcFetch() },
      db.client,
    );

    expect(outcome.status).toBe("inconclusive");
    expect(outcome.status).not.toBe("rejected_replay");
    expect(apply).toHaveBeenCalledTimes(1);
    expect(db.applied.size).toBe(0);
  });

  it("maps P0001 (NOT_FOUND_OR_FOREIGN) from RPC to rejected with actionable message", async () => {
    const db = fakeDatabase({ failWith: { code: BILLING_SQLSTATE.NOT_FOUND_OR_FOREIGN } });
    const outcome = await settleVerifiedPayment(
      { config, invoice, userId: "user-1", signature: validSig, fetchImpl: rpcFetch() },
      db.client,
    );
    expect(outcome.status).toBe("rejected");
    expect(outcome.verification.status).toBe("invoice_mismatch");
    expect(outcome.verification.message).toBe("Invoice not found or does not belong to the requesting user.");
    expect(outcome.verification.retryable).toBe(false);
  });

  it("maps P0002 (NOT_PAYABLE) from RPC to rejected with actionable message", async () => {
    const db = fakeDatabase({ failWith: { code: BILLING_SQLSTATE.NOT_PAYABLE } });
    const outcome = await settleVerifiedPayment(
      { config, invoice, userId: "user-1", signature: validSig, fetchImpl: rpcFetch() },
      db.client,
    );
    expect(outcome.status).toBe("rejected");
    expect(outcome.verification.status).toBe("invoice_not_payable");
    expect(outcome.verification.message).toBe("Invoice is not in a payable status or payment amount was insufficient.");
    expect(outcome.verification.retryable).toBe(false);
  });

  it("maps P0004 (EXPIRED) from RPC to rejected with actionable message", async () => {
    const db = fakeDatabase({ failWith: { code: BILLING_SQLSTATE.EXPIRED } });
    const outcome = await settleVerifiedPayment(
      { config, invoice, userId: "user-1", signature: validSig, fetchImpl: rpcFetch() },
      db.client,
    );
    expect(outcome.status).toBe("rejected");
    expect(outcome.verification.status).toBe("invoice_expired");
    expect(outcome.verification.message).toBe("Invoice has expired. Please generate a new invoice.");
    expect(outcome.verification.retryable).toBe(false);
  });

  it("treats a thrown settlement transport error as inconclusive, never success", async () => {
    const db = fakeDatabase();
    db.client.applyInvoicePayment = async () => {
      throw new Error("socket hang up");
    };

    const outcome = await settleVerifiedPayment(
      { config, invoice, userId: "user-1", signature: validSig, fetchImpl: rpcFetch() },
      db.client,
    );

    expect(outcome.status).toBe("inconclusive");
    expect(db.applied.size).toBe(0);
    expect(db.ownedSignatures.size).toBe(0);
  });

  it("never writes when verification does not succeed", async () => {
    const db = fakeDatabase();
    const apply = vi.spyOn(db.client, "applyInvoicePayment");
    // getGenesisHash must report mainnet; getTransaction reports "not found".
    const fetchImpl = vi.fn(async (_input: unknown, init?: { body?: string }) => {
      let method = "";
      try {
        method = JSON.parse(String(init?.body ?? "{}")).method ?? "";
      } catch {
        method = "";
      }
      const result = method === "getGenesisHash" ? MAINNET_BETA_GENESIS_HASH : null;
      return {
        ok: true,
        status: 200,
        json: async () => ({ jsonrpc: "2.0", id: 1, result }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const outcome = await settleVerifiedPayment(
      { config, invoice, userId: "user-1", signature: validSig, fetchImpl },
      db.client,
    );

    expect(outcome.status).toBe("rejected");
    expect(outcome.verification.status).toBe("not_found");
    expect(apply).not.toHaveBeenCalled();
  });

  it("does not grant entitlement when the database fails mid-settlement", async () => {
    const db = fakeDatabase({ failWith: { message: "connection reset" } });

    const outcome = await settleVerifiedPayment(
      { config, invoice, userId: "user-1", signature: validSig, fetchImpl: rpcFetch() },
      db.client,
    );

    expect(outcome.status).toBe("inconclusive");
    expect(db.applied.size).toBe(0);
    expect(db.ownedSignatures.size).toBe(0);
  });

  it("treats database 'not payable' / 'expired' / 'foreign' errors as rejections", async () => {
    for (const code of [
      BILLING_SQLSTATE.NOT_PAYABLE,
      BILLING_SQLSTATE.EXPIRED,
      BILLING_SQLSTATE.NOT_FOUND_OR_FOREIGN,
    ]) {
      const db = fakeDatabase({ failWith: { code } });
      const outcome = await settleVerifiedPayment(
        { config, invoice, userId: "user-1", signature: validSig, fetchImpl: rpcFetch() },
        db.client,
      );
      expect(outcome.status).toBe("rejected");
    }
  });

  it("settles only one of two concurrently-submitted invoices for the same signature", async () => {
    const db = fakeDatabase();
    const otherInvoice: InvoiceDetails = { ...invoice, id: "inv-2" };

    const [first, second] = await Promise.all([
      settleVerifiedPayment(
        { config, invoice, userId: "user-1", signature: validSig, fetchImpl: rpcFetch() },
        db.client,
      ),
      settleVerifiedPayment(
        {
          config,
          invoice: otherInvoice,
          userId: "user-1",
          signature: validSig,
          fetchImpl: rpcFetch(),
        },
        db.client,
      ),
    ]);

    const settled = [first, second].filter((o) => o.status === "settled");
    const replayed = [first, second].filter((o) => o.status === "rejected_replay");
    expect(settled).toHaveLength(1);
    expect(replayed).toHaveLength(1);
    expect(db.applied.size).toBe(1);
  });

  it("lets only one of several concurrent attempts extend the subscription", async () => {
    const db = fakeDatabase();
    const attempts = await Promise.all(
      Array.from({ length: 6 }, () =>
        settleVerifiedPayment(
          { config, invoice, userId: "user-1", signature: validSig, fetchImpl: rpcFetch() },
          db.client,
        ),
      ),
    );

    expect(attempts.filter((a) => a.status === "settled")).toHaveLength(1);
    expect(attempts.filter((a) => a.status === "already_settled")).toHaveLength(5);
    expect(db.applied.size).toBe(1);
  });
});
