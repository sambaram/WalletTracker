/**
 * CADELYT — Server Functions for Wallet Authentication.
 *
 * Exposes RPC endpoints for browser wallet authentication:
 * 1. getWalletChallengeFn: generates single-use SIWS challenge with nonce.
 * 2. verifyWalletSignatureFn: verifies Ed25519 signature and returns session.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  getWalletAuthChallenge,
  verifyWalletAuthSignature,
} from "./auth.server";

export const getWalletChallengeFn = createServerFn({ method: "POST" })
  .validator((d: unknown) => {
    return z
      .object({
        address: z.string().min(32).max(44),
        domain: z.string().optional(),
        uri: z.string().optional(),
      })
      .parse(d);
  })
  .handler(async ({ data }) => {
    return await getWalletAuthChallenge(data);
  });

export const verifyWalletSignatureFn = createServerFn({ method: "POST" })
  .validator((d: unknown) => {
    return z
      .object({
        address: z.string().min(32).max(44),
        signatureBase58: z.string().min(64),
        message: z.string(),
        nonce: z.string(),
      })
      .parse(d);
  })
  .handler(async ({ data }) => {
    return await verifyWalletAuthSignature(data);
  });
