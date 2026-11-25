import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  extractInvolvedAddresses,
  extractStreamTransactions,
  verifyQuickNodeStreamAuth,
} from "./quicknode-stream.server";

describe("quicknode-stream.server", () => {
  const SECRET = "test-qn-stream-secret-123456";

  it("verifies QuickNode HMAC-SHA256 signatures accurately", () => {
    const rawBody = JSON.stringify({ data: [] });
    const nonce = "abc123nonce";
    const timestamp = "1795615000";
    const sig = createHmac("sha256", SECRET)
      .update(`${nonce}${timestamp}${rawBody}`)
      .digest("hex");

    const req = new Request("https://cadelyt.com/api/webhooks/quicknode-stream", {
      method: "POST",
      headers: {
        "x-qn-nonce": nonce,
        "x-qn-timestamp": timestamp,
        "x-qn-signature": sig,
      },
      body: rawBody,
    });

    expect(verifyQuickNodeStreamAuth(req, rawBody, SECRET)).toBe(true);
    expect(verifyQuickNodeStreamAuth(req, rawBody, "wrong-secret")).toBe(false);
  });

  it("verifies Bearer token and x-quicknode-secret fallback auth", () => {
    const reqBearer = new Request("https://cadelyt.com/api/webhooks/quicknode-stream", {
      method: "POST",
      headers: { Authorization: `Bearer ${SECRET}` },
    });
    const reqHeader = new Request("https://cadelyt.com/api/webhooks/quicknode-stream", {
      method: "POST",
      headers: { "x-quicknode-secret": SECRET },
    });
    const reqInvalid = new Request("https://cadelyt.com/api/webhooks/quicknode-stream", {
      method: "POST",
    });

    expect(verifyQuickNodeStreamAuth(reqBearer, "{}", SECRET)).toBe(true);
    expect(verifyQuickNodeStreamAuth(reqHeader, "{}", SECRET)).toBe(true);
    expect(verifyQuickNodeStreamAuth(reqInvalid, "{}", SECRET)).toBe(false);
    expect(verifyQuickNodeStreamAuth(reqBearer, "{}", undefined)).toBe(false);
  });

  it("extracts transactions from block arrays, wrapper objects, and single txs", () => {
    const blockPayload = [
      {
        slot: 300100,
        blockTime: 1795615000,
        transactions: [
          {
            transaction: {
              signatures: ["sig111"],
              message: {
                accountKeys: ["11111111111111111111111111111111"],
              },
            },
            meta: { err: null, fee: 5000 },
          },
        ],
      },
    ];

    const extracted = extractStreamTransactions(blockPayload);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]?.slot).toBe(300100);
    expect(extracted[0]?.blockTime).toBe(1795615000);
    expect(extractInvolvedAddresses(extracted[0]!)).toEqual([
      "11111111111111111111111111111111",
    ]);
  });

  it("extracts addresses from staticAccountKeys, object pubkeys, and loadedAddresses", () => {
    const addr1 = "So11111111111111111111111111111111111111112";
    const addr2 = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    const addr3 = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";

    const addrs = extractInvolvedAddresses({
      transaction: {
        signatures: ["sig222"],
        message: {
          accountKeys: [{ pubkey: addr1 }],
          staticAccountKeys: [addr2],
        },
      },
      meta: {
        err: null,
        fee: 5000,
        loadedAddresses: {
          writable: [addr3],
          readonly: [],
        },
      },
    });

    expect(addrs).toEqual([addr1, addr2, addr3]);
  });
});
