import React, { useMemo } from "react";
import { ArrowRight, ExternalLink, Radar } from "lucide-react";
import type { AlgorithmicFundingGraph, FundingGraphNode } from "@/lib/funding-graph.server";
import { explorerAccountUrl, shortAddress } from "@/lib/solana";
import { cn } from "@/lib/utils";

interface FundingFlowGraphProps {
  graph: AlgorithmicFundingGraph;
  onPivotAddress?: ((address: string) => void) | undefined;
}

const LAMPORTS_PER_SOL = 1_000_000_000;

function formatSolShort(rawLamports: string): string {
  const val = Number(rawLamports);
  if (!Number.isFinite(val)) return "0 SOL";
  const sol = val / LAMPORTS_PER_SOL;
  if (sol >= 100) return `${sol.toFixed(1)} SOL`;
  if (sol >= 1) return `${sol.toFixed(2)} SOL`;
  if (sol >= 0.001) return `${sol.toFixed(4)} SOL`;
  return `${sol.toFixed(6)} SOL`;
}

function nodeColors(node: FundingGraphNode): {
  stroke: string;
  fill: string;
  badge: string;
  tag: string;
} {
  if (node.category === "ofac" || node.taintScore >= 75) {
    return {
      stroke: "#ffffff",
      fill: "rgba(255,255,255,0.12)",
      badge: "text-black border-white bg-white font-bold",
      tag: node.category === "ofac" ? "OFAC" : "TAINTED",
    };
  }
  if (node.category === "mixer" || node.taintScore >= 40) {
    return {
      stroke: "rgba(255,255,255,0.7)",
      fill: "rgba(255,255,255,0.08)",
      badge: "text-white border-white/40 bg-white/15",
      tag: node.category === "mixer" ? "MIXER" : "TAINT",
    };
  }
  if (node.category === "cex") {
    return {
      stroke: "rgba(255,255,255,0.5)",
      fill: "rgba(255,255,255,0.06)",
      badge: "text-zinc-100 border-white/30 bg-white/10",
      tag: "CEX ORIGIN",
    };
  }
  if (node.category === "bridge") {
    return {
      stroke: "rgba(255,255,255,0.4)",
      fill: "rgba(255,255,255,0.05)",
      badge: "text-zinc-200 border-white/25 bg-white/[0.08]",
      tag: "BRIDGE",
    };
  }
  if (node.category === "target" || node.depth === 0) {
    return {
      stroke: "#ffffff",
      fill: "rgba(255,255,255,0.10)",
      badge: "text-white border-white/50 bg-white/15 font-semibold",
      tag: "TARGET",
    };
  }
  return {
    stroke: "rgba(255,255,255,0.22)",
    fill: "rgba(255,255,255,0.04)",
    badge: "text-zinc-300 border-white/15 bg-white/5",
    tag: node.category === "dex" ? "DEX" : "WALLET",
  };
}

const COLUMN_DEFS = [
  { depth: -2, title: "Hop -2 · Origins" },
  { depth: -1, title: "Hop -1 · Funders" },
  { depth: 0, title: "Target Wallet" },
  { depth: 1, title: "Hop +1 · Outflows" },
];

export function FundingFlowGraph({ graph, onPivotAddress }: FundingFlowGraphProps) {
  const layout = useMemo(() => {
    const activeColumns = COLUMN_DEFS.filter((c) =>
      graph.nodes.some((n) => n.depth === c.depth),
    );
    if (activeColumns.length === 0) {
      return { width: 760, height: 220, columns: [], positions: new Map<string, { x: number; y: number }>() };
    }

    const colWidth = 225;
    const nodeW = 166;
    const nodeH = 56;
    const rowGap = 76;
    const padX = 24;
    const padY = 44;

    let maxInCol = 1;
    for (const col of activeColumns) {
      const count = graph.nodes.filter((n) => n.depth === col.depth).slice(0, 6).length;
      if (count > maxInCol) maxInCol = count;
    }

    const width = Math.max(720, activeColumns.length * colWidth + padX);
    const height = Math.max(220, maxInCol * rowGap + padY * 2);

    const positions = new Map<string, { x: number; y: number }>();
    const columns = activeColumns.map((col, colIdx) => {
      const colNodes = graph.nodes.filter((n) => n.depth === col.depth).slice(0, 6);
      const colTotalH = colNodes.length * rowGap - (rowGap - nodeH);
      const startY = Math.max(padY, (height - colTotalH) / 2);
      const x = padX + colIdx * colWidth;

      colNodes.forEach((n, rowIdx) => {
        positions.set(n.id, { x, y: startY + rowIdx * rowGap });
      });

      return { ...col, x, nodes: colNodes };
    });

    return { width, height, nodeW, nodeH, columns, positions };
  }, [graph.nodes]);

  const nodeById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);

  if (graph.nodes.length === 0) {
    return (
      <div className="rounded-xl border border-white/[0.08] bg-black/40 p-5 text-xs text-zinc-400">
        No directional SOL flow edges were decoded across the scanned transactions.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-2xl border border-white/[0.08] bg-black/55 p-3">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="w-full min-w-[680px] h-auto select-none"
          role="img"
          aria-label="Algorithmic 2-hop SOL funding flow graph"
        >
          <defs>
            <marker
              id="cadelyt-arrow-clean"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(255,255,255,0.45)" />
            </marker>
            <marker
              id="cadelyt-arrow-taint"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#ffffff" />
            </marker>
          </defs>

          {/* Column titles */}
          {layout.columns.map((col) => (
            <text
              key={col.depth}
              x={col.x + (layout.nodeW ?? 166) / 2}
              y={22}
              textAnchor="middle"
              fill="#71717a"
              fontSize="10"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              letterSpacing="1.2"
            >
              {col.title.toUpperCase()}
            </text>
          ))}

          {/* Directed Edges */}
          {graph.edges.map((edge) => {
            const p1 = layout.positions.get(edge.source);
            const p2 = layout.positions.get(edge.target);
            if (!p1 || !p2) return null;

            const nw = layout.nodeW ?? 166;
            const nh = layout.nodeH ?? 56;
            const x1 = p1.x + nw;
            const y1 = p1.y + nh / 2;
            const x2 = p2.x - 4;
            const y2 = p2.y + nh / 2;
            const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
            const pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

            const srcNode = nodeById.get(edge.source);
            const isTaintedEdge = Boolean(srcNode && srcNode.taintScore >= 25);
            const isCexEdge = srcNode?.category === "cex";
            const solNum = Number(edge.lamports) / LAMPORTS_PER_SOL;
            const strokeW = Math.max(1.25, Math.min(4.2, 1.3 + Math.log10(Math.max(1, solNum + 1)) * 1.4));

            const midX = (x1 + x2) / 2;
            const midY = (y1 + y2) / 2 - 5;

            return (
              <g key={edge.id}>
                <path
                  d={pathD}
                  fill="none"
                  stroke={
                    isTaintedEdge
                      ? "#ffffff"
                      : isCexEdge
                        ? "rgba(255,255,255,0.55)"
                        : "rgba(255,255,255,0.24)"
                  }
                  strokeWidth={strokeW}
                  strokeDasharray={edge.isDust ? "3 3" : undefined}
                  markerEnd={isTaintedEdge ? "url(#cadelyt-arrow-taint)" : "url(#cadelyt-arrow-clean)"}
                />
                <rect
                  x={midX - 28}
                  y={midY - 9}
                  width={56}
                  height={14}
                  rx={4}
                  fill="rgba(9,9,11,0.88)"
                  stroke="rgba(255,255,255,0.08)"
                />
                <text
                  x={midX}
                  y={midY + 1}
                  textAnchor="middle"
                  fill={isTaintedEdge ? "#ffffff" : isCexEdge ? "#e4e4e7" : "#a1a1aa"}
                  fontSize="9"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                >
                  {formatSolShort(edge.lamports)}
                </text>
              </g>
            );
          })}

          {/* Nodes */}
          {layout.columns.flatMap((col) =>
            col.nodes.map((node) => {
              const pos = layout.positions.get(node.id);
              if (!pos) return null;
              const colors = nodeColors(node);
              const nw = layout.nodeW ?? 166;
              const nh = layout.nodeH ?? 56;
              const displayTitle = node.label ? node.label.slice(0, 20) : shortAddress(node.id, 5);

              return (
                <g
                  key={node.id}
                  transform={`translate(${pos.x}, ${pos.y})`}
                  className={onPivotAddress && node.depth !== 0 ? "cursor-pointer" : undefined}
                  onClick={() => {
                    if (onPivotAddress && node.depth !== 0) onPivotAddress(node.id);
                  }}
                >
                  <rect
                    width={nw}
                    height={nh}
                    rx={12}
                    fill={colors.fill}
                    stroke={colors.stroke}
                    strokeWidth={node.depth === 0 ? 1.8 : 1.1}
                  />
                  <text
                    x={10}
                    y={18}
                    fill="#ffffff"
                    fontSize="11"
                    fontWeight="600"
                    fontFamily="ui-sans-serif, system-ui, sans-serif"
                  >
                    {displayTitle}
                  </text>
                  <text
                    x={10}
                    y={34}
                    fill="#a1a1aa"
                    fontSize="9"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {shortAddress(node.id, 4)}
                  </text>
                  <text
                    x={10}
                    y={47}
                    fill={node.taintScore >= 40 ? "#ffffff" : node.category === "cex" ? "#d4d4d8" : "#71717a"}
                    fontSize="9"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {colors.tag}
                    {node.taintScore > 0 ? ` · Taint ${node.taintScore}` : ""}
                  </text>
                </g>
              );
            }),
          )}
        </svg>
      </div>

      {/* Clickable Node Legend + Quick Pivot Table */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
        {graph.nodes
          .filter((n) => n.depth !== 0)
          .slice(0, 6)
          .map((node) => {
            const c = nodeColors(node);
            return (
              <div
                key={node.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-black/40 px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className={cn("px-1.5 py-0.5 rounded border text-[9px] font-mono", c.badge)}>
                      {c.tag}
                    </span>
                    <span className="truncate text-zinc-200 font-medium">
                      {node.label ?? shortAddress(node.id, 5)}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[10px] font-mono text-zinc-500">
                    Hop {node.depth > 0 ? `+${node.depth}` : node.depth}
                    {node.taintScore > 0 ? ` · Propagated taint ${node.taintScore}/100` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {onPivotAddress && (
                    <button
                      type="button"
                      onClick={() => onPivotAddress(node.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.10] px-2 py-1 text-[10px] text-zinc-200 cursor-pointer"
                      title="Pivot 2-hop funding trace onto this node"
                    >
                      <Radar className="h-3 w-3" />
                      Pivot
                    </button>
                  )}
                  <a
                    href={explorerAccountUrl(node.id)}
                    target="_blank"
                    rel="noreferrer"
                    className="p-1 text-zinc-500 hover:text-white"
                    title="Inspect on Solscan"
                  >
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>
            );
          })}
      </div>

      {graph.summary.taintedPaths.length > 0 && (
        <div className="rounded-xl border border-white/30 bg-white/[0.06] p-3 space-y-1.5">
          <div className="text-[10px] font-mono uppercase tracking-wider text-white font-semibold">
            Algorithmic Taint Decay Paths Detected
          </div>
          {graph.summary.taintedPaths.map((p, idx) => (
            <div key={idx} className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-100 font-mono">
              <span className="text-white font-semibold">{p.originLabel}</span>
              <ArrowRight className="h-3 w-3 text-zinc-300" />
              <span>{shortAddress(p.hops[1] ?? "", 5)}</span>
              <span className="text-[10px] text-zinc-400">
                ({formatSolShort(p.lamportsTransferred)} · Decay score {p.propagatedScore}/100)
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
