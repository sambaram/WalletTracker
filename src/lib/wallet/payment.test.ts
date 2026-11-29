import { describe, it, expect, vi } from "vitest";
import {
  encodeCompactU16,
  u32ToLeBytes,
  u64ToLeBytes,
  buildNativeSolTransferTransaction,
  buildSplTransferCheckedTransaction,
  signAndSubmitSolPayment,
  SYSTEM_PROGRAM_ID_BASE58,
} from "./payment";
import { base58Decode } from "../solana";
import { base58Encode } from "./crypto";
import crypto from "node:crypto";
import type { WalletProvider } from "./types";

function generateTestAddress(): string {
  const bytes = crypto.randomBytes(32);
  return base58Encode(bytes);
}

describe("Solana Wire Transaction Serializer & Payment Flow", () => {
  it("encodes compact-u16 integers correctly", () => {
    // 0 -> [0]
    expect(Array.from(encodeCompactU16(0))).toEqual([0]);
    // 1 -> [1]
    expect(Array.from(encodeCompactU16(1))).toEqual([1]);
    // 127 -> [127]
    expect(Array.from(encodeCompactU16(127))).toEqual([127]);
    // 128 -> [128, 1]
    expect(Array.from(encodeCompactU16(128))).toEqual([128, 1]);
    // 300 -> [172, 2]
    expect(Array.from(encodeCompactU16(300))).toEqual([172, 2]);
  });

  it("encodes little-endian integers correctly for 0.05 SOL (50,000,000 lamports)", () => {
    const lamports = 50_000_000n; // 0x02faf080
    const bytes = u64ToLeBytes(lamports);
    expect(bytes.length).toBe(8);
    // 0x02faf080 in little-endian: 0x80, 0xf0, 0xfa, 0x02, 0, 0, 0, 0
    expect(Array.from(bytes)).toEqual([0x80, 0xf0, 0xfa, 0x02, 0, 0, 0, 0]);

    const instructionType = u32ToLeBytes(2);
    expect(Array.from(instructionType)).toEqual([2, 0, 0, 0]);
  });

  it("builds a standards-compliant native SOL transfer wire transaction", () => {
    const fromPubkey = generateTestAddress();
    const toPubkey = "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw";
    const lamports = 50_000_000n;
    const recentBlockhash = generateTestAddress();

    const txBytes = buildNativeSolTransferTransaction({
      fromPubkey,
      toPubkey,
      lamports,
      recentBlockhash,
    });

    expect(txBytes).toBeInstanceOf(Uint8Array);
    expect(txBytes.length).toBeGreaterThan(150);

    // First byte is compact-u16 count of signatures = 1
    expect(txBytes[0]).toBe(1);

    // Next 64 bytes are the placeholder signature
    const signaturePlaceholder = txBytes.slice(1, 65);
    expect(signaturePlaceholder.every((b) => b === 0)).toBe(true);

    // Message begins at byte 65
    // Header: [1, 0, 1]
    expect(txBytes[65]).toBe(1); // num_required_signatures
    expect(txBytes[66]).toBe(0); // num_readonly_signed
    expect(txBytes[67]).toBe(1); // num_readonly_unsigned

    // Number of accounts = 3
    expect(txBytes[68]).toBe(3);

    // Accounts table contains from, to, system program
    const fromBytes = base58Decode(fromPubkey)!;
    const toBytes = base58Decode(toPubkey)!;
    const sysBytes = new Uint8Array(32);

    const accountsSlice = txBytes.slice(69, 69 + 96);
    expect(Buffer.from(accountsSlice.slice(0, 32)).equals(Buffer.from(fromBytes))).toBe(true);
    expect(Buffer.from(accountsSlice.slice(32, 64)).equals(Buffer.from(toBytes))).toBe(true);
    expect(Buffer.from(accountsSlice.slice(64, 96)).equals(Buffer.from(sysBytes))).toBe(true);
  });

  it("fails closed on invalid lamports or malformed addresses", () => {
    const valid = generateTestAddress();

    expect(() =>
      buildNativeSolTransferTransaction({
        fromPubkey: "invalid",
        toPubkey: valid,
        lamports: 50_000_000n,
        recentBlockhash: valid,
      }),
    ).toThrow("Invalid sender address");

    expect(() =>
      buildNativeSolTransferTransaction({
        fromPubkey: valid,
        toPubkey: "invalid",
        lamports: 50_000_000n,
        recentBlockhash: valid,
      }),
    ).toThrow("Invalid recipient address");

    expect(() =>
      buildNativeSolTransferTransaction({
        fromPubkey: valid,
        toPubkey: valid,
        lamports: 0n,
        recentBlockhash: valid,
      }),
    ).toThrow("Invalid lamport amount");
  });

  it("executes checkout with connected wallet provider and returns tx signature", async () => {
    const fromPubkey = generateTestAddress();
    const toPubkey = "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw";
    const recentBlockhash = generateTestAddress();
    const mockTxSignature =
      "5j7sMockSignature1111111111111111111111111111111111111111111111111111111111111111111";

    const mockWallet: WalletProvider = {
      name: "Phantom",
      account: {
        address: fromPubkey,
        publicKey: base58Decode(fromPubkey)!,
      },
      isConnected: () => true,
      connect: vi.fn(),
      disconnect: vi.fn(),
      signMessage: vi.fn(),
      signAndSendTransaction: vi.fn().mockResolvedValue({ signature: mockTxSignature }),
    };

    const sig = await signAndSubmitSolPayment({
      wallet: mockWallet,
      invoiceId: "inv-12345",
      recipientAddress: toPubkey,
      amountLamports: 50_000_000n,
      recentBlockhash,
    });

    expect(sig).toBe(mockTxSignature);
    expect(mockWallet.signAndSendTransaction).toHaveBeenCalledTimes(1);
  });

  it("fails checkout if wallet is disconnected", async () => {
    const mockWallet: WalletProvider = {
      name: "Phantom",
      account: null,
      isConnected: () => false,
      connect: vi.fn(),
      disconnect: vi.fn(),
      signMessage: vi.fn(),
    };

    await expect(
      signAndSubmitSolPayment({
        wallet: mockWallet,
        invoiceId: "inv-12345",
        recipientAddress: "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw",
        amountLamports: 50_000_000n,
        recentBlockhash: generateTestAddress(),
      }),
    ).rejects.toThrow("Wallet is not connected.");
  });

  it("handles Phantom signAndSendTransaction that invokes t.serialize()", async () => {
    const fromPubkey = generateTestAddress();
    const toPubkey = "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw";
    const recentBlockhash = generateTestAddress();
    const mockTxSignature =
      "5j7sMockSignature1111111111111111111111111111111111111111111111111111111111111111111";

    const phantomRaw = {
      isPhantom: true,
      isConnected: true,
      publicKey: { toBase58: () => fromPubkey, toBytes: () => base58Decode(fromPubkey)! },
      connect: vi.fn().mockResolvedValue({ publicKey: { toBase58: () => fromPubkey } }),
      disconnect: vi.fn(),
      signAndSendTransaction: vi.fn((tx: any) => {
        if (typeof tx?.serialize !== "function") {
          throw new TypeError("t.serialize is not a function");
        }
        const bytes = tx.serialize();
        expect(bytes).toBeInstanceOf(Uint8Array);
        return Promise.resolve({ signature: mockTxSignature });
      }),
    };

    (globalThis as any).window = { phantom: { solana: phantomRaw } };
    const { getAvailableWallets } = await import("./standard");
    const wallets = getAvailableWallets();
    const phantom = wallets.find((w) => w.name === "Phantom");
    expect(phantom).toBeDefined();

    await phantom!.adapter.connect();

    const sig = await signAndSubmitSolPayment({
      wallet: phantom!.adapter,
      invoiceId: "inv-test",
      recipientAddress: toPubkey,
      amountLamports: 50_000_000n,
      recentBlockhash,
    });

    expect(sig).toBe(mockTxSignature);
    expect(phantomRaw.signAndSendTransaction).toHaveBeenCalledTimes(1);
  });
});

describe("SPL USDC transferChecked serializer", () => {
  it("builds a 5-account transferChecked message with USDC decimals", () => {
    const owner = generateTestAddress();
    const source = generateTestAddress();
    const destination = generateTestAddress();
    const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    const tokenProgram = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
    const recentBlockhash = generateTestAddress();
    const amount = 49_000_000n;

    const txBytes = buildSplTransferCheckedTransaction({
      fromOwner: owner,
      sourceTokenAccount: source,
      mint,
      destinationTokenAccount: destination,
      amountBaseUnits: amount,
      decimals: 6,
      recentBlockhash,
    });

    expect(txBytes[0]).toBe(1);
    expect(txBytes.slice(1, 65).every((b) => b === 0)).toBe(true);
    // Header: 1 signature, 0 readonly signed, 2 readonly unsigned.
    expect(txBytes[65]).toBe(1);
    expect(txBytes[66]).toBe(0);
    expect(txBytes[67]).toBe(2);
    expect(txBytes[68]).toBe(5);

    const accounts = txBytes.slice(69, 69 + 160);
    const expectedOrder = [owner, source, destination, mint, tokenProgram].map((address) =>
      base58Decode(address)!,
    );
    for (let i = 0; i < 5; i++) {
      const slice = accounts.slice(i * 32, i * 32 + 32);
      expect(Buffer.from(slice).equals(Buffer.from(expectedOrder[i]!))).toBe(true);
    }

    // Instruction data is the final 10 bytes: type 12, u64 amount, decimals 6.
    const data = txBytes.slice(-10);
    expect(data[0]).toBe(12);
    expect(Array.from(data.slice(1, 9))).toEqual(Array.from(u64ToLeBytes(amount)));
    expect(data[9]).toBe(6);
  });

  it("fails closed on a non-positive amount or bad decimals", () => {
    const address = generateTestAddress();
    expect(() =>
      buildSplTransferCheckedTransaction({
        fromOwner: address,
        sourceTokenAccount: address,
        mint: address,
        destinationTokenAccount: address,
        amountBaseUnits: 0n,
        decimals: 6,
        recentBlockhash: address,
      }),
    ).toThrow("Invalid token amount");
    expect(() =>
      buildSplTransferCheckedTransaction({
        fromOwner: address,
        sourceTokenAccount: address,
        mint: address,
        destinationTokenAccount: address,
        amountBaseUnits: 1n,
        decimals: 999,
        recentBlockhash: address,
      }),
    ).toThrow("Invalid token decimals");
  });
});
