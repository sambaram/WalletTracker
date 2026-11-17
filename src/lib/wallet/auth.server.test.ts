import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  getWalletAuthChallenge,
  verifyWalletAuthSignature,
  _resetChallengeStore,
  CHALLENGE_TTL_MS,
} from "./auth.server";
import { base58Encode } from "./crypto";
import crypto from "node:crypto";

function generateTestWallet() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const rawPubkey = publicKey.export({ type: "spki", format: "der" }).subarray(-32);
  const address = base58Encode(rawPubkey);
  return { publicKey, privateKey, address };
}

describe("SIWS Server-Side Authentication & Session Bridging", () => {
  beforeEach(() => {
    _resetChallengeStore();
    vi.restoreAllMocks();
  });

  it("issues a valid SIWS challenge bound to address and domain", async () => {
    const wallet = generateTestWallet();
    const challenge = await getWalletAuthChallenge({
      address: wallet.address,
      domain: "cadelyt.com",
    });

    expect(challenge.address).toBe(wallet.address);
    expect(challenge.domain).toBe("cadelyt.com");
    expect(challenge.nonce).toBeDefined();
    expect(challenge.message).toContain("cadelyt.com wants you to sign in with your Solana account:");
    expect(challenge.message).toContain(wallet.address);
    expect(challenge.message).toContain(`Nonce: ${challenge.nonce}`);

    const issuedMs = new Date(challenge.issuedAt).getTime();
    const expiresMs = new Date(challenge.expiresAt).getTime();
    expect(expiresMs - issuedMs).toBe(CHALLENGE_TTL_MS);
  });

  it("fails challenge issuance on malformed Solana address", async () => {
    await expect(
      getWalletAuthChallenge({ address: "invalid-address" }),
    ).rejects.toThrow("Invalid Solana address");
  });

  it("authenticates a valid signed challenge successfully", async () => {
    const wallet = generateTestWallet();
    const challenge = await getWalletAuthChallenge({
      address: wallet.address,
      domain: "cadelyt.com",
    });

    const rawSig = crypto.sign(null, Buffer.from(challenge.message), wallet.privateKey);
    const signatureBase58 = base58Encode(rawSig);

    const result = await verifyWalletAuthSignature(
      {
        address: wallet.address,
        signatureBase58,
        message: challenge.message,
        nonce: challenge.nonce,
      },
      { expectedDomain: "cadelyt.com" },
    );

    expect(result.success).toBe(true);
    expect(result.session).toBeDefined();
    expect(result.session?.user.walletAddress).toBe(wallet.address);
    expect(result.session?.user.email).toBe(`${wallet.address.toLowerCase()}@wallet.cadelyt.com`);
  });

  it("prevents replay attacks by atomically rejecting reused nonces", async () => {
    const wallet = generateTestWallet();
    const challenge = await getWalletAuthChallenge({
      address: wallet.address,
      domain: "cadelyt.com",
    });

    const rawSig = crypto.sign(null, Buffer.from(challenge.message), wallet.privateKey);
    const signatureBase58 = base58Encode(rawSig);

    // First attempt succeeds
    const firstRes = await verifyWalletAuthSignature({
      address: wallet.address,
      signatureBase58,
      message: challenge.message,
      nonce: challenge.nonce,
    });
    expect(firstRes.success).toBe(true);

    // Second attempt with the same nonce MUST fail (atomic consumption)
    const secondRes = await verifyWalletAuthSignature({
      address: wallet.address,
      signatureBase58,
      message: challenge.message,
      nonce: challenge.nonce,
    });
    expect(secondRes.success).toBe(false);
    expect(secondRes.error).toBe("nonce_not_found");
  });

  it("rejects expired challenges", async () => {
    const wallet = generateTestWallet();
    const challenge = await getWalletAuthChallenge({
      address: wallet.address,
    });

    const rawSig = crypto.sign(null, Buffer.from(challenge.message), wallet.privateKey);
    const signatureBase58 = base58Encode(rawSig);

    // Fast-forward time past 5 minutes
    vi.setSystemTime(Date.now() + 6 * 60 * 1000);

    const res = await verifyWalletAuthSignature({
      address: wallet.address,
      signatureBase58,
      message: challenge.message,
      nonce: challenge.nonce,
    });

    expect(res.success).toBe(false);
    expect(res.error).toBe("nonce_expired");
  });

  it("rejects domain mismatch (phishing defense)", async () => {
    const wallet = generateTestWallet();
    const challenge = await getWalletAuthChallenge({
      address: wallet.address,
      domain: "evil-cadelyt.com",
    });

    const rawSig = crypto.sign(null, Buffer.from(challenge.message), wallet.privateKey);
    const signatureBase58 = base58Encode(rawSig);

    const res = await verifyWalletAuthSignature(
      {
        address: wallet.address,
        signatureBase58,
        message: challenge.message,
        nonce: challenge.nonce,
      },
      { expectedDomain: "cadelyt.com" }, // Client expects legitimate domain
    );

    expect(res.success).toBe(false);
    expect(res.error).toBe("domain_mismatch");
  });

  it("rejects address mismatch when signature belongs to a different wallet", async () => {
    const walletA = generateTestWallet();
    const walletB = generateTestWallet();

    const challengeA = await getWalletAuthChallenge({
      address: walletA.address,
    });

    // Wallet B signs challenge issued for Wallet A
    const rawSigB = crypto.sign(null, Buffer.from(challengeA.message), walletB.privateKey);
    const signatureBase58 = base58Encode(rawSigB);

    const res = await verifyWalletAuthSignature({
      address: walletB.address, // Submitting as wallet B
      signatureBase58,
      message: challengeA.message,
      nonce: challengeA.nonce,
    });

    expect(res.success).toBe(false);
    expect(res.error).toBe("address_mismatch");
  });
});
