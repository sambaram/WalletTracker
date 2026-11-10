import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import React, { useState } from "react";
import { ChevronDown, ChevronRight, ExternalLink, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import {
  CHECKPOINT_SAVE_FAILED_MESSAGE,
  listWalletActivity,
  syncWalletActivity,
  type ActivityRow,
} from "@/lib/activity.functions";
import type { TokenDelta } from "@/lib/solana-activity";
import { explorerTxUrl, shortAddress } from "@/lib/solana";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useLiveActivity, type LiveConnectionStatus } from "@/hooks/useLiveActivity";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const LAMPORTS_PER_SOL = 1_000_000_000;

function statusLabel(status: string) {
  if (status === "success") return { text: "Success", variant: "secondary" as const };
  if (status === "failed") return { text: "Failed", variant: "destructive" as const };
  return { text: "Unknown", variant: "outline" as const };
}

function classificationLabel(classification: string) {
  if (classification === "transfer") return "Transfer";
  if (classification === "swap") return "Swap";
  if (classification === "other") return "Other";
  return "Unclassified";
}

function formatTime(iso: string | null) {
  if (!iso) return "Time unavailable";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Time unavailable";
  return d.toLocaleString();
}

function formatFee(lamports: number | null | undefined) {
  if (lamports === null || lamports === undefined) return null;
  if (lamports === 0) return "0 SOL";
  return `${(lamports / LAMPORTS_PER_SOL).toFixed(9)} SOL`;
}

function formatSolAmount(lamports: number): string {
  const sol = lamports / LAMPORTS_PER_SOL;
  return parseFloat(sol.toFixed(9)).toString();
}

/**
 * Real activity for a single watched wallet.
 *
 * States: loading, error, empty, partial (some transactions unresolved), and
 * populated. Nothing here is fabricated — when the RPC is unconfigured or a
 * transaction cannot be resolved, that is shown explicitly.
 */
function LiveStatusIndicator({ status }: { status: LiveConnectionStatus }) {
  if (status === "live") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-500 border border-emerald-500/20" title="Connected to live Solana network stream">
        <span className="relative flex h-1.5 w-1.5">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500"></span>
        </span>
        Live
      </span>
    );
  }
  if (status === "reconnecting") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/10 text-amber-500 border border-amber-500/20" title="Reconnecting to live stream...">
        <span className="relative flex h-1.5 w-1.5">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-amber-500"></span>
        </span>
        Reconnecting…
      </span>
    );
  }
  if (status === "polling") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-500/10 text-sky-500 border border-sky-500/20" title="Fallback auto-sync active while dashboard is visible">
        <span className="inline-flex rounded-full h-1.5 w-1.5 bg-sky-500"></span>
        Auto-sync (12s)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-muted text-muted-foreground border border-border/50">
      <span className="inline-flex rounded-full h-1.5 w-1.5 bg-muted-foreground/60"></span>
      {status === "connecting" ? "Connecting…" : "Offline"}
    </span>
  );
}

export function WalletActivityPanel({ walletId, address }: { walletId: string; address: string }) {
  const qc = useQueryClient();
  const sync = useServerFn(syncWalletActivity);
  const list = useServerFn(listWalletActivity);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [newlyReceivedIds, setNewlyReceivedIds] = useState<Set<string>>(new Set());

  const handleNewActivity = React.useCallback((newRow: ActivityRow) => {
    qc.setQueryData(["activity", walletId], (prev: any) => {
      if (!prev || !prev.ok) return prev;
      if (prev.rows.some((r: ActivityRow) => r.signature === newRow.signature)) {
        return prev;
      }
      return {
        ...prev,
        rows: [newRow, ...prev.rows],
      };
    });

    setNewlyReceivedIds((prev) => new Set(prev).add(newRow.id));
    toast.info("New on-chain activity: " + shortAddress(newRow.signature, 6) + " (" + newRow.classification + ")");

    setTimeout(() => {
      setNewlyReceivedIds((prev) => {
        const next = new Set(prev);
        next.delete(newRow.id);
        return next;
      });
    }, 6000);
  }, [qc, walletId]);

  const handleGapRecovery = React.useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ["activity", walletId] });
  }, [qc, walletId]);

  const { status: liveStatus } = useLiveActivity({
    walletId,
    address,
    enabled: true,
    onNewActivity: handleNewActivity,
    onGapRecovery: handleGapRecovery,
  });

  const activity = useQuery({
    queryKey: ["activity", walletId],
    queryFn: async () => {
      const res = await list({ data: { walletId } });
      if (!res.ok) throw new Error(res.error);
      return res;
    },
  });

  async function onRefresh() {
    setSyncing(true);
    setNotice(null);
    try {
      const res = await sync({ data: { walletId } });
      if (!res.ok) {
        setNotice(res.error);
        toast.error(res.error);
        return;
      }
      if (!res.checkpoint_saved) {
        // Activity was saved but the checkpoint did not advance: say so instead
        // of reporting a clean refresh that did not happen.
        setNotice(CHECKPOINT_SAVE_FAILED_MESSAGE);
        toast.error(CHECKPOINT_SAVE_FAILED_MESSAGE);
      } else if (res.partial && (res.unavailable ?? 0) > 0) {
        setNotice(
          `Partial data: ${res.unavailable} transaction(s) could not be fully loaded from the RPC.`,
        );
      } else if (res.inserted === 0 && res.duplicates > 0) {
        setNotice("Already up to date — no new transactions found.");
      } else {
        toast.success(`Activity refreshed. ${res.inserted} new transaction(s).`);
      }
      await qc.invalidateQueries({ queryKey: ["activity", walletId] });
      await qc.invalidateQueries({ queryKey: ["wallets"] });
    } catch {
      const message = "Refresh failed. Please try again.";
      setNotice(message);
      toast.error(message);
    } finally {
      setSyncing(false);
    }
  }

  const rows: ActivityRow[] = activity.data?.ok ? activity.data.rows : [];

  return (
    <section className="surface mt-6 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-medium">Recent activity</h2>
            <LiveStatusIndicator status={liveStatus} />
          </div>
          <p className="font-mono text-xs text-subtle">{shortAddress(address, 8)}</p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={onRefresh}
          disabled={syncing}
          className="press"
        >
          <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", syncing && "animate-spin")} />
          {syncing ? "Refreshing…" : "Refresh"}
        </Button>
      </div>

      {activity.data?.ok && activity.data.is_mock && (
        <div className="flex items-center gap-2 border-b bg-amber-500/10 px-5 py-2 text-xs text-amber-500 font-medium">
          <Badge
            variant="outline"
            className="border-amber-500/30 text-amber-500 text-[10px] uppercase tracking-wider"
          >
            Demo / Mock
          </Badge>
          <span>
            {activity.data.notice ??
              "Displaying mock activity. wallet_activity table is not deployed on this backend."}
          </span>
        </div>
      )}

      {notice && (
        <p className="border-b bg-secondary px-5 py-2.5 text-xs text-muted-foreground">{notice}</p>
      )}

      {activity.isLoading ? (
        <div className="space-y-2 p-5">
          <Skeleton className="h-9" />
          <Skeleton className="h-9" />
          <Skeleton className="h-9" />
        </div>
      ) : activity.isError ? (
        <div className="p-6 text-center">
          <p className="text-sm text-destructive">
            {activity.error instanceof Error ? activity.error.message : "Could not load activity."}
          </p>
          <Button
            size="sm"
            variant="outline"
            className="press mt-3"
            onClick={() => activity.refetch()}
          >
            Try again
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="p-8 text-center text-sm text-muted-foreground">
          No stored activity yet. Select “Refresh” to fetch recent transactions from Solana.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-subtle">
                <tr className="border-b">
                  <th scope="col" className="w-8 px-2 py-2.5"></th>
                  <th scope="col" className="px-4 py-2.5 text-left font-normal">
                    Signature
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-left font-normal">
                    Time
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-left font-normal">
                    Status
                  </th>
                  <th
                    scope="col"
                    className="hidden px-3 py-2.5 text-left font-normal md:table-cell"
                  >
                    Type
                  </th>
                  <th
                    scope="col"
                    className="hidden px-3 py-2.5 text-left font-normal lg:table-cell"
                  >
                    Wallet Fee
                  </th>
                  <th scope="col" className="px-5 py-2.5 text-right font-normal">
                    Explorer
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const status = statusLabel(row.status);
                  const walletFee =
                    row.wallet_fee_lamports !== null && row.wallet_fee_lamports !== undefined
                      ? formatFee(row.wallet_fee_lamports)
                      : row.involvement === "OBSERVED_ONLY" || row.is_fee_payer === false
                        ? "0 SOL"
                        : formatFee(row.fee_lamports);
                  const isExpanded = expandedRowId === row.id;
                  const hasDetails =
                    row.token_deltas.length > 0 ||
                    row.slot !== null ||
                    row.involvement === "OBSERVED_ONLY" ||
                    row.status === "failed" ||
                    Boolean(row.mev_tip) ||
                    Boolean(row.failure_message) ||
                    Boolean(row.intelligence);

                  return (
                    <React.Fragment key={row.id}>
                      <tr
                        className={cn(
                          "border-b transition-colors last:border-0 hover:bg-secondary/50",
                          hasDetails && "cursor-pointer",
                          isExpanded && "bg-secondary/30",
                          newlyReceivedIds.has(row.id) && "bg-emerald-500/10 border-l-2 border-l-emerald-500",
                        )}
                        onClick={() => {
                          if (hasDetails) {
                            setExpandedRowId((prev) => (prev === row.id ? null : row.id));
                          }
                        }}
                      >
                        <td className="px-2 py-3 text-center text-muted-foreground">
                          {hasDetails &&
                            (isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5 mx-auto" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 mx-auto" />
                            ))}
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-mono text-xs font-medium">
                            {shortAddress(row.signature, 8)}
                          </span>
                          {row.token_deltas.length > 0 && (
                            <span className="ml-2 text-xs text-subtle">
                              ({row.token_deltas.length} token delta
                              {row.token_deltas.length === 1 ? "" : "s"})
                            </span>
                          )}
                        </td>
                        <td className="tabular px-3 py-3 text-xs text-muted-foreground">
                          {formatTime(row.block_time)}
                        </td>
                        <td className="px-3 py-3">
                          <Badge variant={status.variant}>{status.text}</Badge>
                        </td>
                        <td className="hidden px-3 py-3 text-xs text-muted-foreground md:table-cell">
                          <div>{classificationLabel(row.classification)}</div>
                          {row.involvement === "OBSERVED_ONLY" && (
                            <div className="mt-0.5">
                              <Badge variant="outline" className="text-[10px] text-muted-foreground font-normal">
                                Observed Only
                              </Badge>
                            </div>
                          )}
                        </td>
                        <td className="tabular hidden px-3 py-3 text-xs text-muted-foreground lg:table-cell">
                          {walletFee ?? "—"}
                        </td>
                        <td className="px-5 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <a
                            href={explorerTxUrl(row.signature)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                          >
                            <span>Solscan</span>
                            <ExternalLink className="ml-1 h-3 w-3" />
                          </a>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className="border-b bg-secondary/15 last:border-0">
                          <td colSpan={7} className="px-6 py-4">
                            <div className="space-y-3 text-xs">
                              {row.involvement === "OBSERVED_ONLY" && (
                                <div className="rounded border border-border/70 bg-secondary/60 px-3.5 py-2.5 text-xs text-muted-foreground">
                                  Observed in transaction — no wallet action or balance impact.
                                </div>
                              )}

                              <div className="grid grid-cols-2 gap-4 border-b border-border/50 pb-3 md:grid-cols-4">
                                <div>
                                  <span className="text-subtle font-mono uppercase text-[10px] tracking-wider">
                                    Slot
                                  </span>
                                  <p className="font-mono mt-0.5">
                                    {row.slot?.toLocaleString() ?? "—"}
                                  </p>
                                </div>
                                <div>
                                  <span className="text-subtle font-mono uppercase text-[10px] tracking-wider">
                                    Classification
                                  </span>
                                  <p className="mt-0.5 capitalize">
                                    {row.classification || "unclassified"}
                                  </p>
                                </div>
                                <div>
                                  <span className="text-subtle font-mono uppercase text-[10px] tracking-wider">
                                    Fee Details
                                  </span>
                                  <div className="font-mono mt-0.5 space-y-0.5 text-xs">
                                    {row.is_fee_payer === false ||
                                    row.involvement === "OBSERVED_ONLY" ||
                                    (row.wallet_fee_lamports === 0 &&
                                      row.transaction_fee_lamports &&
                                      row.transaction_fee_lamports > 0) ? (
                                      <>
                                        <p>Tracked Wallet Fee: 0 SOL</p>
                                        <p className="text-subtle text-[11px]">
                                          Transaction Network Fee:{" "}
                                          {formatFee(
                                            row.transaction_fee_lamports ?? row.fee_lamports,
                                          ) ?? "0 SOL"}
                                        </p>
                                      </>
                                    ) : row.transaction_fee_lamports !== undefined &&
                                      row.transaction_fee_lamports !== null ? (
                                      <>
                                        <p>
                                          Tracked Wallet Fee:{" "}
                                          {formatFee(row.wallet_fee_lamports ?? row.fee_lamports) ??
                                            "0 SOL"}
                                        </p>
                                        <p className="text-subtle text-[11px]">
                                          Transaction Network Fee:{" "}
                                          {formatFee(row.transaction_fee_lamports) ?? "0 SOL"}
                                        </p>
                                      </>
                                    ) : (
                                      <>
                                        <p>
                                          Tracked Wallet Fee:{" "}
                                          {formatFee(
                                            row.wallet_fee_lamports ?? row.fee_lamports,
                                          ) ?? "0 SOL"}
                                        </p>
                                        <p className="text-subtle text-[11px]">
                                          Transaction Network Fee:{" "}
                                          {formatFee(row.fee_lamports) ?? "0 SOL"}
                                        </p>
                                      </>
                                    )}
                                  </div>
                                </div>
                                <div>
                                  <span className="text-subtle font-mono uppercase text-[10px] tracking-wider">
                                    Full Signature
                                  </span>
                                  <p className="font-mono break-all mt-0.5 text-[11px] select-all">
                                    {row.signature}
                                  </p>
                                </div>
                              </div>

                              {Boolean(
                                row.status === "failed" ||
                                  row.failure_message ||
                                  row.intelligence?.failure,
                              ) && (
                                <div className="rounded border border-destructive/40 bg-destructive/10 p-3 space-y-1 text-xs">
                                  <span className="text-destructive font-mono uppercase text-[10px] tracking-wider font-semibold block">
                                    Failure Details
                                  </span>
                                  {(row.failure_message || row.intelligence?.failure?.message) && (
                                    <p className="text-destructive font-medium">
                                      {row.failure_message || row.intelligence?.failure?.message}
                                    </p>
                                  )}
                                  {((row.failure_instruction_index !== null &&
                                    row.failure_instruction_index !== undefined) ||
                                    row.failure_program_id ||
                                    (row.intelligence?.failure?.instruction_index !== null &&
                                      row.intelligence?.failure?.instruction_index !==
                                        undefined) ||
                                    row.intelligence?.failure?.program_id) && (
                                    <div className="flex flex-wrap gap-4 text-muted-foreground font-mono text-[11px] pt-1">
                                      {(row.failure_instruction_index !== null &&
                                        row.failure_instruction_index !== undefined) ||
                                      (row.intelligence?.failure?.instruction_index !== null &&
                                        row.intelligence?.failure?.instruction_index !==
                                          undefined) ? (
                                        <span>
                                          Instruction index:{" "}
                                          {row.failure_instruction_index ??
                                            row.intelligence?.failure?.instruction_index}
                                        </span>
                                      ) : null}
                                      {row.failure_program_id ||
                                      row.intelligence?.failure?.program_id ? (
                                        <span>
                                          Program ID:{" "}
                                          {row.failure_program_id ??
                                            row.intelligence?.failure?.program_id}
                                        </span>
                                      ) : null}
                                    </div>
                                  )}
                                </div>
                              )}

                              {row.mev_tip && (
                                <div className="rounded border border-border/50 bg-secondary/30 p-2.5 font-mono text-xs">
                                  <span className="text-subtle font-mono uppercase text-[10px] tracking-wider block mb-1">
                                    MEV Tip Details
                                  </span>
                                  {row.status === "failed" ||
                                  row.mev_tip.status === "ATTEMPTED_REVERTED" ? (
                                    <p className="text-amber-500/90">
                                      Attempted MEV tip:{" "}
                                      {formatSolAmount(row.mev_tip.amount_lamports)} SOL to{" "}
                                      {row.mev_tip.provider} (reverted with transaction)
                                    </p>
                                  ) : (
                                    <p className="text-foreground">
                                      Committed MEV tip:{" "}
                                      {formatSolAmount(row.mev_tip.amount_lamports)} SOL to{" "}
                                      {row.mev_tip.provider}
                                    </p>
                                  )}
                                </div>
                              )}

                              {row.token_deltas.length > 0 && (
                                <div>
                                  <h4 className="font-medium text-foreground mb-2">
                                    Token Balance Deltas (Net)
                                  </h4>
                                  <div className="rounded border bg-background overflow-hidden">
                                    <table className="w-full text-xs">
                                      <thead className="bg-secondary/40 text-subtle text-[11px]">
                                        <tr>
                                          <th className="px-3 py-1.5 text-left font-normal">
                                            Token Mint
                                          </th>
                                          <th className="px-3 py-1.5 text-right font-normal">
                                            Net Amount Delta
                                          </th>
                                          <th className="px-3 py-1.5 text-right font-normal">
                                            Decimals
                                          </th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {row.token_deltas.map((delta, idx) => {
                                          const isPositive =
                                            delta.uiAmountDelta !== null
                                              ? delta.uiAmountDelta > 0
                                              : !delta.amountDelta.startsWith("-") && delta.amountDelta !== "0";
                                          const isNegative =
                                            delta.uiAmountDelta !== null
                                              ? delta.uiAmountDelta < 0
                                              : delta.amountDelta.startsWith("-");
                                          return (
                                            <tr
                                              key={idx}
                                              className="border-t border-border/30 last:border-0"
                                            >
                                              <td className="px-3 py-2 font-mono text-[11px]">
                                                {shortAddress(delta.mint, 6)}
                                              </td>
                                              <td
                                                className={cn(
                                                  "tabular px-3 py-2 text-right font-mono font-medium",
                                                  isPositive && "text-emerald-500",
                                                  isNegative && "text-rose-500",
                                                )}
                                              >
                                                {delta.uiAmountDelta !== null
                                                  ? `${delta.uiAmountDelta > 0 ? "+" : ""}${delta.uiAmountDelta}`
                                                  : `${isPositive ? "+" : ""}${delta.amountDelta}`}
                                              </td>
                                              <td className="tabular px-3 py-2 text-right text-muted-foreground font-mono">
                                                {delta.decimals}
                                              </td>
                                            </tr>
                                          );
                                        })}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {activity.data?.ok && activity.data.truncated && (
            <p className="border-t px-5 py-2.5 text-xs text-subtle">
              Showing the most recent transactions only.
            </p>
          )}
        </>
      )}
    </section>
  );
}
