/**
 * Cadelyt Live Whale Post Automation Service
 *
 * Scans recent verified on-chain activity from Cadelyt's Curated Whales
 * (or user tracked wallets). When a clean swap meeting criteria is detected:
 * 1. Formats proof tweet
 * 2. Generates high-res visual alert card SVG
 * 3. Dispatches tweet to X (@CADELYT_SOL) or outputs to pipeline
 */

export const CURATED_WHALES = [
  { label: "Decu (Smart Money)", address: "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9" },
  { label: "Cupsey (Whale)", address: "2MxsByU3X5gMaqwaNZYUZnHFTpB6yCMfUxxCoeWvWQ8J" },
  { label: "Ansem (Alpha)", address: "FZU5bqYanpBuBzGDHshQL9rZb8PYS45tyP9q44eQpGsK" },
];

import { formatWhaleAlertTweet, postWhaleTweet, type SwapEventPayload } from "./auto-tweet-bot.ts";
import { generateAlertCardSvg } from "./generate-alert-card.ts";
import * as fs from "node:fs";

export interface AutomationConfig {
  minUsdThreshold: number;
  pollIntervalSec: number;
  autoPostEnabled: boolean;
  outputLogPath: string;
}

const DEFAULT_CONFIG: AutomationConfig = {
  minUsdThreshold: 5000,
  pollIntervalSec: 60,
  autoPostEnabled: Boolean(process.env.X_API_KEY && process.env.X_ACCESS_TOKEN),
  outputLogPath: "automated-posts.log",
};

export class WhalePostAutomation {
  private config: AutomationConfig;
  private seenSignatures = new Set<string>();

  constructor(config: Partial<AutomationConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Evaluates a trade event and triggers automatic publishing if criteria are met
   */
  async processTradeEvent(event: SwapEventPayload) {
    if (this.seenSignatures.has(event.signature)) {
      return { skipped: true, reason: "Duplicate transaction signature" };
    }

    if (event.amountUsd < this.config.minUsdThreshold) {
      return { skipped: true, reason: `Under $${this.config.minUsdThreshold} threshold` };
    }

    if (!event.isClean) {
      return { skipped: true, reason: "Flagged by AML / noise filter" };
    }

    this.seenSignatures.add(event.signature);

    // 1. Generate visual card
    const cardSvg = generateAlertCardSvg({
      traderLabel: event.walletLabel,
      action: event.action === "buy" ? "BUY" : event.action === "sell" ? "SELL" : "SWAP",
      tokenSymbol: event.tokenSymbol,
      amountUsd: event.amountUsd,
      latencyMs: event.latencyMs ?? 340,
      walletAddress: event.walletAddress,
      signature: event.signature,
      amlVerified: true,
    });

    const cardFileName = `alert-${event.signature.slice(0, 8)}.svg`;
    fs.writeFileSync(cardFileName, cardSvg, "utf8");

    // 2. Post tweet via Twitter API v2
    const tweetResult = await postWhaleTweet(event);

    const logEntry = `[${new Date().toISOString()}] Signature: ${event.signature} | Amount: $${event.amountUsd} | Card: ${cardFileName} | Tweet: ${tweetResult.tweetId ?? "Dry-Run"}\n`;
    fs.appendFileSync(this.config.outputLogPath, logEntry, "utf8");

    console.log(`[AUTOMATION EMITTED] ${event.walletLabel} -> $${event.tokenSymbol} ($${event.amountUsd})`);
    return {
      success: true,
      tweetResult,
      cardFileName,
    };
  }
}

// Standalone runner demonstration
if (process.argv[1]?.endsWith("post-scheduler.ts") || process.argv[1]?.endsWith("post-scheduler.js")) {
  console.log("Starting Cadelyt Auto-Post Pipeline...");
  const engine = new WhalePostAutomation();

  const demoTrade: SwapEventPayload = {
    walletLabel: "Cupsey (Smart Money)",
    walletAddress: CURATED_WHALES[0]?.address || "2MxsByU3X5gMaqwaNZYUZnHFTpB6yCMfUxxCoeWvWQ8J",
    action: "buy",
    tokenSymbol: "BONK",
    amountUsd: 12500,
    latencyMs: 318,
    signature: "4KnpkS71hK2h6j9Z58F9N7p9DkM3Pz8gL5tXq2yR8vC7W1bT4nJ6sK8pM2n",
    isClean: true,
  };

  engine.processTradeEvent(demoTrade).then((res) => {
    console.log("Auto-post execution outcome:", res);
  });
}
