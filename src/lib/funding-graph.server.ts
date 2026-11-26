/**
 * CADELYT — Multi-Hop Algorithmic Funding Graph & Taint Propagation Engine.
 *
 * 100% deterministic graph traversal & financial forensics (ZERO AI / ZERO LLMs):
 *   - Depth-2 Best-First BFS over Solana SOL transfer graphs:
 *       Hop -2 (Origins / CEX / OFAC / Mixer) -> Hop -1 (Funders) -> Target (0) -> Hop +1 (Outflows)
 *   - Terminal entity pruning (stops expansion at Binance/Coinbase/OKX/Kraken/Bybit/DEX routers)
 *   - Exponential Haircut/Poisoning Taint Decay (`0.68` decay factor per hop)
 *   - Herfindahl-Hirschman Index (HHI) funding concentration scoring
 *
 * SECURITY: server-only (`.server.ts`). Never import directly from browser bundles.
 */

import { isValidSolanaAddress } from "./solana";
import { checkLocalOfacSanction, HIGH_RISK_AND_BRIDGE_PROGRAMS } from "./aml-sanctions";
import { screenAddressLayer1Sync } from "./aml-screening.server";
import {
  getSignaturesForAddress,
  getTransaction,
  readRpcConfig,
  type RawTransaction,
  type RpcConfig,
} from "./solana-rpc.server";
import {
  computeHerfindahlConcentration,
  resolveSolanaEntity,
  type EntityCategory,
} from "./wallet-intelligence-algo";

export interface FundingGraphNode {
  id: string;
  label: string | null;
  category: EntityCategory | "target";
  depth: number; // -2 (Hop-2 Origin), -1 (Hop-1 Funder), 0 (Target), 1 (Downstream Outflow)
  taintScore: number; // 0..100 propagated taint
  totalInboundLamports: string;
  totalOutboundLamports: string;
}

export interface FundingGraphEdge {
  id: string;
  source: string;
  target: string;
  lamports: string;
  txCount: number;
  latestSignature: string;
  latestBlockTime: number | null;
  isDust: boolean;
}

export interface TaintedPathTrace {
  hops: string[];
  originCategory: EntityCategory;
  originLabel: string;
  propagatedScore: number;
  lamportsTransferred: string;
}

export interface AlgorithmicFundingGraph {
  rootAddress: string;
  rpcAvailable: boolean;
  hopsExplored: number;
  rpcRequestsUsed: number;
  nodes: FundingGraphNode[];
  edges: FundingGraphEdge[];
  summary: {
    maxTaintScore: number;
    directOfacHit: boolean;
    multiHopTaintHit: boolean;
    funderHhi: number; // 0..1 (Herfindahl concentration)
    singleSourceControlled: boolean;
    cexOrigins: Array<{ address: string; label: string; lamports: string; hop: number }>;
    bridgeOrMixerTouches: Array<{ address: string; label: string; category: string }>;
    taintedPaths: TaintedPathTrace[];
    distinctUpstreamFunders: number;
    distinctDownstreamRecipients: number;
  };
  generatedAt: string;
}

const WELL_KNOWN_NOISE_PROGRAMS = new Set([
  "11111111111111111111111111111111",
  "ComputeBudget111111111111111111111111111111",
  "SysvarRent111111111111111111111111111111111",
  "SysvarC1ock11111111111111111111111111111111",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
]);

const TAINT_DECAY_PER_HOP = 0.68;
const TAINT_MIN_SHARE_FLOOR = 0.3;
const DUST_LAMPORTS = 50_000n;
const RPC_BATCH_SIZE = 4;

interface ExtractedSolEdge {
  source: string;
  target: string;
  lamports: bigint;
  isDust: boolean;
}

function extractSolFlowsFromTx(
  tx: RawTransaction,
  pivotAddress: string,
): {
  inbound: ExtractedSolEdge[];
  outbound: ExtractedSolEdge[];
  touchedPrograms: string[];
} {
  const rawKeys = tx.transaction?.message?.accountKeys ?? [];
  const accountKeys = rawKeys.map((k) => (typeof k === "string" ? k : k?.pubkey ?? ""));
  const touchedPrograms = new Set<string>();
  const systemTransfers: Array<{ source: string; destination: string; lamports: bigint }> = [];

  const scanIxs = (ixs: unknown) => {
    if (!Array.isArray(ixs)) return;
    for (const ix of ixs) {
      if (!ix || typeof ix !== "object") continue;
      const obj = ix as Record<string, unknown>;
      const progId =
        typeof obj["programId"] === "string"
          ? obj["programId"]
          : typeof obj["programIdIndex"] === "number"
            ? accountKeys[obj["programIdIndex"]]
            : undefined;
      if (progId) touchedPrograms.add(progId);

      const isSystem = progId === "11111111111111111111111111111111" || obj["program"] === "system";
      const parsed = obj["parsed"];
      if (isSystem && parsed && typeof parsed === "object") {
        const pObj = parsed as Record<string, unknown>;
        const pType = pObj["type"];
        const info = pObj["info"];
        if ((pType === "transfer" || pType === "transferWithSeed") && info && typeof info === "object") {
          const infoObj = info as Record<string, unknown>;
          const src = typeof infoObj["source"] === "string" ? infoObj["source"] : "";
          const dst = typeof infoObj["destination"] === "string" ? infoObj["destination"] : "";
          const rawLam = infoObj["lamports"];
          const lam =
            typeof rawLam === "number" && Number.isSafeInteger(rawLam) && rawLam > 0
              ? BigInt(rawLam)
              : typeof rawLam === "string" && /^\d+$/.test(rawLam)
                ? BigInt(rawLam)
                : 0n;
          if (src && dst && src !== dst && lam > 0n && isValidSolanaAddress(src) && isValidSolanaAddress(dst)) {
            systemTransfers.push({ source: src, destination: dst, lamports: lam });
          }
        }
      }
    }
  };

  scanIxs(tx.transaction?.message?.instructions);
  if (Array.isArray(tx.meta?.innerInstructions)) {
    for (const grp of tx.meta.innerInstructions) {
      if (grp && typeof grp === "object" && "instructions" in grp) {
        scanIxs((grp as { instructions?: unknown[] }).instructions);
      }
    }
  }

  const inbound: ExtractedSolEdge[] = [];
  const outbound: ExtractedSolEdge[] = [];
  const errIsNull = tx.meta?.err === null;

  if (errIsNull) {
    for (const t of systemTransfers) {
      if (t.destination === pivotAddress && !WELL_KNOWN_NOISE_PROGRAMS.has(t.source)) {
        inbound.push({
          source: t.source,
          target: pivotAddress,
          lamports: t.lamports,
          isDust: t.lamports <= DUST_LAMPORTS,
        });
      } else if (t.source === pivotAddress && !WELL_KNOWN_NOISE_PROGRAMS.has(t.destination)) {
        outbound.push({
          source: pivotAddress,
          target: t.destination,
          lamports: t.lamports,
          isDust: t.lamports <= DUST_LAMPORTS,
        });
      }
    }

    // Balance-delta fallback when raw instruction isn't decoded as system transfer
    if (inbound.length === 0 && outbound.length === 0) {
      const pre = tx.meta?.preBalances ?? [];
      const post = tx.meta?.postBalances ?? [];
      const idx = accountKeys.indexOf(pivotAddress);
      const feePayer = accountKeys[0];
      if (
        idx !== -1 &&
        idx < pre.length &&
        idx < post.length &&
        typeof pre[idx] === "number" &&
        typeof post[idx] === "number"
      ) {
        const delta = BigInt(post[idx] as number) - BigInt(pre[idx] as number);
        if (delta > 0n && feePayer && feePayer !== pivotAddress && isValidSolanaAddress(feePayer)) {
          inbound.push({
            source: feePayer,
            target: pivotAddress,
            lamports: delta,
            isDust: delta <= DUST_LAMPORTS,
          });
        }
      }
    }
  }

  return { inbound, outbound, touchedPrograms: Array.from(touchedPrograms) };
}

function intrinsicCategoryTaint(category: EntityCategory | "target"): number {
  if (category === "ofac") return 100;
  if (category === "mixer") return 65;
  if (category === "bridge") return 20;
  return 0;
}

export async function buildAlgorithmicFundingGraph(
  rootAddress: string,
  options: {
    rpcConfig?: RpcConfig | null | undefined;
    isPro?: boolean | undefined;
    rootMaxTxs?: number | undefined;
    hop2MaxFunders?: number | undefined;
    hop2TxsPerFunder?: number | undefined;
    fetchImpl?: typeof fetch | undefined;
    env?: Record<string, string | undefined> | undefined;
  } = {},
): Promise<AlgorithmicFundingGraph> {
  const cleanRoot = typeof rootAddress === "string" ? rootAddress.trim() : "";
  const fetchImpl = options.fetchImpl ?? fetch;
  const env = options.env ?? (typeof process !== "undefined" ? process.env : {});
  const isVitest = typeof process !== "undefined" && Boolean(process.env["VITEST"]);
  const generatedAt = new Date().toISOString();

  let rpcConfig: RpcConfig | null = null;
  if (options.rpcConfig !== undefined) {
    rpcConfig = options.rpcConfig;
  } else if (!isVitest) {
    try {
      rpcConfig = readRpcConfig(env, { isPro: Boolean(options.isPro) });
    } catch {
      rpcConfig = null;
    }
  }

  const rootLayer1 = screenAddressLayer1Sync(cleanRoot, env);
  const rootEntity = resolveSolanaEntity(cleanRoot);
  const rootInitialTaint = !rootLayer1.allowed ? 100 : intrinsicCategoryTaint(rootEntity.category);

  const emptySummary: AlgorithmicFundingGraph["summary"] = {
    maxTaintScore: rootInitialTaint,
    directOfacHit: !rootLayer1.allowed && rootLayer1.sanctioned,
    multiHopTaintHit: false,
    funderHhi: 0,
    singleSourceControlled: false,
    cexOrigins: [],
    bridgeOrMixerTouches: [],
    taintedPaths: [],
    distinctUpstreamFunders: 0,
    distinctDownstreamRecipients: 0,
  };

  if (!rpcConfig || !isValidSolanaAddress(cleanRoot)) {
    return {
      rootAddress: cleanRoot,
      rpcAvailable: false,
      hopsExplored: 0,
      rpcRequestsUsed: 0,
      nodes: cleanRoot
        ? [
            {
              id: cleanRoot,
              label: rootEntity.label,
              category: rootEntity.category === "ofac" ? "ofac" : "target",
              depth: 0,
              taintScore: rootInitialTaint,
              totalInboundLamports: "0",
              totalOutboundLamports: "0",
            },
          ]
        : [],
      edges: [],
      summary: emptySummary,
      generatedAt,
    };
  }

  let rpcRequestsUsed = 0;

  const loadAddressTxs = async (
    addr: string,
    limit: number,
  ): Promise<Array<{ signature: string; blockTime: number | null; tx: RawTransaction | null }>> => {
    try {
      rpcRequestsUsed += 1;
      const sigs = await getSignaturesForAddress(rpcConfig as RpcConfig, addr, limit, fetchImpl);
      const nonFailedSigs = sigs.filter((s) => s.err === null || s.err === undefined);
      const out: Array<{ signature: string; blockTime: number | null; tx: RawTransaction | null }> = [];
      for (let i = 0; i < nonFailedSigs.length; i += RPC_BATCH_SIZE) {
        const chunk = nonFailedSigs.slice(i, i + RPC_BATCH_SIZE);
        const batch = await Promise.all(
          chunk.map(async (s) => {
            try {
              rpcRequestsUsed += 1;
              const tx = await getTransaction(rpcConfig as RpcConfig, s.signature, fetchImpl);
              return {
                signature: s.signature,
                blockTime: typeof tx?.blockTime === "number" ? tx.blockTime : (s.blockTime ?? null),
                tx,
              };
            } catch {
              return { signature: s.signature, blockTime: s.blockTime ?? null, tx: null };
            }
          }),
        );
        out.push(...batch);
      }
      return out;
    } catch {
      return [];
    }
  };

  const rootMaxTxs = Math.max(2, Math.min(options.rootMaxTxs ?? 8, 12));
  const hop1Loaded = await loadAddressTxs(cleanRoot, rootMaxTxs);

  const edgeAccum = new Map<
    string,
    {
      source: string;
      target: string;
      lamports: bigint;
      txCount: number;
      latestSignature: string;
      latestBlockTime: number | null;
      isDust: boolean;
    }
  >();

  const nodeDepth = new Map<string, number>([[cleanRoot, 0]]);
  const touchedBridgeMixers = new Map<string, { address: string; label: string; category: string }>();

  const upsertEdge = (
    e: ExtractedSolEdge,
    signature: string,
    blockTime: number | null,
  ) => {
    const key = `${e.source}->${e.target}`;
    const prev = edgeAccum.get(key);
    if (prev) {
      prev.lamports += e.lamports;
      prev.txCount += 1;
      prev.isDust = prev.isDust && e.isDust;
      if ((blockTime ?? 0) > (prev.latestBlockTime ?? 0)) {
        prev.latestSignature = signature;
        prev.latestBlockTime = blockTime;
      }
    } else {
      edgeAccum.set(key, {
        source: e.source,
        target: e.target,
        lamports: e.lamports,
        txCount: 1,
        latestSignature: signature,
        latestBlockTime: blockTime,
        isDust: e.isDust,
      });
    }
  };

  const recordNodeDepth = (addr: string, depth: number) => {
    const prev = nodeDepth.get(addr);
    if (prev === undefined || Math.abs(depth) < Math.abs(prev)) {
      nodeDepth.set(addr, depth);
    }
  };

  for (const item of hop1Loaded) {
    if (!item.tx) continue;
    const flows = extractSolFlowsFromTx(item.tx, cleanRoot);
    for (const pid of flows.touchedPrograms) {
      const desc = HIGH_RISK_AND_BRIDGE_PROGRAMS.get(pid);
      if (desc) {
        touchedBridgeMixers.set(pid, {
          address: desc.programId,
          label: desc.name,
          category: desc.category,
        });
      }
    }
    for (const inEdge of flows.inbound) {
      upsertEdge(inEdge, item.signature, item.blockTime);
      recordNodeDepth(inEdge.source, -1);
    }
    for (const outEdge of flows.outbound) {
      upsertEdge(outEdge, item.signature, item.blockTime);
      recordNodeDepth(outEdge.target, 1);
    }
  }

  // Rank Hop-1 non-CEX, non-dust upstream funders by lamport volume for Hop-2 expansion
  const hop1Funders = Array.from(edgeAccum.values())
    .filter((e) => e.target === cleanRoot && !e.isDust)
    .sort((a, b) => (b.lamports > a.lamports ? 1 : b.lamports < a.lamports ? -1 : 0));

  const hop2Limit = Math.max(0, Math.min(options.hop2MaxFunders ?? 3, 4));
  const hop2TxsEach = Math.max(1, Math.min(options.hop2TxsPerFunder ?? 4, 5));
  const candidatesForHop2 = hop1Funders
    .filter((e) => {
      const ent = resolveSolanaEntity(e.source);
      return ent.category === "wallet"; // prune CEX, DEX, OFAC, Mixer terminals
    })
    .slice(0, hop2Limit);

  let hopsExplored = hop1Loaded.some((x) => x.tx !== null) ? 1 : 0;

  if (candidatesForHop2.length > 0) {
    hopsExplored = 2;
    const hop2Batches = await Promise.all(
      candidatesForHop2.map(async (funderEdge) => ({
        funder: funderEdge.source,
        txs: await loadAddressTxs(funderEdge.source, hop2TxsEach),
      })),
    );

    for (const batch of hop2Batches) {
      for (const item of batch.txs) {
        if (!item.tx) continue;
        const flows = extractSolFlowsFromTx(item.tx, batch.funder);
        for (const pid of flows.touchedPrograms) {
          const desc = HIGH_RISK_AND_BRIDGE_PROGRAMS.get(pid);
          if (desc) {
            touchedBridgeMixers.set(pid, {
              address: desc.programId,
              label: desc.name,
              category: desc.category,
            });
          }
        }
        for (const inEdge of flows.inbound) {
          // Avoid backward loop directly back to root
          if (inEdge.source === cleanRoot) continue;
          upsertEdge(inEdge, item.signature, item.blockTime);
          if (!nodeDepth.has(inEdge.source)) {
            recordNodeDepth(inEdge.source, -2);
          }
        }
      }
    }
  }

  // Build Node map + compute taint via topological Haircut/Poisoning decay (-2 -> -1 -> 0 -> 1)
  const inboundTotalByNode = new Map<string, bigint>();
  const outboundTotalByNode = new Map<string, bigint>();
  for (const e of edgeAccum.values()) {
    inboundTotalByNode.set(e.target, (inboundTotalByNode.get(e.target) ?? 0n) + e.lamports);
    outboundTotalByNode.set(e.source, (outboundTotalByNode.get(e.source) ?? 0n) + e.lamports);
  }

  const nodeTaint = new Map<string, number>();
  const nodeMeta = new Map<string, { label: string | null; category: EntityCategory | "target" }>();

  for (const [addr, depth] of nodeDepth.entries()) {
    const l1 = screenAddressLayer1Sync(addr, env);
    const ent = resolveSolanaEntity(addr);
    const effectiveCat: EntityCategory | "target" =
      !l1.allowed && l1.sanctioned
        ? "ofac"
        : depth === 0
          ? "target"
          : ent.category;
    const label =
      !l1.allowed && l1.sanctioned && !ent.label
        ? `OFAC: ${l1.entityName ?? "Designated Entity"}`
        : ent.label;

    nodeMeta.set(addr, { label, category: effectiveCat });
    const base =
      !l1.allowed && l1.sanctioned
        ? 100
        : intrinsicCategoryTaint(effectiveCat);
    nodeTaint.set(addr, base);
  }

  // Topological forward propagation by depth: -2 -> -1 -> 0 -> 1
  const taintedPaths: TaintedPathTrace[] = [];
  for (const passDepth of [-1, 0, 1]) {
    for (const [addr, depth] of nodeDepth.entries()) {
      if (depth !== passDepth) continue;
      const incoming = Array.from(edgeAccum.values()).filter((e) => e.target === addr);
      if (incoming.length === 0) continue;

      const totalIn = inboundTotalByNode.get(addr) ?? 0n;
      let maxIncomingScore = 0;

      for (const e of incoming) {
        const srcTaint = nodeTaint.get(e.source) ?? 0;
        if (srcTaint <= 0) continue;

        const share =
          totalIn > 0n ? Number(e.lamports) / Number(totalIn) : 1;
        const shareWeight = Math.max(TAINT_MIN_SHARE_FLOOR, Math.min(1, share));
        const propagated = Math.round(srcTaint * TAINT_DECAY_PER_HOP * shareWeight);
        if (propagated > maxIncomingScore) maxIncomingScore = propagated;

        if (propagated >= 15) {
          const srcMeta = nodeMeta.get(e.source);
          taintedPaths.push({
            hops: [e.source, addr],
            originCategory: (srcMeta?.category === "target" ? "wallet" : srcMeta?.category) ?? "wallet",
            originLabel: srcMeta?.label ?? e.source,
            propagatedScore: propagated,
            lamportsTransferred: e.lamports.toString(),
          });
        }
      }

      const currentTaint = nodeTaint.get(addr) ?? 0;
      nodeTaint.set(addr, Math.min(100, Math.max(currentTaint, maxIncomingScore)));
    }
  }

  const nodes: FundingGraphNode[] = Array.from(nodeDepth.entries())
    .map(([addr, depth]) => {
      const meta = nodeMeta.get(addr) ?? { label: null, category: "wallet" as const };
      return {
        id: addr,
        label: meta.label,
        category: meta.category,
        depth,
        taintScore: nodeTaint.get(addr) ?? 0,
        totalInboundLamports: (inboundTotalByNode.get(addr) ?? 0n).toString(),
        totalOutboundLamports: (outboundTotalByNode.get(addr) ?? 0n).toString(),
      };
    })
    .sort((a, b) => a.depth - b.depth || b.taintScore - a.taintScore);

  const edges: FundingGraphEdge[] = Array.from(edgeAccum.values())
    .map((e) => ({
      id: `${e.source}->${e.target}`,
      source: e.source,
      target: e.target,
      lamports: e.lamports.toString(),
      txCount: e.txCount,
      latestSignature: e.latestSignature,
      latestBlockTime: e.latestBlockTime,
      isDust: e.isDust,
    }))
    .sort((a, b) => (BigInt(b.lamports) > BigInt(a.lamports) ? 1 : -1))
    .slice(0, 36);

  // Concentration HHI over Hop-1 non-dust inbound SOL volumes
  const hop1Volumes = hop1Funders.map((e) => Number(e.lamports));
  const funderHhi = computeHerfindahlConcentration(hop1Volumes);

  const cexOrigins: AlgorithmicFundingGraph["summary"]["cexOrigins"] = [];
  for (const node of nodes) {
    if (node.category === "cex" && node.depth < 0) {
      const sent = BigInt(node.totalOutboundLamports);
      cexOrigins.push({
        address: node.id,
        label: node.label ?? "CEX Hot Wallet",
        lamports: sent.toString(),
        hop: Math.abs(node.depth),
      });
    }
  }

  const maxTaintScore = nodes.reduce((max, n) => Math.max(max, n.taintScore), 0);
  const directOfacHit = !rootLayer1.allowed && rootLayer1.sanctioned;
  const multiHopTaintHit = !directOfacHit && (nodeTaint.get(cleanRoot) ?? 0) >= 25;

  const distinctUpstreamFunders = new Set(
    edges.filter((e) => e.target === cleanRoot).map((e) => e.source),
  ).size;
  const distinctDownstreamRecipients = new Set(
    edges.filter((e) => e.source === cleanRoot).map((e) => e.target),
  ).size;

  return {
    rootAddress: cleanRoot,
    rpcAvailable: hopsExplored > 0,
    hopsExplored,
    rpcRequestsUsed,
    nodes,
    edges,
    summary: {
      maxTaintScore,
      directOfacHit,
      multiHopTaintHit,
      funderHhi,
      singleSourceControlled: hop1Volumes.length > 0 && funderHhi >= 0.75,
      cexOrigins,
      bridgeOrMixerTouches: Array.from(touchedBridgeMixers.values()),
      taintedPaths: taintedPaths.sort((a, b) => b.propagatedScore - a.propagatedScore).slice(0, 8),
      distinctUpstreamFunders,
      distinctDownstreamRecipients,
    },
    generatedAt,
  };
}
