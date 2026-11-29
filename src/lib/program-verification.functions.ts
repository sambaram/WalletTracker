/**
 * Typed server functions for the Solana Verified Builds checker.
 *
 * The verifier API exposes no browser CORS surface and its payloads are
 * untyped, so every lookup is proxied here: zod bounds the input, the server
 * module validates it again before any network call, and the response arrives
 * already normalised (see `./program-verification.ts`).
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  VERIFIER_MAX_PAGE,
  type ProgramVerificationStatus,
  type VerificationJob,
  type VerifiedProgramsPage,
  type VerifierResult,
} from "./program-verification";

export type {
  ProgramVerificationStatus,
  VerificationJob,
  VerifiedProgramsPage,
  VerifierResult,
};

/** A base58 program address is 32–44 characters. */
const programIdSchema = z.string().trim().min(32).max(44);
/** A verification job id is a UUID (36 characters). */
const jobIdSchema = z.string().trim().length(36);

const checkProgramInputSchema = z.object({ programId: programIdSchema }).strict();
const jobInputSchema = z.object({ jobId: jobIdSchema }).strict();
const verifiedProgramsInputSchema = z
  .object({ page: z.number().int().min(1).max(VERIFIER_MAX_PAGE).optional() })
  .strict();

/**
 * `GET /status/<PROGRAM_ID>` — is this deployed program verified, and do its
 * on-chain and executable hashes agree?
 *
 * The server-only module is imported inside the handler so the client bundle
 * never pulls `program-verification.server.ts` (import-protection turns that
 * into a build error).
 */
export const checkProgramVerification = createServerFn({ method: "GET" })
  .validator((data: unknown) => checkProgramInputSchema.parse(data))
  .handler(async ({ data }): Promise<VerifierResult<ProgramVerificationStatus>> => {
    const { fetchProgramVerificationStatus } = await import("./program-verification.server");
    return fetchProgramVerificationStatus(data.programId);
  });

/** `GET /job/<JOB_ID>` — state of one remote build job. */
export const lookupVerificationJob = createServerFn({ method: "GET" })
  .validator((data: unknown) => jobInputSchema.parse(data))
  .handler(async ({ data }): Promise<VerifierResult<VerificationJob>> => {
    const { fetchVerificationJob } = await import("./program-verification.server");
    return fetchVerificationJob(data.jobId);
  });

/** `GET /verified-programs` — the verifier's public index of verified builds. */
export const listVerifiedPrograms = createServerFn({ method: "GET" })
  .validator((data: unknown) => verifiedProgramsInputSchema.parse(data ?? {}))
  .handler(async ({ data }): Promise<VerifierResult<VerifiedProgramsPage>> => {
    const { fetchVerifiedPrograms } = await import("./program-verification.server");
    return fetchVerifiedPrograms(data.page);
  });
