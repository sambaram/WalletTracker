import { beforeEach, describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  clearRawTransactionCache,
  getTransactionWithRetry,
  processLiveNotification,
} from "./live-activity.server";
import { formatSignedLamportsToSol, normalizeActivity } from "./solana-activity";
import type { RpcConfig, RawTransaction } from "./solana-rpc.server";
import type { SolanaLogNotification } from "./quicknode-wss.server";

describe("Live Activity Processor (live-activity.server.ts)", () => {
  const config: RpcConfig = {
    url: "https://rpc.example.com",
    host: "rpc.example.com",
    timeoutMs: 5000,
  };

  beforeEach(() => {
    clearRawTransactionCache();
  });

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

  it("delivers the same SOL/token delta semantics as the persisted REST representation", async () => {
    const signature =
      "2C1no7CcECXpBhCYHqCYaVofV3eEcA8k4GjkKzaj1oLsF9mXnGNBEaeL5g4Mw5Lt82nsdPt3Ds6SayAL1RP3hNJa";
    const feePayer = "ASxBrscA8wwRGayKU5WKvQfFBndkNThqhHoJcmpQLaqr";
    const mint = "TiMSdJrkVwUpeEWJpuqRvHt4wVS7uH77LbNPGGVJXNw";
    const otherOwner = "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL";
    const jupiter = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";

    const rawTxFixture: RawTransaction = {
      slot: 468070559,
      blockTime: 1_794_388_754,
      transaction: {
        signatures: [signature],
        message: {
          accountKeys: [
            { pubkey: feePayer, signer: true, writable: true },
            {
              pubkey: "TrackedTokenAccount111111111111111111111111",
              signer: false,
              writable: true,
            },
            {
              pubkey: "OtherTokenAccount111111111111111111111111111",
              signer: false,
              writable: true,
            },
            { pubkey: jupiter, signer: false, writable: false },
          ],
          instructions: [{ programId: jupiter, accounts: [], data: "" }],
        },
      },
      meta: {
        err: null,
        fee: 55_777,
        preBalances: [16_263_552_307, 2_039_280, 2_039_280, 1],
        postBalances: [16_870_115_854, 2_039_280, 2_039_280, 1],
        preTokenBalances: [
          {
            accountIndex: 1,
            mint,
            owner: feePayer,
            uiTokenAmount: { amount: "81658579550", decimals: 6, uiAmount: 81_658.57955 },
          },
          {
            accountIndex: 2,
            mint,
            owner: otherOwner,
            uiTokenAmount: { amount: "1000", decimals: 6, uiAmount: 0.001 },
          },
        ],
        postTokenBalances: [
          {
            accountIndex: 1,
            mint,
            owner: feePayer,
            uiTokenAmount: { amount: "0", decimals: 6, uiAmount: null },
          },
          {
            accountIndex: 2,
            mint,
            owner: otherOwner,
            uiTokenAmount: { amount: "2000", decimals: 6, uiAmount: 0.002 },
          },
        ],
      },
    };

    const wallet = {
      id: "bae63646-2d3d-4006-a03e-d0f63ad8ca8e",
      address: feePayer,
      checkpoint_signature: null,
    };
    const notification: SolanaLogNotification = {
      signature,
      slot: 468070559,
      err: null,
      logs: [],
    };

    const fetchImpl = vi.fn().mockImplementation(async () => {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: rawTxFixture }));
    });

    type PersistedActivityPayload = {
      fee_lamports: number | null;
      token_deltas: {
        deltas: Array<{
          mint: string;
          amountDelta: string;
          decimals: number;
          uiAmountDelta: number | null;
        }>;
        intelligence: {
          sol_delta_lamports?: string | null;
          wallet: { sol_delta_lamports?: string | null };
        };
      };
    };

    const captured: { payload: PersistedActivityPayload | null } = { payload: null };
    const mockSupabase = {
      from: vi.fn().mockImplementation((table: string) => {
        if (table === "wallet_activity") {
          return {
            upsert: vi.fn().mockImplementation((row: unknown) => {
              captured.payload = row as PersistedActivityPayload;
              return {
                select: vi.fn().mockResolvedValue({
                  data: [{ id: "live-l1b-row", created_at: "2026-11-11T09:00:00Z" }],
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
    } as unknown as SupabaseClient;

    const res = await processLiveNotification(
      config,
      wallet,
      notification,
      mockSupabase,
      fetchImpl,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // Live SSE representation.
    expect(res.row.sol_delta_lamports).toBe("606619324");
    expect(formatSignedLamportsToSol(res.row.sol_delta_lamports)).toBe("+0.606619324 SOL");
    expect(res.row.is_fee_payer).toBe(true);
    expect(res.row.wallet_fee_lamports).toBe(55_777);
    expect(res.row.transaction_fee_lamports).toBe(55_777);
    expect(res.row.token_metadata_status).toBe("complete");
    expect(res.row.token_deltas).toEqual([
      { mint, amountDelta: "-81658579550", decimals: 6, uiAmountDelta: -81_658.57955 },
    ]);

    // Persisted REST representation derives the same values from the same fixture.
    const rest = normalizeActivity(
      { signature, slot: 468070559, err: null },
      rawTxFixture,
      feePayer,
    );
    expect(rest).not.toBeNull();
    expect(rest!.intelligence.sol_delta_lamports).toBe(res.row.sol_delta_lamports);
    expect(rest!.intelligence.wallet_fee_lamports).toBe(res.row.wallet_fee_lamports);
    expect(rest!.intelligence.transaction_fee_lamports).toBe(res.row.transaction_fee_lamports);
    expect(rest!.token_deltas).toEqual(res.row.token_deltas);
    expect(rest!.token_metadata_status).toBe(res.row.token_metadata_status);

    const payload = captured.payload;
    expect(payload).not.toBeNull();
    if (!payload) return;
    expect(payload.fee_lamports).toBe(55_777);
    expect(payload.token_deltas.intelligence.sol_delta_lamports).toBe("606619324");
    expect(payload.token_deltas.intelligence.wallet.sol_delta_lamports).toBe("606619324");
    expect(payload.token_deltas.deltas).toEqual(res.row.token_deltas);
  });

  it("never advances the durable sync checkpoint on live ingestion", async () => {
    const signature = "5LiveNoCheckpoint111111111111111111111111111111111111";
    const address = "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9";
    const wallet = {
      id: "bae63646-2d3d-4006-a03e-d0f63ad8ca8e",
      address,
      checkpoint_signature: null,
    };
    const notification: SolanaLogNotification = {
      signature,
      slot: 9001,
      err: null,
      logs: [],
    };

    const fetchImpl = vi.fn().mockImplementation(async () =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            slot: 9001,
            blockTime: 1_700_000_000,
            transaction: {
              signatures: [signature],
              message: {
                accountKeys: [{ pubkey: address, signer: true, writable: true }],
                instructions: [],
              },
            },
            meta: {
              err: null,
              fee: 5_000,
              preBalances: [100_000],
              postBalances: [95_000],
              preTokenBalances: [],
              postTokenBalances: [],
            },
          },
        }),
      ),
    );

    const updateSpy = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
    });
    const upsertSpy = vi.fn().mockReturnValue({
      select: vi.fn().mockResolvedValue({
        data: [{ id: "live-no-checkpoint", created_at: "2026-11-11T10:00:00Z" }],
        error: null,
      }),
    });
    const mockSupabase = {
      from: vi.fn().mockImplementation((table: string) => {
        if (table === "wallet_activity") return { upsert: upsertSpy };
        if (table === "tracked_wallets") return { update: updateSpy };
        return {};
      }),
    } as unknown as SupabaseClient;

    const res = await processLiveNotification(
      config,
      wallet,
      notification,
      mockSupabase,
      fetchImpl,
    );
    expect(res.ok).toBe(true);
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    // Historical sync owns the checkpoint; live insertion must never touch it.
    expect(updateSpy).not.toHaveBeenCalled();

    // A duplicate/out-of-order replay is equally unable to move it.
    const replay = await processLiveNotification(
      config,
      wallet,
      notification,
      mockSupabase,
      fetchImpl,
    );
    expect(replay.ok).toBe(true);
    expect(updateSpy).not.toHaveBeenCalled();
  });
});
