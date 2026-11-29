import { describe, expect, it, vi } from "vitest";
import { VERIFIER_API_BASE } from "./program-verification";
import {
  VERIFIER_TIMEOUT_MS,
  fetchProgramVerificationStatus,
  fetchVerificationJob,
  fetchVerifiedPrograms,
} from "./program-verification.server";

const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const JOB_ID = "3f9c1b5e-2a4d-4c6e-9d31-8a0b5c7e1f42";
const TOKEN_HASH = "435df1e70f1ca6258eb01a4507701688c7f1a22656e3e4ef361db473bf478075";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * Records every requested URL so the tests can prove what was (and was not)
 * sent upstream, without touching the network.
 */
function mockFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response> = () =>
    jsonResponse({}),
) {
  const calls: string[] = [];
  const init: RequestInit[] = [];
  const spy = vi.fn(async (input: RequestInfo | URL, requestInit?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    if (requestInit) init.push(requestInit);
    return handler(url, requestInit);
  });
  return { fetchImpl: spy as unknown as typeof fetch, calls, init, spy };
}

describe("fetchProgramVerificationStatus", () => {
  it("rejects a malformed program id before any upstream call", async () => {
    for (const programId of [
      "",
      "not-a-program",
      TOKEN_PROGRAM_ID.slice(0, 31),
      `${TOKEN_PROGRAM_ID}x`,
    ]) {
      const { fetchImpl, calls } = mockFetch();
      const result = await fetchProgramVerificationStatus(programId, fetchImpl);

      expect(result).toMatchObject({ ok: false, status: 400 });
      expect(result.ok === false && result.error).toMatch(/valid Solana program address/i);
      expect(calls).toEqual([]);
    }
  });

  it("queries /status/<program-id> and normalises the verified payload", async () => {
    const { fetchImpl, calls, init } = mockFetch(() =>
      jsonResponse({
        is_verified: true,
        message: "On chain program verified",
        on_chain_hash: TOKEN_HASH,
        executable_hash: TOKEN_HASH,
        repo_url: "https://github.com/solana-program/token",
        commit: "a94dd19",
        last_verified_at: "2026-06-04T03:10:01.260080",
        is_frozen: true,
        is_closed: false,
      }),
    );

    const result = await fetchProgramVerificationStatus(` ${TOKEN_PROGRAM_ID} `, fetchImpl);

    expect(calls).toEqual([`${VERIFIER_API_BASE}/status/${TOKEN_PROGRAM_ID}`]);
    expect(init[0]?.method).toBe("GET");
    expect(init[0]?.headers).toMatchObject({ accept: "application/json" });
    expect(init[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(result.ok).toBe(true);
    expect(result.ok && result.data).toMatchObject({
      programId: TOKEN_PROGRAM_ID,
      isVerified: true,
      hashComparison: "match",
      isFrozen: true,
      isClosed: false,
    });
  });

  it("maps an upstream 404 to a 404 and a 5xx to a 502 without leaking the upstream URL", async () => {
    const notFound = await fetchProgramVerificationStatus(
      TOKEN_PROGRAM_ID,
      mockFetch(() => jsonResponse({ error: "missing" }, 404)).fetchImpl,
    );
    expect(notFound).toMatchObject({ ok: false, status: 404 });
    expect(notFound.ok === false && notFound.error).toMatch(/no record/i);

    for (const upstreamStatus of [400, 429, 500, 503]) {
      const failed = await fetchProgramVerificationStatus(
        TOKEN_PROGRAM_ID,
        mockFetch(() => jsonResponse({ error: "upstream" }, upstreamStatus)).fetchImpl,
      );
      expect(failed).toMatchObject({ ok: false, status: 502 });
      expect(failed.ok === false && failed.error).not.toContain(VERIFIER_API_BASE);
    }
  });

  it("reports an aborted or timed-out request as 504", async () => {
    const timeoutError = Object.assign(new Error("The operation was aborted"), {
      name: "TimeoutError",
    });
    const timedOut = await fetchProgramVerificationStatus(
      TOKEN_PROGRAM_ID,
      mockFetch(() => {
        throw timeoutError;
      }).fetchImpl,
    );

    expect(timedOut).toMatchObject({ ok: false, status: 504 });
    expect(timedOut.ok === false && timedOut.error).toMatch(/did not answer in time/i);
    expect(VERIFIER_TIMEOUT_MS).toBeGreaterThan(0);
  });

  it("reports an unreachable host as 502", async () => {
    const result = await fetchProgramVerificationStatus(
      TOKEN_PROGRAM_ID,
      mockFetch(() => {
        throw new TypeError("fetch failed");
      }).fetchImpl,
    );

    expect(result).toMatchObject({ ok: false, status: 502 });
    expect(result.ok === false && result.error).toMatch(/Could not reach/i);
  });

  it("rejects unreadable JSON and unexpected payload shapes", async () => {
    const unreadable = await fetchProgramVerificationStatus(
      TOKEN_PROGRAM_ID,
      mockFetch(() => new Response("<!doctype html>", { status: 200 })).fetchImpl,
    );
    expect(unreadable).toMatchObject({ ok: false, status: 502 });
    expect(unreadable.ok === false && unreadable.error).toMatch(/unreadable response/i);

    const unexpected = await fetchProgramVerificationStatus(
      TOKEN_PROGRAM_ID,
      mockFetch(() => jsonResponse([1, 2, 3])).fetchImpl,
    );
    expect(unexpected).toMatchObject({ ok: false, status: 502 });
    expect(unexpected.ok === false && unexpected.error).toMatch(/unexpected status payload/i);
  });
});


describe("fetchVerificationJob", () => {
  it("rejects a non-UUID job id before any upstream call", async () => {
    for (const jobId of ["", "job-1", JOB_ID.replace("-", "")]) {
      const { fetchImpl, calls } = mockFetch();
      const result = await fetchVerificationJob(jobId, fetchImpl);

      expect(result).toMatchObject({ ok: false, status: 400 });
      expect(result.ok === false && result.error).toMatch(/UUID/i);
      expect(calls).toEqual([]);
    }
  });

  it("queries /job/<job-id> and classifies the state", async () => {
    const { fetchImpl, calls } = mockFetch(() =>
      jsonResponse({
        status: "in_progress",
        message: "Building",
        on_chain_hash: "",
        executable_hash: "",
        repo_url: "https://github.com/example/program",
      }),
    );

    const result = await fetchVerificationJob(JOB_ID, fetchImpl);

    expect(calls).toEqual([`${VERIFIER_API_BASE}/job/${JOB_ID}`]);
    expect(result.ok && result.data).toMatchObject({
      jobId: JOB_ID,
      status: "in_progress",
      state: "pending",
      message: "Building",
    });
  });
});

describe("fetchVerifiedPrograms", () => {
  const indexPayload = {
    meta: {
      total: 712,
      page: 1,
      total_pages: 36,
      items_per_page: 20,
      has_next_page: true,
      has_prev_page: false,
    },
    verified_programs: [TOKEN_PROGRAM_ID],
    error: null,
  };

  it("requests the bare endpoint for the default page", async () => {
    const { fetchImpl, calls } = mockFetch(() => jsonResponse(indexPayload));
    const result = await fetchVerifiedPrograms(undefined, fetchImpl);

    expect(calls).toEqual([`${VERIFIER_API_BASE}/verified-programs`]);
    expect(result.ok && result.data.programs).toEqual([TOKEN_PROGRAM_ID]);
  });

  it("appends ?page only above page one", async () => {
    const first = mockFetch(() => jsonResponse(indexPayload));
    await fetchVerifiedPrograms(1, first.fetchImpl);
    expect(first.calls).toEqual([`${VERIFIER_API_BASE}/verified-programs`]);

    const second = mockFetch(() => jsonResponse(indexPayload));
    await fetchVerifiedPrograms(2, second.fetchImpl);
    expect(second.calls).toEqual([`${VERIFIER_API_BASE}/verified-programs?page=2`]);
  });

  it("documents that the upstream service answers page 1 for a page-2 request", async () => {
    const { fetchImpl } = mockFetch(() => jsonResponse(indexPayload));
    const result = await fetchVerifiedPrograms(2, fetchImpl);

    expect(result.ok && result.data.meta.page).toBe(1);
    expect(result.ok && result.data.meta.hasNextPage).toBe(true);
  });

  it("rejects out-of-range pages without a network call", async () => {
    for (const page of [0, -1, 1.5, 1_001, Number.NaN]) {
      const { fetchImpl, calls } = mockFetch();
      const result = await fetchVerifiedPrograms(page, fetchImpl);

      expect(result).toMatchObject({ ok: false, status: 400 });
      expect(calls).toEqual([]);
    }
  });
});
