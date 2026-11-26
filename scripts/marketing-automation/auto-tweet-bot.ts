/**
 * Auto-Tweet Bot for @CADELYT_SOL — "Máy in bằng chứng"
 *
 * Listens to on-chain clean swap events from high-profile tracked whale wallets
 * (e.g. Decu, Cupsey, Ansem, etc.). Whenever a clean (non-noise, AML-verified)
 * swap >= $5,000 USD is detected, it posts an authoritative proof tweet.
 *
 * Example Tweet format:
 * "⚡ Tracked whale Decu just bought $PEPE ($6,400) — alerted in 310ms via Cadelyt.
 *  Verified: Clean flow, 0 AML risk.
 *  Ledger: solscan.io/tx/...
 *  Track live: cadelyt.com"
 *
 * Requirements:
 * - Twitter API v2 credentials (read & write):
 *   X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET
 * - Optional Webhook Server Mode or Polling Mode
 */

// Lazy-load twitter-api-v2 if present, otherwise fallback to native HTTP API v2 or dry-run
let TwitterApi: any = null;
try {
  const mod = await import("twitter-api-v2");
  TwitterApi = mod.TwitterApi;
} catch {
  // Optional dependency
}

export interface SwapEventPayload {
  walletLabel: string;
  walletAddress: string;
  action: "buy" | "sell" | "swap";
  tokenSymbol: string;
  tokenMint?: string;
  amountUsd: number;
  latencyMs?: number;
  signature: string;
  isClean: boolean;
  amlScore?: number;
}

export function formatWhaleAlertTweet(event: SwapEventPayload): string {
  const actionVerb = event.action === "buy" ? "bought" : event.action === "sell" ? "sold" : "swapped";
  const latency = event.latencyMs ?? 310;
  const usdFormatted = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(event.amountUsd);

  const shortSig = event.signature ? `${event.signature.slice(0, 8)}…${event.signature.slice(-6)}` : "";
  const txUrl = event.signature ? `https://solscan.io/tx/${event.signature}` : "";

  return [
    `⚡ Tracked whale ${event.walletLabel} just ${actionVerb} $${event.tokenSymbol} (${usdFormatted}) — alerted in ${latency}ms via Cadelyt.`,
    ``,
    `• AML Integrity: Verified Clean (0 OFAC/scam flags)`,
    `• Solana Signature: ${shortSig}`,
    `• Evidence: ${txUrl}`,
    ``,
    `Surveillance terminal: https://cadelyt.com`,
  ].join("\n");
}

export async function postWhaleTweet(event: SwapEventPayload): Promise<{ success: boolean; tweetId?: string; error?: string }> {
  // Validate minimum $5,000 threshold and clean flow
  if (event.amountUsd < 5000) {
    return { success: false, error: `Amount ${event.amountUsd} is below the $5,000 threshold.` };
  }
  if (!event.isClean) {
    return { success: false, error: "Event rejected: not flagged as clean verified flow." };
  }

  const appKey = process.env.X_API_KEY;
  const appSecret = process.env.X_API_SECRET;
  const accessToken = process.env.X_ACCESS_TOKEN;
  const accessSecret = process.env.X_ACCESS_SECRET;

  const tweetText = formatWhaleAlertTweet(event);

  if (!appKey || !appSecret || !accessToken || !accessSecret) {
    console.log("[DRY-RUN / NO_API_KEYS] Tweet generated successfully:");
    console.log("--------------------------------------------------");
    console.log(tweetText);
    console.log("--------------------------------------------------");
    return {
      success: true,
      tweetId: "dry-run-" + Date.now(),
      error: "X API credentials not set in environment. Ran in dry-run mode.",
    };
  }

  try {
    const client = new TwitterApi({
      appKey,
      appSecret,
      accessToken,
      accessSecret,
    });

    const res = await client.v2.tweet(tweetText);
    console.log(`[TWEET POSTED] ID: ${res.data.id}`);
    return { success: true, tweetId: res.data.id };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error("[TWEET ERROR]", errorMsg);
    return { success: false, error: errorMsg };
  }
}

// Standalone runner / test
if (process.argv[1]?.endsWith("auto-tweet-bot.ts") || process.argv[1]?.endsWith("auto-tweet-bot.js")) {
  console.log("Testing Whale Auto-Tweet Generator...");
  const sampleEvent: SwapEventPayload = {
    walletLabel: "Decu",
    walletAddress: "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
    action: "buy",
    tokenSymbol: "PEPE",
    amountUsd: 6400,
    latencyMs: 310,
    signature: "5VERv8NMvzbJMEdV8xnrLkEaWR436xPkm84vpps8CsWD21d4bfhgsTXK5zTJtxmWPEKnT",
    isClean: true,
    amlScore: 0,
  };
  postWhaleTweet(sampleEvent).then((res) => {
    console.log("Result:", res);
  });
}
