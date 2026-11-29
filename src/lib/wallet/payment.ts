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
import { USDC_DECIMALS, USDC_MINT } from "../plans";
import { getAvailableWallets } from "./standard";
import type { WalletProvider } from "./types";

/** Solana System Program ID in base58: 11111111111111111111111111111111 (32 zero bytes) */
export const SYSTEM_PROGRAM_ID_BASE58 = "11111111111111111111111111111111";

/** SPL Token program ID in base58. */
export const SPL_TOKEN_PROGRAM_ID_BASE58 = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

/** Public mainnet endpoint used only to obtain a recent blockhash before wallet approval. */
export const SOLANA_MAINNET_RPC_URL = "https://api.mainnet-beta.solana.com";

const RPC_TIMEOUT_MS = 10_000;

export interface PaymentInvoice {
  id: string;
  /** Base units of `asset`: lamports for SOL, micro-USDC (6 decimals) for USDC. */
  amount_lamports: string;
  recipient_address: string;
  network: string;
  /** Server-issued settlement asset. Only SOL and USDC are accepted. */
  asset?: "sol" | "usdc";
}

export interface PayInvoiceWithWalletInput {
  invoice: PaymentInvoice;
  wallet: WalletProvider;
  fetchImpl?: typeof fetch;
  rpcUrl?: string;
  getBlockhash?: () => Promise<{ ok: boolean; blockhash?: string; error?: string }>;
  onSubmitted?: (signature: string) => void;
}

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
export function buildNativeSolTransferTransaction(
  params: SolTransferTransactionParams,
): Uint8Array {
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
  if (!blockhashBytes || blockhashBytes.length !== 32)
    throw new Error("Invalid recentBlockhash bytes");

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
    1 +
      accountIndicesLength.length +
      accountIndices.length +
      instructionDataLength.length +
      instructionData.length,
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

  const txBytes = new Uint8Array(
    numSignatures.length + placeholderSignature.length + message.length,
  );
  let txOffset = 0;
  txBytes.set(numSignatures, txOffset);
  txOffset += numSignatures.length;
  txBytes.set(placeholderSignature, txOffset);
  txOffset += placeholderSignature.length;
  txBytes.set(message, txOffset);

  // Attach web3.js duck-type properties and methods so any wallet extension
  // (Phantom, Solflare, Backpack) expecting a Transaction instance with .serialize() succeeds.
  // CRITICAL: Do NOT set `version: undefined` on this object! In Solana wallet adapters and
  // Phantom, `'version' in tx` is used as the type guard for isVersionedTransaction. Setting
  // `version: undefined` causes `'version' in tx` to evaluate to true, crashing Phantom with
  // "Cannot read properties of undefined (reading 'version')".
  const feePayerObj = {
    toBase58: () => fromPubkey,
    toBytes: () => fromBytes,
  };
  Object.assign(txBytes, {
    serialize: (_config?: unknown) => txBytes,
    serializeMessage: () => message,
    signatures: [{ publicKey: feePayerObj, signature: null }],
    feePayer: feePayerObj,
    instructions: [],
    recentBlockhash,
  });

  return txBytes;
}

export interface SplTransferCheckedTransactionParams {
  fromOwner: string;
  sourceTokenAccount: string;
  mint: string;
  destinationTokenAccount: string;
  amountBaseUnits: bigint;
  decimals: number;
  recentBlockhash: string;
}

/**
 * Builds a raw Solana wire transaction for SPL Token `transferChecked`
 * (instruction 12). Account order follows the runtime message rules:
 *   [owner (signer, writable), source (writable), destination (writable),
 *    mint (readonly), token program (readonly)]
 * Header: 1 required signature, 0 readonly signed, 2 readonly unsigned.
 */
export function buildSplTransferCheckedTransaction(
  params: SplTransferCheckedTransactionParams,
): Uint8Array {
  const {
    fromOwner,
    sourceTokenAccount,
    mint,
    destinationTokenAccount,
    amountBaseUnits,
    decimals,
    recentBlockhash,
  } = params;

  const addresses: ReadonlyArray<readonly [string, string]> = [
    ["owner", fromOwner],
    ["source token account", sourceTokenAccount],
    ["mint", mint],
    ["destination token account", destinationTokenAccount],
  ];
  for (const [label, value] of addresses) {
    if (!isValidSolanaAddress(value)) {
      throw new Error(`Invalid ${label} address: ${value}`);
    }
  }
  if (!isValidSolanaAddress(recentBlockhash)) {
    throw new Error("Invalid recentBlockhash");
  }
  if (amountBaseUnits <= 0n) {
    throw new Error(`Invalid token amount: ${amountBaseUnits}. Must be positive.`);
  }
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    throw new Error(`Invalid token decimals: ${decimals}`);
  }

  const ownerBytes = base58Decode(fromOwner);
  const sourceBytes = base58Decode(sourceTokenAccount);
  const destinationBytes = base58Decode(destinationTokenAccount);
  const mintBytes = base58Decode(mint);
  const tokenProgramBytes = base58Decode(SPL_TOKEN_PROGRAM_ID_BASE58);
  const blockhashBytes = base58Decode(recentBlockhash);
  if (
    !ownerBytes ||
    ownerBytes.length !== 32 ||
    !sourceBytes ||
    sourceBytes.length !== 32 ||
    !destinationBytes ||
    destinationBytes.length !== 32 ||
    !mintBytes ||
    mintBytes.length !== 32 ||
    !tokenProgramBytes ||
    tokenProgramBytes.length !== 32 ||
    !blockhashBytes ||
    blockhashBytes.length !== 32
  ) {
    throw new Error("Invalid Solana public key bytes");
  }

  // Instruction data: u8 12 (TransferChecked) + u64 amount + u8 decimals.
  const instructionData = new Uint8Array(10);
  instructionData[0] = 12;
  instructionData.set(u64ToLeBytes(amountBaseUnits), 1);
  instructionData[9] = decimals;

  // Instruction accounts: source, mint, destination, owner.
  const accountIndices = new Uint8Array([1, 3, 2, 0]);
  const accountIndicesLength = encodeCompactU16(accountIndices.length);
  const instructionDataLength = encodeCompactU16(instructionData.length);

  const compiledInstruction = new Uint8Array(
    1 +
      accountIndicesLength.length +
      accountIndices.length +
      instructionDataLength.length +
      instructionData.length,
  );
  let offset = 0;
  compiledInstruction[offset++] = 4; // token program index
  compiledInstruction.set(accountIndicesLength, offset);
  offset += accountIndicesLength.length;
  compiledInstruction.set(accountIndices, offset);
  offset += accountIndices.length;
  compiledInstruction.set(instructionDataLength, offset);
  offset += instructionDataLength.length;
  compiledInstruction.set(instructionData, offset);

  // Header: [signatures = 1, readonly signed = 0, readonly unsigned = 2]
  const header = new Uint8Array([1, 0, 2]);

  const numAccounts = encodeCompactU16(5);
  const accountsTable = new Uint8Array(160);
  accountsTable.set(ownerBytes, 0);
  accountsTable.set(sourceBytes, 32);
  accountsTable.set(destinationBytes, 64);
  accountsTable.set(mintBytes, 96);
  accountsTable.set(tokenProgramBytes, 128);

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

  const numSignatures = encodeCompactU16(1);
  const placeholderSignature = new Uint8Array(64);
  const txBytes = new Uint8Array(
    numSignatures.length + placeholderSignature.length + message.length,
  );
  let txOffset = 0;
  txBytes.set(numSignatures, txOffset);
  txOffset += numSignatures.length;
  txBytes.set(placeholderSignature, txOffset);
  txOffset += placeholderSignature.length;
  txBytes.set(message, txOffset);

  // Same duck-type surface as the native-SOL builder so Phantom/Solflare treat
  // the payload as a transaction with a fee payer.
  const feePayerObj = {
    toBase58: () => fromOwner,
    toBytes: () => ownerBytes,
  };
  Object.assign(txBytes, {
    serialize: (_config?: unknown) => txBytes,
    serializeMessage: () => message,
    signatures: [{ publicKey: feePayerObj, signature: null }],
    feePayer: feePayerObj,
    instructions: [],
    recentBlockhash,
  });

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
  if (!wallet.isConnected()) {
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
    if (!res.signature?.trim()) {
      throw new Error("Wallet did not return a transaction signature.");
    }
    return res.signature;
  }

  throw new Error("Connected wallet does not support signAndSendTransaction.");
}

export interface UsdcTokenAccount {
  address: string;
  amountBaseUnits: bigint;
}

type TokenAccountsByOwnerPayload = {
  error?: { message?: unknown };
  result?: {
    value?: Array<{
      pubkey?: unknown;
      account?: {
        data?: {
          parsed?: {
            info?: {
              mint?: unknown;
              owner?: unknown;
              tokenAmount?: { amount?: unknown; decimals?: unknown };
            };
          };
        };
      };
    }>;
  };
};

/**
 * Finds the connected wallet's USDC token account (largest balance) and proves
 * it is owned by that wallet. The server verifier independently proves the
 * destination and the mint; this lookup only builds the correct instruction.
 */
export async function findUsdcTokenAccount(
  ownerAddress: string,
  options: {
    rpcUrl?: string | undefined;
    fetchImpl?: typeof fetch | undefined;
    minAmountBaseUnits?: bigint | undefined;
  } = {},
): Promise<UsdcTokenAccount> {
  if (!isValidSolanaAddress(ownerAddress)) {
    throw new Error("Invalid wallet address.");
  }

  const targetRpc = options.rpcUrl || getConfiguredRpcUrl();
  const payload = await requestSolanaRpc<TokenAccountsByOwnerPayload>(
    "getTokenAccountsByOwner",
    [ownerAddress, { mint: USDC_MINT }, { encoding: "jsonParsed" }],
    targetRpc,
    options.fetchImpl,
  );
  if (payload.error?.message) {
    throw new Error("Could not read your USDC token account.");
  }

  const accounts = Array.isArray(payload.result?.value) ? payload.result.value : [];
  let best: UsdcTokenAccount | null = null;
  for (const entry of accounts) {
    const info = entry?.account?.data?.parsed?.info;
    if (info?.mint !== USDC_MINT || info?.owner !== ownerAddress) continue;
    const rawAmount = info?.tokenAmount?.amount;
    if (typeof rawAmount !== "string" || !/^\d+$/.test(rawAmount)) continue;
    if (typeof entry.pubkey !== "string" || !isValidSolanaAddress(entry.pubkey)) continue;
    const amountBaseUnits = BigInt(rawAmount);
    if (!best || amountBaseUnits > best.amountBaseUnits) {
      best = { address: entry.pubkey, amountBaseUnits };
    }
  }

  if (!best) {
    throw new Error("This wallet has no USDC token account. Add USDC to the wallet before paying.");
  }
  if (
    typeof options.minAmountBaseUnits === "bigint" &&
    best.amountBaseUnits < options.minAmountBaseUnits
  ) {
    throw new Error("Not enough USDC in this wallet for the invoice.");
  }
  return best;
}

export interface ExecuteUsdcCheckoutInput {
  wallet: WalletProvider;
  destinationTokenAccount: string;
  amountBaseUnits: bigint;
  recentBlockhash: string;
  rpcUrl?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
}

/** Coordinates wallet approval for an SPL USDC `transferChecked` payment. */
export async function signAndSubmitUsdcPayment(input: ExecuteUsdcCheckoutInput): Promise<string> {
  const { wallet, destinationTokenAccount, amountBaseUnits, recentBlockhash } = input;
  const account = wallet.account;
  if (!account) {
    throw new Error("Wallet is not connected.");
  }
  if (!wallet.isConnected()) {
    throw new Error("Wallet is not connected.");
  }
  if (!isValidSolanaAddress(destinationTokenAccount)) {
    throw new Error("The server issued an invalid USDC recipient.");
  }
  if (amountBaseUnits <= 0n) {
    throw new Error("The server issued an invalid invoice amount.");
  }

  const usdcAccount = await findUsdcTokenAccount(account.address, {
    rpcUrl: input.rpcUrl,
    fetchImpl: input.fetchImpl,
    minAmountBaseUnits: amountBaseUnits,
  });

  const rawTx = buildSplTransferCheckedTransaction({
    fromOwner: account.address,
    sourceTokenAccount: usdcAccount.address,
    mint: USDC_MINT,
    destinationTokenAccount,
    amountBaseUnits,
    decimals: USDC_DECIMALS,
    recentBlockhash,
  });

  if (typeof wallet.signAndSendTransaction === "function") {
    const res = await wallet.signAndSendTransaction(rawTx);
    if (!res.signature?.trim()) {
      throw new Error("Wallet did not return a transaction signature.");
    }
    return res.signature;
  }

  throw new Error("Connected wallet does not support signAndSendTransaction.");
}

function getConfiguredRpcUrl(): string {
  const configured = import.meta.env["VITE_SOLANA_RPC_URL"] as string | undefined;
  return configured?.trim() || SOLANA_MAINNET_RPC_URL;
}

async function requestSolanaRpc<T>(
  method: string,
  params: unknown[],
  rpcUrl: string,
  fetchImpl?: typeof fetch,
): Promise<T> {
  const rpcFetch = fetchImpl ?? globalThis.fetch?.bind(globalThis);
  if (typeof rpcFetch !== "function") {
    throw new Error("Solana RPC is unavailable. Please use the external wallet flow.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);

  try {
    const response = await rpcFetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Solana RPC returned HTTP ${response.status}.`);
    }

    return (await response.json()) as T;
  } catch (error) {
    if ((error as Error)?.name === "AbortError") {
      throw new Error("Solana RPC timed out. Please retry or use the external wallet flow.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches a recent mainnet blockhash. Checkout must fail closed when the RPC is
 * unavailable or returns malformed data because a stale blockhash cannot be signed safely.
 */
export async function fetchRecentBlockhash(
  rpcUrl?: string,
  fetchImpl?: typeof fetch,
  getBlockhashServer?: () => Promise<{ ok: boolean; blockhash?: string; error?: string }>,
): Promise<string> {
  // 1. If getBlockhashServer function is supplied, invoke it (calls backend RPC without CORS 403)
  if (getBlockhashServer) {
    try {
      const res = await getBlockhashServer();
      if (res?.ok && res.blockhash) {
        const decoded = base58Decode(res.blockhash);
        if (decoded && decoded.length === 32) {
          return res.blockhash;
        }
      }
    } catch (err) {
      console.warn("getBlockhashServer query failed, trying fallback mechanisms:", err);
    }
  }

  // 2. Direct serverFn call fallback
  try {
    const { getSolanaRecentBlockhash } = await import("../billing.functions");
    const serverFnRes = await getSolanaRecentBlockhash();
    if (serverFnRes?.ok && serverFnRes.blockhash) {
      const decoded = base58Decode(serverFnRes.blockhash);
      if (decoded && decoded.length === 32) {
        return serverFnRes.blockhash;
      }
    }
  } catch (err) {
    console.warn("Direct getSolanaRecentBlockhash call failed:", err);
  }

  // 3. Fallback: try requestSolanaRpc if rpcUrl or configured URL is provided
  const targetRpc = rpcUrl || getConfiguredRpcUrl();
  try {
    const payload = await requestSolanaRpc<{
      error?: { message?: unknown };
      result?: { value?: { blockhash?: unknown } };
    }>("getLatestBlockhash", [{ commitment: "confirmed" }], targetRpc, fetchImpl);
    const blockhash = payload.result?.value?.blockhash;
    const decoded = typeof blockhash === "string" ? base58Decode(blockhash) : null;

    if (typeof blockhash === "string" && decoded && decoded.length === 32) {
      return blockhash;
    }
  } catch (err) {
    console.warn("Direct RPC blockhash fetch failed:", err);
  }

  throw new Error(
    "Unable to obtain a recent Solana blockhash. Please try again or use the external payment flow.",
  );
}

/** Waits for on-chain confirmation before the server-side verifier is invoked. */
export async function waitForTransactionConfirmation(
  signature: string,
  rpcUrl: string = getConfiguredRpcUrl(),
  fetchImpl?: typeof fetch,
  timeoutMs = 15_000,
  pollIntervalMs = 1_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() <= deadline) {
    try {
      const payload = await requestSolanaRpc<{
        error?: { message?: unknown };
        result?: {
          value?: Array<{
            err?: unknown;
            confirmationStatus?: "processed" | "confirmed" | "finalized";
          } | null>;
        };
      }>(
        "getSignatureStatuses",
        [[signature], { searchTransactionHistory: false }],
        rpcUrl,
        fetchImpl,
      );

      if (payload.error?.message) {
        break;
      }
      if (Array.isArray(payload.result?.value)) {
        const status = payload.result.value[0];
        if (status?.err) {
          throw new Error("The transaction failed on-chain.");
        }
        if (
          status?.confirmationStatus === "confirmed" ||
          status?.confirmationStatus === "finalized"
        ) {
          return;
        }
      }
    } catch (rpcErr) {
      // Browser RPC may return 403 or rate-limit; break out gracefully so server settlement can verify
      console.warn("Client RPC confirmation notice:", rpcErr);
      break;
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollIntervalMs, remaining)));
  }
}

function rawWalletLooksConnected(walletName: string): boolean {
  if (typeof window === "undefined") return false;

  const name = walletName.toLowerCase();
  const raw = name.includes("phantom")
    ? window.phantom?.solana || window.solana
    : name.includes("solflare")
      ? window.solflare
      : name.includes("backpack")
        ? window.backpack
        : null;

  return raw?.["isConnected"] === true;
}

/**
 * Resolves a wallet that the user already connected in the header or sign-in modal.
 * The adapter is hydrated through connect() so the billing flow uses the current account.
 */
export async function getConnectedWallet(): Promise<WalletProvider | null> {
  if (typeof window === "undefined") return null;

  const available = getAvailableWallets();

  // 1. First prioritize wallets that already report connected
  for (const wallet of available) {
    if (rawWalletLooksConnected(wallet.name)) {
      if (wallet.adapter.account && wallet.adapter.isConnected()) {
        return wallet.adapter;
      }
      try {
        await wallet.adapter.connect();
        if (wallet.adapter.account && wallet.adapter.isConnected()) {
          return wallet.adapter;
        }
      } catch {
        // try next
      }
    }
  }

  // 2. Fallback: prompt connect on any available installed wallet adapter
  for (const wallet of available) {
    try {
      await wallet.adapter.connect();
      if (wallet.adapter.account && wallet.adapter.isConnected()) {
        return wallet.adapter;
      }
    } catch {
      // try next
    }
  }

  return null;
}

/**
 * Executes the complete client half of checkout using only server-issued invoice fields.
 */
export async function payInvoiceWithWallet(input: PayInvoiceWithWalletInput): Promise<string> {
  const { invoice, wallet, fetchImpl, rpcUrl, getBlockhash, onSubmitted } = input;

  if (invoice.network !== "mainnet-beta") {
    throw new Error(`Unsupported payment network: ${invoice.network}.`);
  }
  if (!isValidSolanaAddress(invoice.recipient_address)) {
    throw new Error("The server issued an invalid invoice recipient.");
  }

  const asset = invoice.asset ?? "sol";
  if (asset !== "sol" && asset !== "usdc") {
    throw new Error("Unsupported payment asset. Pay with SOL or USDC.");
  }

  let amountBaseUnits: bigint;
  try {
    amountBaseUnits = BigInt(invoice.amount_lamports);
  } catch {
    throw new Error("The server issued an invalid invoice amount.");
  }
  if (amountBaseUnits <= 0n) {
    throw new Error("The server issued an invalid invoice amount.");
  }

  const recentBlockhash = await fetchRecentBlockhash(rpcUrl, fetchImpl, getBlockhash);
  const signature =
    asset === "usdc"
      ? await signAndSubmitUsdcPayment({
          wallet,
          destinationTokenAccount: invoice.recipient_address,
          amountBaseUnits,
          recentBlockhash,
          rpcUrl,
          fetchImpl,
        })
      : await signAndSubmitSolPayment({
          wallet,
          invoiceId: invoice.id,
          recipientAddress: invoice.recipient_address,
          amountLamports: amountBaseUnits,
          recentBlockhash,
        });
  onSubmitted?.(signature);

  // Attempt client confirmation check; if browser RPC is restricted, pass signature to server settlement
  try {
    await waitForTransactionConfirmation(signature, rpcUrl, fetchImpl, 15_000);
  } catch (confError) {
    console.warn(
      "Client-side confirmation notice (submitting signature directly to server):",
      confError,
    );
  }

  return signature;
}
