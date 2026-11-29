/**
 * Server-only client for the Solana Verified Builds API (`verify.osec.io`), the
 * service behind `solana-verify verify-from-repo` / `solana-verify remote`.
 *
 * Routes consumed (all unauthenticated, GET, JSON):
 *   - `/status/<PROGRAM_ID>`    — on-chain hash, executable hash, repo, commit
 *   - `/job/<JOB_ID>`           — remote build job state
 *   - `/verified-programs`      — paginated index of verified program ids
 *
 * Design rules:
 *   - The browser never talks to the verifier directly: the API sends no CORS
 *     headers for arbitrary origins and its payloads are untyped.
 *   - Inputs are validated *before* the network call, so a malformed address can
 *     never consume an upstream request (upstream answers 400 and logs noise).
 *   - Failures are returned as data, never thrown, so the UI can distinguish
 *     "not verified" from "could not check".
 *   - Errors expose only coarse reasons and an upstream status code; no URL,
 *     query string or upstream body is echoed back.
 */

import { isValidSolanaAddress } from "./solana";
import {
  VERIFIER_API_BASE,
  VERIFIER_MAX_PAGE,
  isVerificationJobId,
  normalizeProgramVerificationStatus,
  normalizeVerifiedProgramsPage,
  normalizeVerificationJob,
  type ProgramVerificationStatus,
  type VerificationJob,
  type VerifiedProgramsPage,
  type VerifierResult,
} from "./program-verification";

/** Upper bound for one verifier request; the API is usually answered in <1s. */
export const VERIFIER_TIMEOUT_MS = 8_000;

export type { VerifierResult };

type FetchImpl = typeof fetch;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function fetchVerifierJson(
  path: string,
  fetchImpl: FetchImpl,
): Promise<VerifierResult<unknown>> {
  let response: Response;
  try {
    response = await fetchImpl(`${VERIFIER_API_BASE}${path}`, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(VERIFIER_TIMEOUT_MS),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    const timedOut = name === "TimeoutError" || name === "AbortError";
    return {
      ok: false,
      status: timedOut ? 504 : 502,
      error: timedOut
        ? "The verification service did not answer in time. Try again in a moment."
        : "Could not reach the verification service. Try again in a moment.",
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      status: response.status === 404 ? 404 : 502,
      error:
        response.status === 404
          ? "The verification service has no record for that request."
          : "The verification service rejected the request right now. Try again in a moment.",
    };
  }

  try {
    return { ok: true, data: (await response.json()) as unknown };
  } catch {
    return {
      ok: false,
      status: 502,
      error: "The verification service returned an unreadable response.",
    };
  }
}

/**
 * Checks one deployed program: is it verified, and do the on-chain and
 * executable hashes agree?
 */
export async function fetchProgramVerificationStatus(
  programIdInput: string,
  fetchImpl: FetchImpl = fetch,
): Promise<VerifierResult<ProgramVerificationStatus>> {
  const programId = programIdInput.trim();
  if (!isValidSolanaAddress(programId)) {
    return {
      ok: false,
      status: 400,
      error: "Enter a valid Solana program address (base58, 32 bytes).",
    };
  }

  const result = await fetchVerifierJson(
    `/status/${encodeURIComponent(programId)}`,
    fetchImpl,
  );
  if (!result.ok) return result;

  if (!isObject(result.data)) {
    return {
      ok: false,
      status: 502,
      error: "The verification service returned an unexpected status payload.",
    };
  }

  return { ok: true, data: normalizeProgramVerificationStatus(programId, result.data) };
}

/** Looks up a remote verification job by id (UUID). */
export async function fetchVerificationJob(
  jobIdInput: string,
  fetchImpl: FetchImpl = fetch,
): Promise<VerifierResult<VerificationJob>> {
  const jobId = jobIdInput.trim();
  if (!isVerificationJobId(jobId)) {
    return {
      ok: false,
      status: 400,
      error: "Enter a verification job id (UUID), e.g. 3f9c1b5e-2a4d-4c6e-9d31-8a0b5c7e1f42.",
    };
  }

  const result = await fetchVerifierJson(`/job/${encodeURIComponent(jobId)}`, fetchImpl);
  if (!result.ok) return result;

  if (!isObject(result.data)) {
    return {
      ok: false,
      status: 502,
      error: "The verification service returned an unexpected job payload.",
    };
  }

  return { ok: true, data: normalizeVerificationJob(jobId, result.data) };
}

/**
 * Reads the verified-program index. The upstream service currently answers page
 * one for every `page` value, so the returned `meta.page` is what was actually
 * served — callers must display it rather than the page they asked for.
 */
export async function fetchVerifiedPrograms(
  pageInput: number | undefined,
  fetchImpl: FetchImpl = fetch,
): Promise<VerifierResult<VerifiedProgramsPage>> {
  const requestedPage = pageInput ?? 1;
  if (
    !Number.isInteger(requestedPage) ||
    requestedPage < 1 ||
    requestedPage > VERIFIER_MAX_PAGE
  ) {
    return {
      ok: false,
      status: 400,
      error: `Page must be a whole number between 1 and ${VERIFIER_MAX_PAGE}.`,
    };
  }

  const path = requestedPage === 1 ? "/verified-programs" : `/verified-programs?page=${requestedPage}`;
  const result = await fetchVerifierJson(path, fetchImpl);
  if (!result.ok) return result;

  if (!isObject(result.data)) {
    return {
      ok: false,
      status: 502,
      error: "The verification service returned an unexpected index payload.",
    };
  }

  return { ok: true, data: normalizeVerifiedProgramsPage(result.data) };
}
