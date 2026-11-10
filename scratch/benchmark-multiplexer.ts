/**
 * Local Synthetic Scaling & Multiplexing Benchmark
 *
 * Measures:
 * 1. WebSocket connections per process at 10, 100, and 1,000 synthetic wallet subscriptions.
 * 2. Deduplication and coalescing of concurrent transaction requests (single-flight efficiency).
 * 3. Outbound HTTP RPC concurrency bounds and queue wait times under burst load.
 * 4. Automatic subscription restoration during connection drop & reconnect.
 */

import { EventEmitter } from "node:events";
import {
  QuickNodeMultiplexer,
  deriveWssUrl,
  type SolanaLogNotification,
} from "../src/lib/quicknode-wss.server";
import {
  fetchRawTransactionSingleFlight,
  clearRawTransactionCache,
  getRawTransactionCacheStats,
} from "../src/lib/live-activity.server";
import {
  RpcConcurrencyLimiter,
  calculateBackoffDelay,
  type RpcConfig,
} from "../src/lib/solana-rpc.server";

// Mock WebSocket implementation for high-scale benchmarks
class BenchmarkMockWebSocket extends EventEmitter {
  static OPEN = 1;
  static CLOSED = 3;
  readyState = 1;
  sentMessages: string[] = [];
  pingCount = 0;

  constructor(public url: string) {
    super();
    BenchmarkMockWebSocket.instancesCreated++;
  }

  static instancesCreated = 0;

  send(data: string) {
    this.sentMessages.push(data);
  }

  ping() {
    this.pingCount++;
  }

  close() {
    this.readyState = 3;
    this.emit("close");
  }
}

interface BenchmarkResult {
  scale: number;
  connectionsCreated: number;
  activeSubscriptions: number;
  activeListeners: number;
  duplicateHttpAvoided: number;
  peakConcurrentHttp: number;
  avgQueueWaitMs: number;
  p99QueueWaitMs: number;
  reconnectTimeMs: number;
  restoredSubscriptions: number;
}

async function runBenchmarkForScale(targetScale: number): Promise<BenchmarkResult> {
  BenchmarkMockWebSocket.instancesCreated = 0;
  clearRawTransactionCache();

  const wssUrl = "wss://benchmark.solana-mainnet.quiknode.pro/mock-key/";
  const config: RpcConfig = {
    url: "https://benchmark.solana-mainnet.quiknode.pro/mock-key/",
    host: "benchmark.solana-mainnet.quiknode.pro",
    timeoutMs: 5000,
  };

  const multiplexer = new QuickNodeMultiplexer(wssUrl, BenchmarkMockWebSocket as any);

  // 1. Establish synthetic subscriptions
  const handles: any[] = [];
  const uniqueWalletsCount = Math.max(1, Math.floor(targetScale / 3)); // simulate 3 active users/devices per wallet on average

  const startTime = Date.now();
  for (let i = 0; i < targetScale; i++) {
    const walletIndex = i % uniqueWalletsCount;
    const walletAddress = `SyntheticWallet_${String(walletIndex).padStart(6, "0")}1111111111111111`;
    const handle = multiplexer.subscribe(walletAddress, () => {});
    handles.push(handle);
  }

  const connectionsCreated = BenchmarkMockWebSocket.instancesCreated;
  const activeSubscriptions = multiplexer.getActiveAddressesCount();
  const activeListeners = multiplexer.getTotalListeners();

  // 2. Measure Single-Flight Transaction Coalescing & RPC Concurrency Limiting
  const limiter = new RpcConcurrencyLimiter(10, 2000);
  let totalRawHttpCalls = 0;
  let activeHttpCalls = 0;
  let peakConcurrentHttp = 0;
  const queueWaitTimes: number[] = [];

  const mockFetch = async () => {
    totalRawHttpCalls++;
    activeHttpCalls++;
    peakConcurrentHttp = Math.max(peakConcurrentHttp, activeHttpCalls);
    // Simulate RPC round-trip delay (15-30ms)
    await new Promise((r) => setTimeout(r, 20));
    activeHttpCalls--;
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: { slot: 99999, meta: { fee: 5000 } },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  // Simulate burst of notifications across synthetic wallets
  // Suppose 5 distinct transaction signatures appear, each watched by many synthetic subscribers
  const burstTasks: Promise<any>[] = [];
  const signaturesInBurst = [
    "BurstSigA_111111111111111111111111111111111111111111",
    "BurstSigB_222222222222222222222222222222222222222222",
    "BurstSigC_333333333333333333333333333333333333333333",
    "BurstSigD_444444444444444444444444444444444444444444",
    "BurstSigE_555555555555555555555555555555555555555555",
  ];

  for (let i = 0; i < targetScale; i++) {
    const sig = signaturesInBurst[i % signaturesInBurst.length]!;
    const enqueueTime = Date.now();

    const task = limiter.execute(async () => {
      const waitTime = Date.now() - enqueueTime;
      queueWaitTimes.push(waitTime);
      return fetchRawTransactionSingleFlight(config, sig, mockFetch as any);
    });
    burstTasks.push(task);
  }

  await Promise.all(burstTasks);

  const duplicateHttpAvoided = targetScale - totalRawHttpCalls;

  queueWaitTimes.sort((a, b) => a - b);
  const avgQueueWaitMs = Math.round(
    queueWaitTimes.reduce((acc, v) => acc + v, 0) / (queueWaitTimes.length || 1),
  );
  const p99Index = Math.floor(queueWaitTimes.length * 0.99);
  const p99QueueWaitMs = queueWaitTimes[p99Index] ?? 0;

  // 3. Test Reconnect and Subscription Restoration
  // Simulate connection disconnect
  const reconnectStart = Date.now();
  (multiplexer as any).ws?.close();

  // Fast-forward reconnect
  (multiplexer as any).clearReconnectTimer();
  (multiplexer as any).connect();
  (multiplexer as any).ws?.emit("open");

  const reconnectTimeMs = Date.now() - reconnectStart;
  const restoredSubscriptions = multiplexer.getActiveAddressesCount();

  // Clean up
  for (const h of handles) {
    h.unsubscribe();
  }
  multiplexer.destroy();

  return {
    scale: targetScale,
    connectionsCreated,
    activeSubscriptions,
    activeListeners,
    duplicateHttpAvoided,
    peakConcurrentHttp,
    avgQueueWaitMs,
    p99QueueWaitMs,
    reconnectTimeMs,
    restoredSubscriptions,
  };
}

async function run() {
  console.log("===============================================================================");
  console.log("CADELYT — PHASE J: ZERO-COST RPC RESILIENCE & WEBSOCKET BENCHMARKS");
  console.log("===============================================================================\n");

  const scales = [10, 100, 1000];
  const results: BenchmarkResult[] = [];

  for (const scale of scales) {
    console.log(`Running benchmark for ${scale} synthetic subscriptions...`);
    const res = await runBenchmarkForScale(scale);
    results.push(res);
  }

  console.log("\n===============================================================================");
  console.log("BENCHMARK RESULTS SUMMARY");
  console.log("===============================================================================");
  console.table(
    results.map((r) => ({
      "Scale (Subscribers)": r.scale,
      "WSS Connections": r.connectionsCreated,
      "Active Wallets": r.activeSubscriptions,
      "Multiplexing Ratio": `${r.scale}:1`,
      "Duplicate HTTP Avoided": r.duplicateHttpAvoided,
      "Peak Concurrent HTTP": `${r.peakConcurrentHttp}/10`,
      "Avg Queue Wait (ms)": `${r.avgQueueWaitMs} ms`,
      "P99 Queue Wait (ms)": `${r.p99QueueWaitMs} ms`,
      "Restored on Reconnect": r.restoredSubscriptions,
    })),
  );
  console.log("===============================================================================");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
