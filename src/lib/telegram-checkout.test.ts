import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTelegramCheckoutSession,
  findCandidateSignaturesForSession,
  formatTelegramCheckoutMessage,
  formatUsdcBaseUnits,
  pickOrderTag,
  processPendingTelegramCheckouts,
  verifyTelegramCheckout,
  type TelegramCheckoutSession,
} from "./telegram-checkout.server";
import { parseTelegramActionUpdate } from "./telegram-link-webhook";

const NOW = new Date("2026-11-29T12:00:00.000Z");
const TREASURY = "5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz";
const USDC_ACCOUNT = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const SIG =
  "5VERv8NMvzbJMEdV8xnrLkEaWR42zErnGpnLzQqBQEdF7n1gW4wY4gCkaXq6BfWjW1x6qJtC8w1y4XvVz1W2a3b";
const INVOICE_ID = "11111111-1111-4111-8111-111111111111";

const mocks = vi.hoisted(() => ({
  executeCreateInvoice: vi.fn(),
  executeSubmitPaymentSignature: vi.fn(),
  resolveUserPlanAccess: vi.fn(),
  getSignaturesForAddress: vi.fn(),
  getTransaction: vi.fn(),
  findUsdcTransferCheckedTo: vi.fn(),
  findNativeSolTransferTo: vi.fn(),
  sendTelegramMessage: vi.fn(),
  readRpcConfig: vi.fn(() => ({ url: "https://rpc.example" })),
  getValidatedBillingAddress: vi.fn(() => ({
    ok: true,
    address: "5GP135Vqtfg6NtYbtpJJxotn4JLVVGbGLYujEExY9UYz",
  })),
  resolveUsdcTreasuryAccount: vi.fn(async () => ({ ok: true, address: USDC_ACCOUNT })),
}));

vi.mock("./billing.functions", () => ({
  createSupabaseBillingDb: vi.fn(() => ({})),
  executeCreateInvoice: mocks.executeCreateInvoice,
  executeSubmitPaymentSignature: mocks.executeSubmitPaymentSignature,
  getValidatedBillingAddress: mocks.getValidatedBillingAddress,
  resolveUsdcTreasuryAccount: mocks.resolveUsdcTreasuryAccount,
}));
vi.mock("./solana-rpc.server", () => ({
  getSignaturesForAddress: mocks.getSignaturesForAddress,
  getTransaction: mocks.getTransaction,
  readRpcConfig: mocks.readRpcConfig,
}));
vi.mock("./solana-payment.server", () => ({
  EXPIRY_GRACE_MS: 300_000,
  REQUIRED_COMMITMENT: "finalized",
  findNativeSolTransferTo: mocks.findNativeSolTransferTo,
  findUsdcTransferCheckedTo: mocks.findUsdcTransferCheckedTo,
}));
vi.mock("./telegram.server", () => ({
  sendTelegramMessage: mocks.sendTelegramMessage,
}));
vi.mock("./plan-entitlement.server", () => ({
  resolveUserPlanAccess: mocks.resolveUserPlanAccess,
}));

function session(overrides: Partial<TelegramCheckoutSession> = {}): TelegramCheckoutSession {
  return {
    invoice_id: INVOICE_ID,
    chat_id: "777000111",
    user_id: "user-1",
    plan_id: "starter",
    asset: "usdc",
    amount_base_units: "19000000",
    recipient_address: USDC_ACCOUNT,
    status: "pending",
    created_at: new Date(NOW.getTime() - 60_000).toISOString(),
    expires_at: new Date(NOW.getTime() + 3_600_000).toISOString(),
    ...overrides,
  };
}

type FakeClient = ReturnType<typeof fakeClient>;

function fakeClient(initial: TelegramCheckoutSession[]) {
  const rows = initial.map((row) => ({ ...row }));
  const client = {
    from: () => {
      let filters: Array<[string, unknown]> = [];
      const matches = () =>
        rows.filter((row) =>
          filters.every(
            ([column, value]) => (row as unknown as Record<string, unknown>)[column] === value,
          ),
        );
      const query = {
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return query;
        },
        select() {
          return query;
        },
        async maybeSingle() {
          return { data: matches()[0] ?? null, error: null };
        },
        then(resolve: (value: { data: TelegramCheckoutSession[]; error: null }) => unknown) {
          return Promise.resolve({ data: matches(), error: null }).then(resolve);
        },
        async insert(row: TelegramCheckoutSession) {
          rows.push({ ...row });
          return { error: null };
        },
        update(patch: Partial<TelegramCheckoutSession>) {
          return {
            async eq(column: string, value: unknown) {
              for (const row of rows) {
                if ((row as unknown as Record<string, unknown>)[column] === value) {
                  Object.assign(row, patch);
                }
              }
              return { error: null };
            },
          };
        },
      };
      return {
        select() {
          filters = [];
          return query;
        },
        insert: (row: TelegramCheckoutSession) => query.insert(row),
        update: (patch: Partial<TelegramCheckoutSession>) => query.update(patch),
      };
    },
    rows,
  };
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getValidatedBillingAddress.mockReturnValue({ ok: true, address: TREASURY });
  mocks.resolveUsdcTreasuryAccount.mockResolvedValue({ ok: true, address: USDC_ACCOUNT });
  mocks.sendTelegramMessage.mockResolvedValue({ ok: true });
  mocks.readRpcConfig.mockReturnValue({ url: "https://rpc.example" });
  mocks.resolveUserPlanAccess.mockResolvedValue({
    planId: "free",
    walletLimit: 5,
    features: {},
    isTrial: false,
    isLifetime: false,
    isPaid: false,
    isActivePro: false,
    currentPeriodEnd: null,
  });
});

describe("checkout copy and amounts", () => {
  it("formats micro-USDC without floats", () => {
    expect(formatUsdcBaseUnits("19000000")).toBe("19.00");
    expect(formatUsdcBaseUnits(5_000_000)).toBe("5.00");
    expect(formatUsdcBaseUnits("19000042")).toBe("19.000042");
    expect(formatUsdcBaseUnits("1234567")).toBe("1.234567");
    expect(formatUsdcBaseUnits("nope")).toBe("0.00");
  });

  it("allocates an order tag that no other open invoice uses", () => {
    const base = 19_000_000n;
    const taken = new Set<string>();
    const first = pickOrderTag(INVOICE_ID, taken, base);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThanOrEqual(9999);
    taken.add(String(base + BigInt(first)));
    const second = pickOrderTag(INVOICE_ID, taken, base);
    expect(second).not.toBe(first);
  });

  it("shows the exact amount, treasury address and auto-unlock promise", () => {
    const text = formatTelegramCheckoutMessage({
      planId: "pro",
      amountBaseUnits: "49000000",
      recipientAddress: USDC_ACCOUNT,
      expiresAt: NOW.toISOString(),
    });
    expect(text).toContain("CADELYT Pro");
    expect(text).toContain("49.00 USDC");
    expect(text).toContain(USDC_ACCOUNT);
    expect(text).toContain("unlocks the plan automatically");
  });
});

describe("checkout session creation", () => {
  it("reuses an open invoice instead of creating a second payable one", async () => {
    const client = fakeClient([session()]);
    const result = await createTelegramCheckoutSession({
      userId: "user-1",
      chatId: "777000111",
      planId: "starter",
      client,
      now: NOW,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.reused).toBe(true);
    expect(mocks.executeCreateInvoice).not.toHaveBeenCalled();
  });

  it("creates a real invoice and records the session", async () => {
    mocks.executeCreateInvoice.mockResolvedValue({
      ok: true,
      invoice: {
        id: INVOICE_ID,
        plan_id: "starter",
        amount_lamports: "19000000",
        recipient_address: USDC_ACCOUNT,
        network: "mainnet-beta",
        expires_at: new Date(NOW.getTime() + 3_600_000).toISOString(),
        asset: "usdc",
        lifetime: false,
      },
    });
    const client = fakeClient([]);
    const result = await createTelegramCheckoutSession({
      userId: "user-1",
      chatId: "777000111",
      planId: "starter",
      client,
      now: NOW,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.reused).toBe(false);
      expect(result.session.invoice_id).toBe(INVOICE_ID);
      const amount = BigInt(String(result.session.amount_base_units));
      // List price 19.00 plus a 1..9999 micro-USDC order tag.
      expect(amount).toBeGreaterThan(19_000_000n);
      expect(amount).toBeLessThanOrEqual(19_009_999n);
    }
    expect(client.rows).toHaveLength(1);
    expect(mocks.executeCreateInvoice).toHaveBeenCalledWith(
      expect.anything(),
      "user-1",
      "starter",
      process.env,
      { asset: "usdc", usdcRecipientAddress: USDC_ACCOUNT },
    );
  });

  it("refuses to charge an account whose plan already covers the request", async () => {
    mocks.resolveUserPlanAccess.mockResolvedValue({
      planId: "pro",
      walletLimit: 100,
      features: {},
      isTrial: false,
      isLifetime: false,
      isPaid: true,
      isActivePro: true,
      currentPeriodEnd: null,
    });
    const result = await createTelegramCheckoutSession({
      userId: "user-1",
      chatId: "777000111",
      planId: "pro",
      client: fakeClient([]),
      now: NOW,
    });
    expect(result.ok).toBe(false);
    expect(mocks.executeCreateInvoice).not.toHaveBeenCalled();
  });

  it("still allows a Starter account to move up to Pro", async () => {
    mocks.resolveUserPlanAccess.mockResolvedValue({
      planId: "starter",
      walletLimit: 25,
      features: {},
      isTrial: false,
      isLifetime: false,
      isPaid: true,
      isActivePro: false,
      currentPeriodEnd: null,
    });
    mocks.executeCreateInvoice.mockResolvedValue({
      ok: true,
      invoice: {
        id: INVOICE_ID,
        plan_id: "pro",
        amount_lamports: "49000000",
        recipient_address: USDC_ACCOUNT,
        network: "mainnet-beta",
        expires_at: new Date(NOW.getTime() + 3_600_000).toISOString(),
        asset: "usdc",
        lifetime: false,
      },
    });
    const result = await createTelegramCheckoutSession({
      userId: "user-1",
      chatId: "777000111",
      planId: "pro",
      client: fakeClient([]),
      now: NOW,
    });
    expect(result.ok).toBe(true);
    expect(mocks.executeCreateInvoice).toHaveBeenCalled();
  });

  it("refuses plans that are not sold in chat", async () => {
    const result = await createTelegramCheckoutSession({
      userId: "user-1",
      chatId: "777000111",
      planId: "lifetime",
      client: fakeClient([]),
      now: NOW,
    });
    expect(result.ok).toBe(false);
  });
});

describe("on-chain matching", () => {
  it("returns signatures whose USDC transfer covers the invoice", async () => {
    mocks.getSignaturesForAddress.mockResolvedValue([
      { signature: SIG, blockTime: Math.floor(NOW.getTime() / 1000), err: null },
    ]);
    mocks.getTransaction.mockResolvedValue({ meta: { err: null }, transaction: {} });
    mocks.findUsdcTransferCheckedTo.mockReturnValue({
      kind: "ok",
      instructionIndex: 0,
      source: "payer",
      destination: USDC_ACCOUNT,
      amountBaseUnits: 19_000_000n,
    });

    const candidates = await findCandidateSignaturesForSession({
      session: session(),
      rpcConfig: { url: "https://rpc.example" } as never,
      fetchImpl: (async () => Response.json({})) as unknown as typeof fetch,
    });
    expect(candidates).toEqual([SIG]);
  });

  it("ignores failed transactions and old transfers", async () => {
    mocks.getSignaturesForAddress.mockResolvedValue([
      { signature: SIG, blockTime: 1, err: null },
      { signature: `${SIG}x`, blockTime: Math.floor(NOW.getTime() / 1000), err: { code: 1 } },
    ]);
    const candidates = await findCandidateSignaturesForSession({
      session: session(),
      rpcConfig: { url: "https://rpc.example" } as never,
      fetchImpl: (async () => Response.json({})) as unknown as typeof fetch,
    });
    expect(candidates).toEqual([]);
    expect(mocks.getTransaction).not.toHaveBeenCalled();
  });
});

describe("verification and settlement", () => {
  it("settles only through the billing verifier and marks the session paid", async () => {
    const client = fakeClient([session()]);
    mocks.getSignaturesForAddress.mockResolvedValue([
      { signature: SIG, blockTime: Math.floor(NOW.getTime() / 1000), err: null },
    ]);
    mocks.getTransaction.mockResolvedValue({ meta: { err: null }, transaction: {} });
    mocks.findUsdcTransferCheckedTo.mockReturnValue({
      kind: "ok",
      instructionIndex: 0,
      source: "payer",
      destination: USDC_ACCOUNT,
      amountBaseUnits: 19_000_000n,
    });
    mocks.executeSubmitPaymentSignature.mockResolvedValue({
      ok: true,
      status: "settled",
      message: "done",
    });

    const result = await verifyTelegramCheckout({
      invoiceId: INVOICE_ID,
      chatId: "777000111",
      userId: "user-1",
      client,
      now: NOW,
      fetchImpl: (async () => Response.json({})) as unknown as typeof fetch,
    });
    expect(result.ok).toBe(true);
    expect(mocks.executeSubmitPaymentSignature).toHaveBeenCalledWith(
      expect.anything(),
      "user-1",
      INVOICE_ID,
      SIG,
      expect.anything(),
      expect.anything(),
    );
    expect(client.rows[0]?.status).toBe("paid");
  });

  it("reports not_found when nothing matches yet", async () => {
    const client = fakeClient([session()]);
    mocks.getSignaturesForAddress.mockResolvedValue([]);
    const result = await verifyTelegramCheckout({
      invoiceId: INVOICE_ID,
      chatId: "777000111",
      userId: "user-1",
      client,
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe("not_found");
  });

  it("rejects a session that belongs to another chat", async () => {
    const client = fakeClient([session()]);
    const result = await verifyTelegramCheckout({
      invoiceId: INVOICE_ID,
      chatId: "777000999",
      userId: "user-1",
      client,
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe("not_found");
  });

  it("expires a stale pending session", async () => {
    const client = fakeClient([
      session({ expires_at: new Date(NOW.getTime() - 60_000).toISOString() }),
    ]);
    const result = await verifyTelegramCheckout({
      invoiceId: INVOICE_ID,
      chatId: "777000111",
      userId: "user-1",
      client,
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe("expired");
    expect(client.rows[0]?.status).toBe("expired");
  });
});

describe("background poller", () => {
  it("settles and notifies the chat", async () => {
    const client = fakeClient([session()]);
    mocks.getSignaturesForAddress.mockResolvedValue([
      { signature: SIG, blockTime: Math.floor(NOW.getTime() / 1000), err: null },
    ]);
    mocks.getTransaction.mockResolvedValue({ meta: { err: null }, transaction: {} });
    mocks.findUsdcTransferCheckedTo.mockReturnValue({
      kind: "ok",
      instructionIndex: 0,
      source: "payer",
      destination: USDC_ACCOUNT,
      amountBaseUnits: 19_000_000n,
    });
    mocks.executeSubmitPaymentSignature.mockResolvedValue({
      ok: true,
      status: "settled",
      message: "done",
    });

    const summary = await processPendingTelegramCheckouts({
      client,
      botToken: "123:abc",
      now: NOW,
      fetchImpl: (async () => Response.json({})) as unknown as typeof fetch,
    });
    expect(summary.settled).toBe(1);
    expect(mocks.sendTelegramMessage).toHaveBeenCalledWith(
      expect.stringContaining("Payment confirmed"),
      expect.objectContaining({ chatId: "777000111" }),
      expect.anything(),
      expect.anything(),
    );
  });
});

describe("checkout callback parsing", () => {
  const parse = (data: string) =>
    parseTelegramActionUpdate({
      callback_query: {
        id: "cb-1",
        data,
        message: { chat: { id: 777000111 } },
      },
    });

  it("parses plan selection and payment checks", () => {
    expect(parse("pay:usdc:trial")).toMatchObject({
      kind: "callback_pay",
      planId: "trial",
      asset: "usdc",
    });
    expect(parse(`paycheck:${INVOICE_ID}`)).toMatchObject({
      kind: "callback_paycheck",
      invoiceId: INVOICE_ID,
    });
  });

  it("rejects unknown plans and malformed invoice ids", () => {
    expect(parse("pay:usdc:lifetime").kind).toBe("ignored");
    expect(parse("paycheck:not-a-uuid").kind).toBe("ignored");
  });
});
