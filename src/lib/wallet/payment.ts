/**
 * CADELYT — Native SOL Wire Transaction Serializer & Checkout Flow.
 *
 * Implements:
 * 1. Standards-compliant Solana binary wire transaction serializer for native SOL `system::transfer`.
 * 2. Deterministic binary encoding without floating point math.
 * 3. Compact-u16 and little-endian integer formatting per Solana wire specification.
 * 4. High-level wallet checkout executor connecting invoice generation, wallet signature, and server settlement.
 */

import { base58Decode, isValidSolanaAddress } from "../solana";
import { base58Encode } from "./crypto";
import type { WalletProvider } from "./types";

/** Solana System Program ID in base58: 11111111111111111111111111111111 (32 zero bytes) */
export const SYSTEM_PROGRAM_ID_BASE58 = "11111111111111111111111111111111";

/** Encodes an integer as a Solana compact-u16 byte sequence */
export function encodeCompactU16(val: number): Uint8Array {
  const bytes: number[] = [];
  let rem = val;
  while (rem >= 0x80) {
    bytes.push((rem & 0x7f) | 0x80);
    rem >>= 7;
  }
  bytes.push(rem & 0x7f);
  return new Uint8Array(bytes);
}

/** Encodes a 32-bit unsigned integer in little-endian format */
export function u32ToLeBytes(val: number): Uint8Array {
  const buf = new Uint8Array(4);
  buf[0] = val & 0xff;
  buf[1] = (val >> 8) & 0xff;
  buf[2] = (val >> 16) & 0xff;
  buf[3] = (val >> 24) & 0xff;
  return buf;
}

/** Encodes a 64-bit unsigned integer (bigint) in little-endian format */
export function u64ToLeBytes(lamports: bigint): Uint8Array {
  const buf = new Uint8Array(8);
  let rem = BigInt(lamports);
  for (let i = 0; i < 8; i++) {
    buf[i] = Number(rem & 0xffn);
    rem >>= 8n;
  }
  return buf;
}

export interface SolTransferTransactionParams {
  fromPubkey: string;
  toPubkey: string;
  lamports: bigint;
  recentBlockhash: string;
}

/**
 * Builds a raw binary Solana wire transaction for a native SOL transfer (`SystemProgram.transfer`).
 * Follows the Solana Message and Transaction binary wire specification.
 */
export function buildNativeSolTransferTransaction(params: SolTransferTransactionParams): Uint8Array {
  const { fromPubkey, toPubkey, lamports, recentBlockhash } = params;

  if (!isValidSolanaAddress(fromPubkey)) {
    throw new Error(`Invalid sender address: ${fromPubkey}`);
  }
  if (!isValidSolanaAddress(toPubkey)) {
    throw new Error(`Invalid recipient address: ${toPubkey}`);
  }
  if (lamports <= 0n) {
    throw new Error(`Invalid lamport amount: ${lamports}. Must be positive.`);
  }

  const fromBytes = base58Decode(fromPubkey);
  const toBytes = base58Decode(toPubkey);
  // System Program public key is 32 zero bytes by Solana specification
  const systemProgramBytes = new Uint8Array(32);
  const blockhashBytes = base58Decode(recentBlockhash);

  if (!fromBytes || fromBytes.length !== 32) throw new Error("Invalid fromPubkey bytes");
  if (!toBytes || toBytes.length !== 32) throw new Error("Invalid toPubkey bytes");
  if (!blockhashBytes || blockhashBytes.length !== 32) throw new Error("Invalid recentBlockhash bytes");

  // 1. Instruction Data: u32 type (2 = SystemProgram Transfer) + u64 lamports
  const instructionType = u32ToLeBytes(2);
  const lamportBytes = u64ToLeBytes(lamports);
  const instructionData = new Uint8Array(12);
  instructionData.set(instructionType, 0);
  instructionData.set(lamportBytes, 4);

  // 2. Compiled Instruction:
  // program_id_index: 2 (System Program)
  // account_indices: [0, 1] (from index 0, to index 1)
  // data: 12 bytes
  const instructionDataLength = encodeCompactU16(instructionData.length);
  const accountIndices = new Uint8Array([0, 1]);
  const accountIndicesLength = encodeCompactU16(accountIndices.length);

  const compiledInstruction = new Uint8Array(
    1 + accountIndicesLength.length + accountIndices.length + instructionDataLength.length + instructionData.length,
  );
  let offset = 0;
  compiledInstruction[offset++] = 2; // program_id_index in account keys table
  compiledInstruction.set(accountIndicesLength, offset);
  offset += accountIndicesLength.length;
  compiledInstruction.set(accountIndices, offset);
  offset += accountIndices.length;
  compiledInstruction.set(instructionDataLength, offset);
  offset += instructionDataLength.length;
  compiledInstruction.set(instructionData, offset);

  // 3. Message Header:
  // [num_required_signatures = 1, num_readonly_signed = 0, num_readonly_unsigned = 1 (System Program)]
  const header = new Uint8Array([1, 0, 1]);

  // 4. Account Keys (3 accounts: from, to, system program)
  const numAccounts = encodeCompactU16(3);
  const accountsTable = new Uint8Array(96);
  accountsTable.set(fromBytes, 0);
  accountsTable.set(toBytes, 32);
  accountsTable.set(systemProgramBytes, 64);

  // 5. Assemble Message:
  // header + numAccounts + accountsTable + recentBlockhash + numInstructions + compiledInstruction
  const numInstructions = encodeCompactU16(1);
  const messageLength =
    header.length +
    numAccounts.length +
    accountsTable.length +
    blockhashBytes.length +
    numInstructions.length +
    compiledInstruction.length;

  const message = new Uint8Array(messageLength);
  let mOffset = 0;
  message.set(header, mOffset);
  mOffset += header.length;
  message.set(numAccounts, mOffset);
  mOffset += numAccounts.length;
  message.set(accountsTable, mOffset);
  mOffset += accountsTable.length;
  message.set(blockhashBytes, mOffset);
  mOffset += blockhashBytes.length;
  message.set(numInstructions, mOffset);
  mOffset += numInstructions.length;
  message.set(compiledInstruction, mOffset);

  // 6. Assemble Full Wire Transaction:
  // numSignatures (1) + placeholder empty signature (64 bytes) + message
  const numSignatures = encodeCompactU16(1);
  const placeholderSignature = new Uint8Array(64);

  const txBytes = new Uint8Array(numSignatures.length + placeholderSignature.length + message.length);
  let txOffset = 0;
  txBytes.set(numSignatures, txOffset);
  txOffset += numSignatures.length;
  txBytes.set(placeholderSignature, txOffset);
  txOffset += placeholderSignature.length;
  txBytes.set(message, txOffset);

  return txBytes;
}

export interface ExecuteCheckoutInput {
  wallet: WalletProvider;
  invoiceId: string;
  recipientAddress: string;
  amountLamports: bigint | string;
  recentBlockhash: string;
}

/**
 * Coordinates wallet approval and returns the submitted on-chain transaction signature.
 */
export async function signAndSubmitSolPayment(input: ExecuteCheckoutInput): Promise<string> {
  const { wallet, recipientAddress, amountLamports, recentBlockhash } = input;

  const account = wallet.account;
  if (!account) {
    throw new Error("Wallet is not connected.");
  }

  const lamports = typeof amountLamports === "bigint" ? amountLamports : BigInt(amountLamports);

  const rawTx = buildNativeSolTransferTransaction({
    fromPubkey: account.address,
    toPubkey: recipientAddress,
    lamports,
    recentBlockhash,
  });

  if (typeof wallet.signAndSendTransaction === "function") {
    const res = await wallet.signAndSendTransaction(rawTx);
    return res.signature;
  }

  throw new Error("Connected wallet does not support signAndSendTransaction.");
}
