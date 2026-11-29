import { useState, type FormEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Copy,
  Hash,
  Loader2,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isValidSolanaAddress, shortAddress } from "@/lib/solana";
import { cn } from "@/lib/utils";
import {
  describeProgramVerification,
  formatVerifierTimestamp,
  isVerificationJobId,
  isVerifierHashShape,
  safeExternalHref,
  type ProgramVerificationStatus,
  type VerificationJob,
  type VerificationTone,
} from "@/lib/program-verification";
import {
  checkProgramVerification,
  listVerifiedPrograms,
  lookupVerificationJob,
} from "@/lib/program-verification.functions";

const TONE_STYLES: Record<VerificationTone, { badge: string; Icon: LucideIcon }> = {
  verified: {
    badge: "border-emerald-400/40 bg-emerald-400/10 text-emerald-300",
    Icon: ShieldCheck,
  },
  unverified: {
    badge: "border-amber-400/40 bg-amber-400/10 text-amber-300",
    Icon: ShieldQuestion,
  },
  mismatch: {
    badge: "border-rose-400/40 bg-rose-400/10 text-rose-300",
    Icon: ShieldAlert,
  },
  closed: {
    badge: "border-white/20 bg-white/[0.06] text-zinc-300",
    Icon: XCircle,
  },
  unavailable: {
    badge: "border-sky-400/40 bg-sky-400/10 text-sky-300",
    Icon: Hash,
  },
};

const JOB_STATE_STYLES: Record<VerificationJob["state"], { badge: string; Icon: LucideIcon }> = {
  pending: { badge: "border-sky-400/40 bg-sky-400/10 text-sky-300", Icon: Clock },
  completed: {
    badge: "border-emerald-400/40 bg-emerald-400/10 text-emerald-300",
    Icon: CheckCircle2,
  },
  failed: { badge: "border-rose-400/40 bg-rose-400/10 text-rose-300", Icon: XCircle },
  unknown: { badge: "border-white/20 bg-white/[0.06] text-zinc-300", Icon: ShieldQuestion },
};

const JOB_STATE_LABELS: Record<VerificationJob["state"], string> = {
  pending: "Pending",
  completed: "Completed",
  failed: "Failed",
  unknown: "Unknown",
};

function VerdictBadge({ tone, label }: { tone: VerificationTone; label: string }) {
  const { badge, Icon } = TONE_STYLES[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold tracking-wide",
        badge,
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </span>
  );
}

function DetailRow({
  label,
  children,
  mono = false,
}: {
  label: string;
  children: ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1 border-t border-white/[0.07] py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
      <dt className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">{label}</dt>
      <dd
        className={cn(
          "min-w-0 break-words text-right text-xs text-zinc-200 sm:text-right",
          mono && "font-mono text-[11px]",
        )}
      >
        {children}
      </dd>
    </div>
  );
}

function HashPanel({
  title,
  hash,
  expectedShape,
}: {
  title: string;
  hash: string;
  expectedShape: boolean;
}) {
  const [copied, setCopied] = useState(false);

  async function copyHash() {
    if (!hash) return;
    try {
      await navigator.clipboard.writeText(hash);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">{title}</span>
        {hash ? (
          <button
            type="button"
            onClick={() => void copyHash()}
            className="inline-flex items-center gap-1 text-[11px] text-zinc-400 transition-colors hover:text-white"
            aria-label={`Copy ${title.toLowerCase()}`}
          >
            <Copy className="h-3 w-3" aria-hidden="true" />
            {copied ? "Copied" : "Copy"}
          </button>
        ) : null}
      </div>
      <p className="mt-2 break-all font-mono text-[11px] leading-relaxed text-zinc-200">
        {hash || "Not published"}
      </p>
      {hash && !expectedShape ? (
        <p className="mt-2 text-[11px] text-amber-300/80">
          Not a 64-character sha256 digest — treat this value as informational only.
        </p>
      ) : null}
    </div>
  );
}

function ProgramStatusCard({ status }: { status: ProgramVerificationStatus }) {
  const verdict = describeProgramVerification(status);
  const repository = safeExternalHref(status.repoUrl);
  const lastVerifiedAt = formatVerifierTimestamp(status.lastVerifiedAt);
  const comparison =
    status.hashComparison === "match"
      ? { label: "Hashes match", className: "text-emerald-300" }
      : status.hashComparison === "mismatch"
        ? { label: "Hashes differ", className: "text-rose-300" }
        : { label: "Comparison unavailable", className: "text-zinc-400" };

  return (
    <div className="rounded-3xl border border-white/[0.09] bg-white/[0.02] p-6 shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <VerdictBadge tone={verdict.tone} label={verdict.label} />
        <a
          href={`https://solscan.io/account/${status.programId}`}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex items-center gap-1 text-[11px] text-zinc-400 transition-colors hover:text-white"
        >
          {shortAddress(status.programId, 6)}
          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
        </a>
      </div>

      <p className="mt-4 text-sm leading-relaxed text-zinc-300">{verdict.detail}</p>
      {status.message ? (
        <p className="mt-2 text-[11px] text-zinc-500">Verifier message: “{status.message}”</p>
      ) : null}

      <div className="mt-6 grid gap-3 md:grid-cols-2">
        <HashPanel
          title="On-chain executable hash"
          hash={status.onChainHash}
          expectedShape={isVerifierHashShape(status.onChainHash)}
        />
        <HashPanel
          title="Verified build hash"
          hash={status.executableHash}
          expectedShape={isVerifierHashShape(status.executableHash)}
        />
      </div>
      <p className={cn("mt-3 text-xs font-medium", comparison.className)}>{comparison.label}</p>

      <dl className="mt-6">
        <DetailRow label="Repository">
          {repository ? (
            <a
              href={repository}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 text-sky-300 underline decoration-sky-300/40 underline-offset-2 hover:text-sky-200"
            >
              {status.repoUrl.replace(/^https?:\/\//, "")}
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </a>
          ) : (
            <span className="text-zinc-500">Not published</span>
          )}
        </DetailRow>
        <DetailRow label="Commit" mono>
          {status.commit || <span className="text-zinc-500">Not pinned</span>}
        </DetailRow>
        <DetailRow label="Last verified">{lastVerifiedAt ?? <span className="text-zinc-500">Never</span>}</DetailRow>
        <DetailRow label="Upgrade authority">
          {status.isFrozen ? "Frozen — cannot be upgraded" : "Not frozen — the program can still be upgraded"}
        </DetailRow>
        <DetailRow label="Account state">{status.isClosed ? "Closed" : "Open"}</DetailRow>
      </dl>
    </div>
  );
}

function JobStatusCard({ job }: { job: VerificationJob }) {
  const { badge, Icon } = JOB_STATE_STYLES[job.state];
  const repository = safeExternalHref(job.repoUrl);

  return (
    <div className="rounded-3xl border border-white/[0.09] bg-white/[0.02] p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span
          className={cn(
            "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold tracking-wide",
            badge,
          )}
        >
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
          {JOB_STATE_LABELS[job.state]}
        </span>
        <span className="font-mono text-[11px] text-zinc-500">{shortAddress(job.jobId, 8)}</span>
      </div>

      <p className="mt-4 text-sm text-zinc-300">
        {job.message ||
          "The verifier returned no message for this job. Re-check later or confirm the job id with the uploader."}
      </p>
      <p className="mt-2 text-[11px] text-zinc-500">
        Raw upstream status: <span className="font-mono">{job.status}</span>
      </p>

      <div className="mt-6 grid gap-3 md:grid-cols-2">
        <HashPanel
          title="On-chain executable hash"
          hash={job.onChainHash}
          expectedShape={isVerifierHashShape(job.onChainHash)}
        />
        <HashPanel
          title="Build hash"
          hash={job.executableHash}
          expectedShape={isVerifierHashShape(job.executableHash)}
        />
      </div>

      <dl className="mt-6">
        <DetailRow label="Repository">
          {repository ? (
            <a
              href={repository}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 text-sky-300 underline decoration-sky-300/40 underline-offset-2 hover:text-sky-200"
            >
              {job.repoUrl.replace(/^https?:\/\//, "")}
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </a>
          ) : (
            <span className="text-zinc-500">Not published</span>
          )}
        </DetailRow>
        <DetailRow label="Commit" mono>
          {job.commit || <span className="text-zinc-500">Not pinned</span>}
        </DetailRow>
      </dl>
    </div>
  );
}

export function ProgramVerificationPanel() {
  const checkProgram = useServerFn(checkProgramVerification);
  const lookupJob = useServerFn(lookupVerificationJob);
  const listPrograms = useServerFn(listVerifiedPrograms);

  const [programInput, setProgramInput] = useState("");
  const [programTarget, setProgramTarget] = useState("");
  const [programInputError, setProgramInputError] = useState("");

  const [jobInput, setJobInput] = useState("");
  const [jobTarget, setJobTarget] = useState("");
  const [jobInputError, setJobInputError] = useState("");

  const programQuery = useQuery({
    queryKey: ["program-verification-status", programTarget],
    queryFn: async () => checkProgram({ data: { programId: programTarget } }),
    enabled: programTarget.length > 0,
    retry: false,
    staleTime: 60_000,
  });

  const jobQuery = useQuery({
    queryKey: ["program-verification-job", jobTarget],
    queryFn: async () => lookupJob({ data: { jobId: jobTarget } }),
    enabled: jobTarget.length > 0,
    retry: false,
    staleTime: 30_000,
  });

  const indexQuery = useQuery({
    queryKey: ["verified-programs", 1],
    queryFn: async () => listPrograms({ data: { page: 1 } }),
    retry: false,
    staleTime: 10 * 60_000,
  });

  function submitProgram(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const candidate = programInput.trim();
    if (!isValidSolanaAddress(candidate)) {
      setProgramInputError("That is not a base58 Solana program address (32 bytes).");
      return;
    }
    setProgramInputError("");
    if (candidate === programTarget) {
      void programQuery.refetch();
      return;
    }
    setProgramTarget(candidate);
  }

  function submitJob(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const candidate = jobInput.trim();
    if (!isVerificationJobId(candidate)) {
      setJobInputError(
        "A verification job id is a UUID, e.g. 3f9c1b5e-2a4d-4c6e-9d31-8a0b5c7e1f42.",
      );
      return;
    }
    setJobInputError("");
    if (candidate === jobTarget) {
      void jobQuery.refetch();
      return;
    }
    setJobTarget(candidate);
  }

  function checkFromIndex(programId: string) {
    setProgramInput(programId);
    setProgramInputError("");
    setProgramTarget(programId);
  }

  const programResult = programQuery.data;
  const jobResult = jobQuery.data;
  const indexResult = indexQuery.data;

  return (
    <div className="mx-auto max-w-5xl space-y-16 px-6 pb-28">
      <section aria-labelledby="check-program-heading">
        <h2 id="check-program-heading" className="text-xl font-medium tracking-tight">
          Check a deployed program
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Ask the Solana Verified Builds service whether a program id is verified, then compare its
          on-chain executable hash with the hash of the reproducible build. Nothing is signed and no
          wallet is connected.
        </p>

        <form onSubmit={submitProgram} className="mt-6 flex flex-col gap-3 sm:flex-row">
          <label className="sr-only" htmlFor="program-id-input">
            Program id
          </label>
          <Input
            id="program-id-input"
            value={programInput}
            onChange={(event) => setProgramInput(event.target.value)}
            placeholder="Program id, e.g. TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
            spellCheck={false}
            autoComplete="off"
            aria-invalid={programInputError ? true : undefined}
            aria-describedby={programInputError ? "program-id-error" : undefined}
            className="h-11 flex-1 font-mono text-xs"
          />
          <Button type="submit" className="h-11 press" disabled={programQuery.isFetching}>
            {programQuery.isFetching ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="h-4 w-4" aria-hidden="true" />
            )}
            Check program
          </Button>
        </form>

        {programInputError ? (
          <p id="program-id-error" role="alert" className="mt-2 text-xs text-rose-300">
            {programInputError}
          </p>
        ) : null}

        <div className="mt-6" aria-live="polite">
          {programQuery.isError ? (
            <p
              role="alert"
              className="rounded-2xl border border-rose-400/30 bg-rose-400/[0.06] p-4 text-sm text-rose-200"
            >
              The lookup could not be completed. Try again in a moment.
            </p>
          ) : null}

          {programResult && !programResult.ok ? (
            <p
              role="alert"
              className="rounded-2xl border border-amber-400/30 bg-amber-400/[0.06] p-4 text-sm text-amber-200"
            >
              {programResult.error}{" "}
              <span className="text-xs text-amber-200/70">(HTTP {programResult.status})</span>
            </p>
          ) : null}

          {programResult?.ok ? <ProgramStatusCard status={programResult.data} /> : null}
        </div>
      </section>

      <section aria-labelledby="check-job-heading">
        <h2 id="check-job-heading" className="text-xl font-medium tracking-tight">
          Check a verification job
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          A remote build queued with{" "}
          <code className="font-mono text-xs">solana-verify remote submit-job</code> returns a job
          id. Paste it here to see whether the reproducible build has finished.
        </p>

        <form onSubmit={submitJob} className="mt-6 flex flex-col gap-3 sm:flex-row">
          <label className="sr-only" htmlFor="job-id-input">
            Verification job id
          </label>
          <Input
            id="job-id-input"
            value={jobInput}
            onChange={(event) => setJobInput(event.target.value)}
            placeholder="Job id (UUID)"
            spellCheck={false}
            autoComplete="off"
            aria-invalid={jobInputError ? true : undefined}
            aria-describedby={jobInputError ? "job-id-error" : undefined}
            className="h-11 flex-1 font-mono text-xs"
          />
          <Button type="submit" variant="secondary" className="h-11" disabled={jobQuery.isFetching}>
            {jobQuery.isFetching ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="h-4 w-4" aria-hidden="true" />
            )}
            Check job
          </Button>
        </form>

        {jobInputError ? (
          <p id="job-id-error" role="alert" className="mt-2 text-xs text-rose-300">
            {jobInputError}
          </p>
        ) : null}

        <div className="mt-6" aria-live="polite">
          {jobQuery.isError ? (
            <p
              role="alert"
              className="rounded-2xl border border-rose-400/30 bg-rose-400/[0.06] p-4 text-sm text-rose-200"
            >
              The job lookup could not be completed. Try again in a moment.
            </p>
          ) : null}

          {jobResult && !jobResult.ok ? (
            <p
              role="alert"
              className="rounded-2xl border border-amber-400/30 bg-amber-400/[0.06] p-4 text-sm text-amber-200"
            >
              {jobResult.error}{" "}
              <span className="text-xs text-amber-200/70">(HTTP {jobResult.status})</span>
            </p>
          ) : null}

          {jobResult?.ok ? <JobStatusCard job={jobResult.data} /> : null}
        </div>
      </section>


      <section aria-labelledby="verified-index-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="verified-index-heading" className="text-xl font-medium tracking-tight">
            Recently indexed verified programs
          </h2>
          {indexResult?.ok ? (
            <p className="text-xs text-muted-foreground">
              {indexResult.data.meta.total ?? "?"} verified programs
              {indexResult.data.meta.totalPages
                ? ` across ${indexResult.data.meta.totalPages} pages`
                : ""}
            </p>
          ) : null}
        </div>

        {indexQuery.isLoading ? (
          <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading the index…
          </p>
        ) : null}

        {indexQuery.isError ? (
          <p
            role="alert"
            className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-400/[0.06] p-4 text-sm text-rose-200"
          >
            Could not load the verified-program index. The program checker above still works.
          </p>
        ) : null}

        {indexResult && !indexResult.ok ? (
          <p
            role="alert"
            className="mt-4 rounded-2xl border border-amber-400/30 bg-amber-400/[0.06] p-4 text-sm text-amber-200"
          >
            {indexResult.error}
          </p>
        ) : null}

        {indexResult?.ok ? (
          <>
            {indexResult.data.programs.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">
                The service returned no program ids for this page.
              </p>
            ) : (
              <ul className="mt-4 divide-y divide-white/[0.06] rounded-2xl border border-white/[0.08] bg-white/[0.02]">
                {indexResult.data.programs.map((programId) => (
                  <li
                    key={programId}
                    className="flex items-center justify-between gap-4 px-4 py-2.5"
                  >
                    <span className="min-w-0 break-all font-mono text-[11px] text-zinc-300">
                      {programId}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="shrink-0 text-[11px]"
                      onClick={() => checkFromIndex(programId)}
                    >
                      Check
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-[11px] leading-relaxed text-zinc-500">
              Showing {indexResult.data.programs.length} of {indexResult.data.meta.total ?? "?"}{" "}
              entries from page {indexResult.data.meta.page ?? 1}. The upstream endpoint currently
              answers page 1 for every requested page, so this index cannot be paged here yet — use
              the checker above for any id that is not listed.
            </p>
          </>
        ) : null}
      </section>

      <p className="border-t border-white/[0.07] pt-6 text-[11px] leading-relaxed text-zinc-500">
        Source: <span className="font-mono">verify.osec.io</span> — the service used by{" "}
        <span className="font-mono">solana-verify</span>. Results are read-only and cached briefly.
        A verified build proves that deployed bytecode matches published source; it does not audit
        that source. Metadata such as the repository URL and commit is self-reported by whoever
        uploaded the build.
      </p>
    </div>
  );
}

