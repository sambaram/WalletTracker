import { describe, it, expect } from "vitest";
import {
  formatSiwsMessage,
  parseSiwsMessage,
  base58Encode,
  verifyEd25519Signature,
  DEFAULT_STATEMENT,
} from "./crypto";
import { base58Decode } from "../solana";
import crypto from "node:crypto";

describe("Wallet Cryptography & SIWS Verification", () => {
  it("encodes bytes to base58 correctly matching known vectors", () => {
    // Vector 1: empty
    expect(base58Encode(new Uint8Array([]))).toBe("");

    // Vector 2: leading zeros
    const withZeros = new Uint8Array([0, 0, 1]);
    const encodedZeros = base58Encode(withZeros);
    expect(encodedZeros.startsWith("11")).toBe(true);

    // Vector 3: round-trip arbitrary 32-byte public key
    const randomBytes = crypto.randomBytes(32);
    const encoded = base58Encode(randomBytes);
    const decoded = base58Decode(encoded);
    expect(decoded).not.toBeNull();
    expect(Buffer.from(decoded!).equals(randomBytes)).toBe(true);
  });

  it("formats and parses SIWS message adhering to standard format", () => {
    const address = "A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw";
    const nonce = "test-nonce-12345";
    const issuedAt = "2026-11-17T20:00:00.000Z";
    const expirationTime = "2026-11-17T20:05:00.000Z";

    const message = formatSiwsMessage({
      domain: "cadelyt.com",
      address,
      uri: "https://cadelyt.com",
      nonce,
      issuedAt,
      expirationTime,
    });

    expect(message).toContain("cadelyt.com wants you to sign in with your Solana account:");
    expect(message).toContain(address);
    expect(message).toContain(DEFAULT_STATEMENT);
    expect(message).toContain(`Nonce: ${nonce}`);
    expect(message).toContain(`Issued At: ${issuedAt}`);
    expect(message).toContain(`Expiration Time: ${expirationTime}`);

    const parsed = parseSiwsMessage(message);
    expect(parsed).not.toBeNull();
    expect(parsed?.domain).toBe("cadelyt.com");
    expect(parsed?.address).toBe(address);
    expect(parsed?.nonce).toBe(nonce);
    expect(parsed?.issuedAt).toBe(issuedAt);
    expect(parsed?.expirationTime).toBe(expirationTime);
    expect(parsed?.statement).toBe(DEFAULT_STATEMENT);
  });

  it("verifies authentic Ed25519 signatures generated with real keypair", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const rawPubkey = publicKey.export({ type: "spki", format: "der" }).subarray(-32);
    const address = base58Encode(rawPubkey);

    const message = formatSiwsMessage({
      domain: "cadelyt.com",
      address,
      uri: "https://cadelyt.com",
      nonce: "valid-sig-nonce",
      issuedAt: new Date().toISOString(),
    });

    const rawSig = crypto.sign(null, Buffer.from(message), privateKey);
    const signatureBase58 = base58Encode(rawSig);

    const isValid = await verifyEd25519Signature(address, signatureBase58, message);
    expect(isValid).toBe(true);
  });

  it("fails closed on signature tampering or message alteration", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const rawPubkey = publicKey.export({ type: "spki", format: "der" }).subarray(-32);
    const address = base58Encode(rawPubkey);

    const message = formatSiwsMessage({
      domain: "cadelyt.com",
      address,
      uri: "https://cadelyt.com",
      nonce: "tamper-nonce",
      issuedAt: new Date().toISOString(),
    });

    const rawSig = crypto.sign(null, Buffer.from(message), privateKey);
    const signatureBase58 = base58Encode(rawSig);

    // Tampered message
    const tamperedMessage = message.replace("cadelyt.com", "attacker.com");
    const isTamperedValid = await verifyEd25519Signature(address, signatureBase58, tamperedMessage);
    expect(isTamperedValid).toBe(false);

    // Tampered address
    const otherKeyPair = crypto.generateKeyPairSync("ed25519");
    const otherPubkey = otherKeyPair.publicKey.export({ type: "spki", format: "der" }).subarray(-32);
    const otherAddress = base58Encode(otherPubkey);
    const isOtherAddressValid = await verifyEd25519Signature(otherAddress, signatureBase58, message);
    expect(isOtherAddressValid).toBe(false);
  });

  it("fails closed on malformed base58 strings or invalid byte lengths", async () => {
    const badAddress = "not-a-valid-base58!";
    const badSig = "also-invalid";
    const ok = await verifyEd25519Signature(badAddress, badSig, "test");
    expect(ok).toBe(false);
  });
});
