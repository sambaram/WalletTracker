import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ProgramVerificationPanel } from "./ProgramVerificationPanel";
import * as verificationFunctions from "@/lib/program-verification.functions";
import type { ProgramVerificationStatus } from "@/lib/program-verification";

vi.mock("@/lib/program-verification.functions", async (importOriginal) => {
  const actual = await importOriginal<typeof verificationFunctions>();
  return {
    ...actual,
    checkProgramVerification: vi.fn(),
    lookupVerificationJob: vi.fn(),
    listVerifiedPrograms: vi.fn(),
  };
});

vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    useServerFn: (fn: any) => fn,
  };
});

const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_HASH = "435df1e70f1ca6258eb01a4507701688c7f1a22656e3e4ef361db473bf478075";
const OTHER_HASH = "6877a5b732b3494b828a324ec846d526d962223959534dbaf4209e0da3b2d6a9";
const JOB_ID = "3f9c1b5e-2a4d-4c6e-9d31-8a0b5c7e1f42";

function status(overrides: Partial<ProgramVerificationStatus> = {}): ProgramVerificationStatus {
  return {
    programId: TOKEN_PROGRAM_ID,
    isVerified: true,
    message: "On chain program verified",
    onChainHash: TOKEN_HASH,
    executableHash: TOKEN_HASH,
    hashComparison: "match",
    repoUrl: "https://github.com/solana-program/token",
    commit: "a94dd19750dc3b2409f73e15bb74754935b2a489",
    lastVerifiedAt: "2026-06-04T03:10:01.260080",
    isFrozen: true,
    isClosed: false,
    ...overrides,
  };
}

function renderWithClient() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProgramVerificationPanel />
    </QueryClientProvider>,
  );
}

describe("ProgramVerificationPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verificationFunctions.listVerifiedPrograms).mockResolvedValue({
      ok: true,
      data: {
        programs: [],
        meta: {
          total: 0,
          page: 1,
          totalPages: 0,
          itemsPerPage: 0,
          hasNextPage: false,
          hasPrevPage: false,
        },
      },
    });
  });

  it("rejects a malformed program id without calling the server", async () => {
    renderWithClient();

    fireEvent.change(screen.getByLabelText("Program id"), { target: { value: "not-a-program" } });
    fireEvent.click(screen.getByRole("button", { name: /Check program/i }));

    expect(await screen.findByText(/not a base58 Solana program address/i)).toBeInTheDocument();
    expect(verificationFunctions.checkProgramVerification).not.toHaveBeenCalled();
  });

  it("renders a verified build with both hashes and the repository", async () => {
    vi.mocked(verificationFunctions.checkProgramVerification).mockResolvedValue({
      ok: true,
      data: status(),
    });

    renderWithClient();

    fireEvent.change(screen.getByLabelText("Program id"), {
      target: { value: TOKEN_PROGRAM_ID },
    });
    fireEvent.click(screen.getByRole("button", { name: /Check program/i }));

    expect(await screen.findByText("Verified build")).toBeInTheDocument();
    expect(screen.getAllByText(TOKEN_HASH).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Hashes match")).toBeInTheDocument();
    expect(screen.getByText("Frozen — cannot be upgraded")).toBeInTheDocument();
    expect(screen.getByText("2026-06-04 03:10:01 UTC")).toBeInTheDocument();

    const repoLink = screen.getByRole("link", { name: /github\.com\/solana-program\/token/i });
    expect(repoLink).toHaveAttribute("href", "https://github.com/solana-program/token");

    await waitFor(() =>
      expect(verificationFunctions.checkProgramVerification).toHaveBeenCalledWith({
        data: { programId: TOKEN_PROGRAM_ID },
      }),
    );
  });

  it("surfaces a hash mismatch as unverified, regardless of the verification date", async () => {
    vi.mocked(verificationFunctions.checkProgramVerification).mockResolvedValue({
      ok: true,
      data: status({
        isVerified: false,
        executableHash: OTHER_HASH,
        hashComparison: "mismatch",
        lastVerifiedAt: "2025-11-17T18:08:28.823785",
      }),
    });

    renderWithClient();

    fireEvent.change(screen.getByLabelText("Program id"), {
      target: { value: TOKEN_PROGRAM_ID },
    });
    fireEvent.click(screen.getByRole("button", { name: /Check program/i }));

    const verdicts = await screen.findAllByText("Hashes differ");
    expect(verdicts.length).toBeGreaterThan(0);
    expect(screen.queryByText("Verified build")).not.toBeInTheDocument();
  });

  it("renders a failed lookup as an error, never as 'not verified'", async () => {
    vi.mocked(verificationFunctions.checkProgramVerification).mockResolvedValue({
      ok: false,
      status: 502,
      error: "The verification service rejected the request right now. Try again in a moment.",
    });

    renderWithClient();

    fireEvent.change(screen.getByLabelText("Program id"), {
      target: { value: TOKEN_PROGRAM_ID },
    });
    fireEvent.click(screen.getByRole("button", { name: /Check program/i }));

    expect(await screen.findByText(/rejected the request right now/i)).toBeInTheDocument();
    expect(screen.getByText(/HTTP 502/)).toBeInTheDocument();
    expect(screen.queryByText("Not verified")).not.toBeInTheDocument();
  });

  it("validates the job id locally before any lookup", async () => {
    renderWithClient();

    fireEvent.change(screen.getByLabelText("Verification job id"), { target: { value: "job-1" } });
    fireEvent.click(screen.getByRole("button", { name: /Check job/i }));

    expect(await screen.findByText(/is a UUID/i)).toBeInTheDocument();
    expect(verificationFunctions.lookupVerificationJob).not.toHaveBeenCalled();
  });

  it("shows a job's state and the raw upstream status", async () => {
    vi.mocked(verificationFunctions.lookupVerificationJob).mockResolvedValue({
      ok: true,
      data: {
        jobId: JOB_ID,
        status: "in_progress",
        state: "pending",
        message: "Building",
        onChainHash: "",
        executableHash: "",
        hashComparison: "unavailable",
        repoUrl: "",
        commit: "",
      },
    });

    renderWithClient();

    fireEvent.change(screen.getByLabelText("Verification job id"), { target: { value: JOB_ID } });
    fireEvent.click(screen.getByRole("button", { name: /Check job/i }));

    expect(await screen.findByText("Pending")).toBeInTheDocument();
    expect(screen.getByText("Building")).toBeInTheDocument();
    expect(screen.getByText("in_progress")).toBeInTheDocument();
  });

  it("lets the verified index prefill the checker", async () => {
    vi.mocked(verificationFunctions.listVerifiedPrograms).mockResolvedValue({
      ok: true,
      data: {
        programs: [TOKEN_PROGRAM_ID],
        meta: {
          total: 712,
          page: 1,
          totalPages: 36,
          itemsPerPage: 20,
          hasNextPage: true,
          hasPrevPage: false,
        },
      },
    });
    vi.mocked(verificationFunctions.checkProgramVerification).mockResolvedValue({
      ok: true,
      data: status(),
    });

    renderWithClient();

    expect(await screen.findByText(/712 verified programs/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Check" }));

    await waitFor(() =>
      expect(verificationFunctions.checkProgramVerification).toHaveBeenCalledWith({
        data: { programId: TOKEN_PROGRAM_ID },
      }),
    );
    expect(await screen.findByText("Verified build")).toBeInTheDocument();
  });
});
