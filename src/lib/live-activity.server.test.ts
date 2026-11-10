import { describe, it, expect, vi } from "vitest";
import {
  getTransactionWithRetry,
  processLiveNotification,
} from "./live-activity.server";
import type { RpcConfig, RawTransaction } from "./solana-rpc.server";
import type { SolanaLogNotification } from "./quicknode-wss.server";

describe("Live Activity Processor (live-activity.server.ts)", () => {
  const config: RpcConfig = {
    url: "https://rpc.example.com",
    host: "rpc.example.com",
    timeoutMs: 5000,
  };

  it("retries boundedly when transaction metadata is temporarily unavailable", async () => {
    let callCount = 0;
    const fetchImpl = vi.fn().mockImplementation(async () => {
      callCount++;
      if (callCount < 2) {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: null }));
      }
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            slot: 12345,
            blockTime: 1700000000,
            transaction: {
              signatures: ["testSig12345678901234567890123456789012"],
              message: {
                accountKeys: [{ pubkey: "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9", signer: false, writable: false }],
                instructions: [],
                recentBlockhash: "blockhash1",
              },
            },
            meta: {
              err: null,
              fee: 5000,
              preBalances: [100000],
              postBalances: [100000],
              preTokenBalances: [],
              postTokenBalances: [],
            },
          },
        }),
      );
    });

    const tx = await getTransactionWithRetry(config, "testSig12345678901234567890123456789012", 3, 10, fetchImpl as any);
    expect(tx).not.toBeNull();
    expect(callCount).toBe(2);
  });

  it("processes notification, applies Activity Intelligence, and persists to database", async () => {
    const wallet = {
      id: "bae63646-2d3d-4006-a03e-d0f63ad8ca8e",
      address: "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
      checkpoint_signature: null,
    };

    const notification: SolanaLogNotification = {
      signature: "22nq7RFzQhTpCk9UpWPE3FnRw1fuM5PWyqCibv9TrkEgf9nQ7skFCd8L9QVhRWBiKjWsV3xS2tnqwWfj8FaLUNzV",
      slot: 467122382,
      err: { InstructionError: [2, { Custom: 6005 }] },
      logs: ["Program CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaWDAeGnUi5Yn failed: custom program error: 0x1775"],
    };

    // Mock RPC fetcher returning a Raydium CLMM swap where the tracked wallet is observed-only
    const fetchImpl = vi.fn().mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            slot: 467122382,
            blockTime: 1700001000,
            transaction: {
              signatures: [notification.signature],
              message: {
                accountKeys: [
                  { pubkey: "FeePayer111111111111111111111111111111111111", signer: true, writable: true },
                  { pubkey: "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaWDAeGnUi5Yn", signer: false, writable: false },
                  { pubkey: wallet.address, signer: false, writable: false },
                ],
                instructions: [
                  { programId: "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaWDAeGnUi5Yn", accounts: [], data: "" },
                ],
                recentBlockhash: "blockhash1",
              },
            },
            meta: {
              err: { InstructionError: [2, { Custom: 6005 }] },
              fee: 5923,
              logMessages: notification.logs,
              preBalances: [10000000, 500000, 2000000],
              postBalances: [9994077, 500000, 2000000], // tracked wallet delta is 0
              preTokenBalances: [],
              postTokenBalances: [],
            },
          },
        }),
      );
    });

    let upsertPayload: any = null;
    const mockSupabase = {
      from: vi.fn().mockImplementation((table: string) => {
        if (table === "wallet_activity") {
          return {
            upsert: vi.fn().mockImplementation((rows: any) => {
              upsertPayload = rows;
              return {
                select: vi.fn().mockResolvedValue({
                  data: [{ id: "new-row-uuid-1", created_at: "2026-11-10T06:00:00Z" }],
                  error: null,
                }),
              };
            }),
          };
        }
        if (table === "tracked_wallets") {
          return {
            update: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ error: null }),
            }),
          };
        }
        return {};
      }),
    } as any;

    const res = await processLiveNotification(config, wallet, notification, mockSupabase, fetchImpl as any);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.inserted).toBe(true);
    expect(res.row.signature).toBe(notification.signature);
    expect(res.row.status).toBe("failed");
    expect(res.row.classification).toBe("swap");
    expect(res.row.involvement).toBe("OBSERVED_ONLY");
    expect(res.row.wallet_fee_lamports).toBe(0);
    expect(res.row.transaction_fee_lamports).toBe(5923);
    expect(res.row.failure_message).toContain("6005");

    // Verify database payload preserved decoupled fee and envelope
    expect(upsertPayload).not.toBeNull();
    expect(upsertPayload.fee_lamports).toBe(0);
    expect(upsertPayload.token_deltas.intelligence.involvement).toBe("OBSERVED_ONLY");
    expect(upsertPayload.token_deltas.intelligence.transaction_fee_lamports).toBe(5923);
  });
});
