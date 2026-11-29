/**
 * Solana Verified Builds — shared model for the reproducible-build verifier
 * behind `solana-verify` (`https://verify.osec.io`).
 *
 * The wire format is snake_case, may omit fields entirely, and encodes "absent"
 * as `""`, `null` or even the literal string `"None"` (a real response for a
 * program that publishes a repository but no pinned commit). Every value is
 * therefore narrowed explicitly and nothing is inferred from a missing field.
 *
 * SECURITY: this module is isomorphic and dependency-free on purpose — the
 * browser renders exactly the rules the server applied, so a "verified" badge
 * can never be produced by presentation code alone.
 */

import { isValidSolanaAddress } from "./solana";

/** Host serving the Solana Verified Builds API (mainnet cluster). */
export const VERIFIER_API_BASE = "https://verify.osec.io";

/** Length of the sha256 hex digests the verifier publishes. */
export const VERIFIER_HASH_LENGTH = 64;

/** Upper bound for a page number; the API is read-only and page-scoped. */
export const VERIFIER_MAX_PAGE = 1_000;

const SHA256_HEX = /^[0-9a-f]{64}$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAIVE_TIMESTAMP_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/;

export type HashComparison = "match" | "mismatch" | "unavailable";

export type VerificationJobState = "pending" | "completed" | "failed" | "unknown";

export type VerificationTone = "verified" | "unverified" | "mismatch" | "closed" | "unavailable";

export interface ProgramVerificationStatus {
  programId: string;
  /** As reported upstream; read `hashComparison` before echoing this as proof. */
  isVerified: boolean;
  message: string;
  onChainHash: string;
  executableHash: string;
  hashComparison: HashComparison;
  repoUrl: string;
  commit: string;
  lastVerifiedAt: string;
  isFrozen: boolean;
  isClosed: boolean;
}

export interface VerificationJob {
  jobId: string;
  /** Raw upstream status string (e.g. `"in_progress"`), never guessed. */
  status: string;
  state: VerificationJobState;
  message: string;
  onChainHash: string;
  executableHash: string;
  hashComparison: HashComparison;
  repoUrl: string;
  commit: string;
}

export interface VerifiedProgramsMeta {
  total: number | null;
  page: number | null;
  totalPages: number | null;
  itemsPerPage: number | null;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface VerifiedProgramsPage {
  programs: string[];
  meta: VerifiedProgramsMeta;
}

export interface VerificationVerdict {
  tone: VerificationTone;
  label: string;
  detail: string;
}

/**
 * Result envelope shared by the server client and the server functions: a
 * failure is data (`ok: false`) so "not verified" and "could not check" never
 * collapse into the same UI state.
 */
export type VerifierResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string };

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/**
 * Reads a verifier field as a trimmed string. Empty strings, `null`, and the
 * Rust `Option` debug spelling `"None"` all mean "not reported".
 */
export function readVerifierString(value: unknown): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || trimmed === "None" || trimmed === "null" || trimmed === "undefined") {
      return "";
    }
    return trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function readCount(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 0 ? value : null;
  }
  const raw = readVerifierString(value);
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) return null;
  return parsed;
}

/** A job id is a UUID; anything else is rejected before a network call. */
export function isVerificationJobId(value: string): boolean {
  return UUID_RE.test(value.trim());
}

/**
 * Compares the on-chain executable hash with the reproducible build hash.
 * Either side missing means the comparison cannot be made — never "match".
 */
export function compareBuildHashes(onChainHash: unknown, executableHash: unknown): HashComparison {
  const onChain = readVerifierString(onChainHash).toLowerCase();
  const executable = readVerifierString(executableHash).toLowerCase();
  if (!onChain || !executable) return "unavailable";
  return onChain === executable ? "match" : "mismatch";
}

/** True only for a well-formed sha256 hex digest. Display-only helper. */
export function isVerifierHashShape(value: string): boolean {
  return SHA256_HEX.test(value.trim());
}

/**
 * Normalises `GET /status/<PROGRAM_ID>`. The program id is echoed exactly as
 * validated by the caller so the UI always shows what was asked for.
 */
export function normalizeProgramVerificationStatus(
  programId: string,
  payload: unknown,
): ProgramVerificationStatus {
  const row = asRecord(payload) ?? {};
  const onChainHash = readVerifierString(row["on_chain_hash"]);
  const executableHash = readVerifierString(row["executable_hash"]);
  return {
    programId,
    isVerified: row["is_verified"] === true,
    message: readVerifierString(row["message"]),
    onChainHash,
    executableHash,
    hashComparison: compareBuildHashes(onChainHash, executableHash),
    repoUrl: readVerifierString(row["repo_url"]),
    commit: readVerifierString(row["commit"]),
    lastVerifiedAt: readVerifierString(row["last_verified_at"]),
    isFrozen: row["is_frozen"] === true,
    isClosed: row["is_closed"] === true,
  };
}

/**
 * Maps the raw upstream status onto a closed set of states. Unknown strings
 * stay "unknown" instead of being optimistically treated as complete.
 */
export function classifyJobState(rawStatus: unknown): VerificationJobState {
  const value = readVerifierString(rawStatus).toLowerCase();
  if (!value) return "unknown";
  if (
    value === "queued" ||
    value === "pending" ||
    value === "in_progress" ||
    value === "in-progress" ||
    value === "running" ||
    value === "started" ||
    value === "submitted"
  ) {
    return "pending";
  }
  if (
    value === "completed" ||
    value === "complete" ||
    value === "success" ||
    value === "succeeded" ||
    value === "verified" ||
    value === "done"
  ) {
    return "completed";
  }
  if (
    value === "failed" ||
    value === "error" ||
    value === "errored" ||
    value === "cancelled" ||
    value === "canceled" ||
    value === "timeout" ||
    value === "timed_out"
  ) {
    return "failed";
  }
  return "unknown";
}

/** Normalises `GET /job/<JOB_ID>`. */
export function normalizeVerificationJob(jobId: string, payload: unknown): VerificationJob {
  const row = asRecord(payload) ?? {};
  const status = readVerifierString(row["status"]);
  const onChainHash = readVerifierString(row["on_chain_hash"]);
  const executableHash = readVerifierString(row["executable_hash"]);
  return {
    jobId,
    status: status || "unknown",
    state: classifyJobState(status),
    message: readVerifierString(row["message"]),
    onChainHash,
    executableHash,
    hashComparison: compareBuildHashes(onChainHash, executableHash),
    repoUrl: readVerifierString(row["repo_url"]),
    commit: readVerifierString(row["commit"]),
  };
}
/**
 * Normalises `GET /verified-programs`. Entries that are not base58 32-byte
 * addresses are dropped (and duplicates de-duplicated), so the rendered index
 * can never contain a value that would fail our own program-id validation.
 */
export function normalizeVerifiedProgramsPage(payload: unknown): VerifiedProgramsPage {
  const row = asRecord(payload) ?? {};
  const metaRow = asRecord(row["meta"]) ?? {};
  const rawPrograms = Array.isArray(row["verified_programs"]) ? row["verified_programs"] : [];

  const seen = new Set<string>();
  const programs: string[] = [];
  for (const entry of rawPrograms) {
    const programId = readVerifierString(entry);
    if (!programId || seen.has(programId) || !isValidSolanaAddress(programId)) continue;
    seen.add(programId);
    programs.push(programId);
  }

  return {
    programs,
    meta: {
      total: readCount(metaRow["total"]),
      page: readCount(metaRow["page"]),
      totalPages: readCount(metaRow["total_pages"]),
      itemsPerPage: readCount(metaRow["items_per_page"]),
      hasNextPage: metaRow["has_next_page"] === true,
      hasPrevPage: metaRow["has_prev_page"] === true,
    },
  };
}

/**
 * Returns `value` as an href only when it is an absolute http(s) URL. The
 * repository string is self-reported by whoever uploaded the build metadata, so
 * it is never trusted as a link verbatim.
 */
export function safeExternalHref(value: string): string | null {
  const raw = readVerifierString(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Formats the verifier's naive timestamp (`2026-06-04T03:10:01.260080`) without
 * inventing a timezone offset beyond the UTC contract of the service.
 */
export function formatVerifierTimestamp(value: string): string | null {
  const raw = readVerifierString(value);
  if (!raw) return null;
  const match = NAIVE_TIMESTAMP_RE.exec(raw);
  if (!match) return raw;
  return `${match[1] ?? ""} ${match[2] ?? ""} UTC`.trim();
}

/**
 * Single verdict used by both the server response and the UI badge. Ordering
 * matters: a closed account or a hash mismatch outranks the upstream flag.
 */
export function describeProgramVerification(
  status: ProgramVerificationStatus,
): VerificationVerdict {
  if (status.isClosed) {
    return {
      tone: "closed",
      label: "Program account closed",
      detail: "The on-chain program account is closed, so there is no executable left to compare.",
    };
  }
  if (!status.onChainHash) {
    return {
      tone: "unavailable",
      label: "No on-chain program found",
      detail:
        "The verifier published no on-chain hash for this address. Confirm the program id is deployed and that you are checking the mainnet cluster.",
    };
  }
  if (status.hashComparison === "mismatch") {
    return {
      tone: "mismatch",
      label: "Hashes differ",
      detail:
        "The deployed executable does not match the recorded build hash. Treat this program as unverified regardless of an earlier verification date.",
    };
  }
  if (status.isVerified && status.hashComparison === "match") {
    return {
      tone: "verified",
      label: "Verified build",
      detail:
        "The on-chain executable hash and the reproducible build hash are identical, so the deployed bytecode matches the published source.",
    };
  }
  if (status.isVerified) {
    return {
      tone: "verified",
      label: "Verified build",
      detail:
        "The verifier reports a verified build, but no executable hash was published for a side-by-side comparison.",
    };
  }
  return {
    tone: "unverified",
    label: "Not verified",
    detail:
      "No verified build is recorded for this program, so the deployed bytecode cannot be checked against public source code.",
  };
}

