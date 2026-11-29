import { describe, expect, it } from "vitest";
import {
  classifyJobState,
  compareBuildHashes,
  describeProgramVerification,
  formatVerifierTimestamp,
  isVerificationJobId,
  isVerifierHashShape,
  normalizeProgramVerificationStatus,
  normalizeVerificationJob,
  normalizeVerifiedProgramsPage,
  readVerifierString,
  safeExternalHref,
} from "./program-verification";

/** Verified Solana Token program — a real `/status` response. */
const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const ORCA_WHIRLPOOL_ID = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
const METAPLEX_ID = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";

const TOKEN_HASH = "435df1e70f1ca6258eb01a4507701688c7f1a22656e3e4ef361db473bf478075";
const OTHER_HASH = "6877a5b732b3494b828a324ec846d526d962223959534dbaf4209e0da3b2d6a9";

const VERIFIED_PAYLOAD = {
  is_verified: true,
  message: "On chain program verified",
  on_chain_hash: TOKEN_HASH,
  executable_hash: TOKEN_HASH,
  repo_url: "https://github.com/solana-program/token/tree/a94dd19750dc3b2409f73e15bb74754935b2a489",
  commit: "a94dd19750dc3b2409f73e15bb74754935b2a489",
  last_verified_at: "2026-06-04T03:10:01.260080",
  is_frozen: true,
  is_closed: false,
} as const;

describe("readVerifierString", () => {
  it("treats every spelling of absent as empty", () => {
    for (const value of [undefined, null, "", "   ", "None", "null", "undefined", 0 / 0, {}, []]) {
      expect(readVerifierString(value)).toBe("");
    }
  });

  it("keeps real values and trims them", () => {
    expect(readVerifierString("  a94dd19  ")).toBe("a94dd19");
    expect(readVerifierString(0)).toBe("0");
    expect(readVerifierString(712)).toBe("712");
  });

  it("does not stringify booleans into a fake commit", () => {
    expect(readVerifierString(true)).toBe("");
  });
});

describe("compareBuildHashes", () => {
  it("matches identical hashes regardless of case", () => {
    expect(compareBuildHashes(TOKEN_HASH, TOKEN_HASH.toUpperCase())).toBe("match");
  });

  it("reports a mismatch when both hashes exist and differ", () => {
    expect(compareBuildHashes(TOKEN_HASH, OTHER_HASH)).toBe("mismatch");
  });

  it("never claims a match when either side is missing", () => {
    expect(compareBuildHashes(TOKEN_HASH, "")).toBe("unavailable");
    expect(compareBuildHashes("", TOKEN_HASH)).toBe("unavailable");
    expect(compareBuildHashes("None", null)).toBe("unavailable");
  });
});

describe("isVerifierHashShape", () => {
  it("accepts a 64-character hex digest only", () => {
    expect(isVerifierHashShape(TOKEN_HASH)).toBe(true);
    expect(isVerifierHashShape(TOKEN_HASH.slice(0, 63))).toBe(false);
    expect(isVerifierHashShape("z".repeat(64))).toBe(false);
    expect(isVerifierHashShape("")).toBe(false);
  });
});

describe("normalizeProgramVerificationStatus", () => {
  it("normalises a verified program", () => {
    const status = normalizeProgramVerificationStatus(TOKEN_PROGRAM_ID, VERIFIED_PAYLOAD);

    expect(status).toMatchObject({
      programId: TOKEN_PROGRAM_ID,
      isVerified: true,
      onChainHash: TOKEN_HASH,
      executableHash: TOKEN_HASH,
      hashComparison: "match",
      commit: "a94dd19750dc3b2409f73e15bb74754935b2a489",
      lastVerifiedAt: "2026-06-04T03:10:01.260080",
      isFrozen: true,
      isClosed: false,
    });
    expect(describeProgramVerification(status)).toMatchObject({
      tone: "verified",
      label: "Verified build",
    });
  });

  it("keeps a self-reported repository but does not read it as verification", () => {
    const status = normalizeProgramVerificationStatus(ORCA_WHIRLPOOL_ID, {
      is_verified: false,
      message: "On chain program not verified",
      on_chain_hash: OTHER_HASH,
      executable_hash: "",
      repo_url: "https://github.com/orca-so/whirlpools",
      commit: "None",
      last_verified_at: null,
    });

    expect(status.isVerified).toBe(false);
    expect(status.repoUrl).toBe("https://github.com/orca-so/whirlpools");
    expect(status.commit).toBe("");
    expect(status.lastVerifiedAt).toBe("");
    expect(status.hashComparison).toBe("unavailable");
    expect(describeProgramVerification(status).label).toBe("Not verified");
  });


  it("outranks an old verification date when the hashes disagree", () => {
    const status = normalizeProgramVerificationStatus(METAPLEX_ID, {
      is_verified: false,
      message: "On chain program not verified",
      on_chain_hash: OTHER_HASH,
      executable_hash: TOKEN_HASH,
      repo_url: "https://github.com/Ellipsis-Labs/phoenix-v1",
      commit: "",
      last_verified_at: "2025-11-17T18:08:28.823785",
      is_frozen: true,
    });

    expect(status.lastVerifiedAt).toBe("2025-11-17T18:08:28.823785");
    expect(describeProgramVerification(status)).toMatchObject({
      tone: "mismatch",
      label: "Hashes differ",
    });
  });

  it("reports a closed program before anything else", () => {
    const status = normalizeProgramVerificationStatus(TOKEN_PROGRAM_ID, {
      ...VERIFIED_PAYLOAD,
      is_closed: true,
    });

    expect(describeProgramVerification(status)).toMatchObject({
      tone: "closed",
      label: "Program account closed",
    });
  });

  it("warns when the verified flag is set but no executable hash exists", () => {
    const status = normalizeProgramVerificationStatus(TOKEN_PROGRAM_ID, {
      is_verified: true,
      on_chain_hash: TOKEN_HASH,
      executable_hash: "",
    });

    expect(status.hashComparison).toBe("unavailable");
    expect(describeProgramVerification(status)).toMatchObject({
      tone: "verified",
      label: "Verified build",
    });
    expect(describeProgramVerification(status).detail).toMatch(/no executable hash/i);
  });

  it("treats an empty, null, or non-object payload as an unknown program", () => {
    for (const payload of [{}, null, undefined, "boom", [1, 2, 3]]) {
      const status = normalizeProgramVerificationStatus(TOKEN_PROGRAM_ID, payload);
      expect(status.isVerified).toBe(false);
      expect(status.onChainHash).toBe("");
      expect(status.isFrozen).toBe(false);
      expect(status.isClosed).toBe(false);
      expect(describeProgramVerification(status)).toMatchObject({
        tone: "unavailable",
        label: "No on-chain program found",
      });
    }
  });

  it("only accepts a literal boolean true for the flags", () => {
    const status = normalizeProgramVerificationStatus(TOKEN_PROGRAM_ID, {
      is_verified: "true",
      is_frozen: 1,
      is_closed: "false",
    });

    expect(status.isVerified).toBe(false);
    expect(status.isFrozen).toBe(false);
    expect(status.isClosed).toBe(false);
  });
});

describe("classifyJobState and normalizeVerificationJob", () => {
  it.each([
    ["in_progress", "pending"],
    ["queued", "pending"],
    ["submitted", "pending"],
    ["COMPLETED", "completed"],
    ["success", "completed"],
    ["failed", "failed"],
    ["timed_out", "failed"],
    ["waiting_for_worker", "unknown"],
    ["", "unknown"],
    [null, "unknown"],
  ])("classifies %s as %s", (raw, expected) => {
    expect(classifyJobState(raw)).toBe(expected);
  });

  it("keeps the verifier's not-found answer as unknown", () => {
    const job = normalizeVerificationJob("00000000-0000-4000-8000-000000000000", {
      status: "unknown",
      message: "Job not found",
      on_chain_hash: "",
      executable_hash: "",
      repo_url: "",
    });

    expect(job.state).toBe("unknown");
    expect(job.message).toBe("Job not found");
    expect(job.hashComparison).toBe("unavailable");
  });

  it("normalises a finished job with matching hashes", () => {
    const job = normalizeVerificationJob("3f9c1b5e-2a4d-4c6e-9d31-8a0b5c7e1f42", {
      status: "completed",
      message: "Verification successful",
      on_chain_hash: TOKEN_HASH,
      executable_hash: TOKEN_HASH.toUpperCase(),
      repo_url: "https://github.com/solana-program/token",
      commit: "a94dd19",
    });

    expect(job).toMatchObject({
      jobId: "3f9c1b5e-2a4d-4c6e-9d31-8a0b5c7e1f42",
      state: "completed",
      hashComparison: "match",
      commit: "a94dd19",
    });
  });

  it("never invents a status when the payload is empty", () => {
    const job = normalizeVerificationJob("3f9c1b5e-2a4d-4c6e-9d31-8a0b5c7e1f42", null);

    expect(job.status).toBe("unknown");
    expect(job.state).toBe("unknown");
    expect(job.message).toBe("");
  });
});

describe("normalizeVerifiedProgramsPage", () => {
  it("keeps valid program ids and reports the served page metadata", () => {
    const page = normalizeVerifiedProgramsPage({
      meta: {
        total: 712,
        page: 1,
        total_pages: 36,
        items_per_page: 20,
        has_next_page: true,
        has_prev_page: false,
      },
      verified_programs: [
        TOKEN_PROGRAM_ID,
        ORCA_WHIRLPOOL_ID,
        TOKEN_PROGRAM_ID,
        "not-an-address",
        "",
        null,
      ],
      error: null,
    });

    expect(page.programs).toEqual([TOKEN_PROGRAM_ID, ORCA_WHIRLPOOL_ID]);
    expect(page.meta).toEqual({
      total: 712,
      page: 1,
      totalPages: 36,
      itemsPerPage: 20,
      hasNextPage: true,
      hasPrevPage: false,
    });
  });

  it("coerces numeric strings but rejects nonsense counts", () => {
    const page = normalizeVerifiedProgramsPage({
      meta: { total: "712", page: "2", total_pages: -1, items_per_page: 1.5 },
      verified_programs: [],
    });

    expect(page.meta.total).toBe(712);
    expect(page.meta.page).toBe(2);
    expect(page.meta.totalPages).toBeNull();
    expect(page.meta.itemsPerPage).toBeNull();
  });

  it("returns an empty index for a broken payload", () => {
    for (const payload of [null, undefined, "nope", 42, { verified_programs: "nope" }]) {
      const page = normalizeVerifiedProgramsPage(payload);
      expect(page.programs).toEqual([]);
      expect(page.meta.total).toBeNull();
      expect(page.meta.hasNextPage).toBe(false);
      expect(page.meta.hasPrevPage).toBe(false);
    }
  });

  it("does not trust truthy non-boolean pagination flags", () => {
    const page = normalizeVerifiedProgramsPage({
      meta: { has_next_page: "true", has_prev_page: 1 },
      verified_programs: [TOKEN_PROGRAM_ID],
    });

    expect(page.meta.hasNextPage).toBe(false);
    expect(page.meta.hasPrevPage).toBe(false);
  });
});

describe("isVerificationJobId", () => {
  it("accepts UUIDs (with surrounding whitespace) only", () => {
    expect(isVerificationJobId("3f9c1b5e-2a4d-4c6e-9d31-8a0b5c7e1f42")).toBe(true);
    expect(isVerificationJobId("  3F9C1B5E-2A4D-4C6E-9D31-8A0B5C7E1F42  ")).toBe(true);
    expect(isVerificationJobId("3f9c1b5e2a4d4c6e9d318a0b5c7e1f42")).toBe(false);
    expect(isVerificationJobId("not-a-job")).toBe(false);
    expect(isVerificationJobId("")).toBe(false);
  });
});

describe("safeExternalHref", () => {
  it("allows absolute http(s) links", () => {
    expect(safeExternalHref("https://github.com/solana-program/token")).toBe(
      "https://github.com/solana-program/token",
    );
    expect(safeExternalHref(" http://example.com/a ")).toBe("http://example.com/a");
  });

  it("rejects every other scheme and malformed value", () => {
    for (const value of [
      "",
      "None",
      "github.com/solana-program/token",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "ftp://example.com/repo",
    ]) {
      expect(safeExternalHref(value)).toBeNull();
    }
  });
});

describe("formatVerifierTimestamp", () => {
  it("formats the verifier's naive timestamp as UTC", () => {
    expect(formatVerifierTimestamp("2026-06-04T03:10:01.260080")).toBe("2026-06-04 03:10:01 UTC");
    expect(formatVerifierTimestamp("2025-11-17T18:08:28.823785Z")).toBe("2025-11-17 18:08:28 UTC");
  });

  it("returns null for absent timestamps and passes unknown shapes through", () => {
    expect(formatVerifierTimestamp("")).toBeNull();
    expect(formatVerifierTimestamp("None")).toBeNull();
    expect(formatVerifierTimestamp("yesterday")).toBe("yesterday");
  });
});
