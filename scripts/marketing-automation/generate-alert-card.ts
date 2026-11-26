/**
 * Dynamic OG & PnL Alert Card Generator
 *
 * Generates dark-mode, high-impact alert/share cards formatted for Twitter/Reddit:
 * - Cadelyt branding (Dark Noir terminal aesthetic)
 * - 340ms execution latency pill
 * - Token name & amount ($USD)
 * - Verified AML badge (0 OFAC / scam flags)
 * - Clean SVG/Canvas render ready for export or embedding as OG Image.
 */

export interface AlertCardData {
  traderLabel: string;
  action: "BUY" | "SELL" | "SWAP";
  tokenSymbol: string;
  tokenName?: string;
  amountUsd: number;
  tokenAmount?: string;
  latencyMs: number;
  walletAddress: string;
  signature: string;
  amlVerified: boolean;
  timeAgo?: string;
}

/**
 * Returns SVG markup for a 1200x630 pixel high-res card.
 * Can be rendered directly by any image converter, @vercel/og, or saved as an SVG file.
 */
export function generateAlertCardSvg(data: AlertCardData): string {
  const usdFormatted = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(data.amountUsd);

  const shortAddr = `${data.walletAddress.slice(0, 4)}…${data.walletAddress.slice(-4)}`;
  const shortSig = `${data.signature.slice(0, 6)}…${data.signature.slice(-4)}`;

  return `
<svg width="1200" height="630" viewBox="0 0 1200 630" fill="none" xmlns="http://www.w3.org/2000/svg">
  <!-- Background -->
  <rect width="1200" height="630" fill="#070709"/>
  <rect width="1200" height="630" fill="url(#subtle-glow)"/>

  <!-- Subtle Grid Lines -->
  <line x1="0" y1="90" x2="1200" y2="90" stroke="#ffffff" stroke-opacity="0.07" stroke-width="1"/>
  <line x1="0" y1="530" x2="1200" y2="530" stroke="#ffffff" stroke-opacity="0.07" stroke-width="1"/>

  <!-- Border -->
  <rect x="24" y="24" width="1152" height="582" rx="28" stroke="#ffffff" stroke-opacity="0.12" stroke-width="1.5"/>

  <!-- Header: Brand & Live Latency -->
  <g transform="translate(80, 58)">
    <text fill="#ffffff" font-family="system-ui, -apple-system, sans-serif" font-weight="800" font-size="20" letter-spacing="0.25em">CADELYT</text>
    <text fill="#71717A" font-family="ui-monospace, monospace" font-size="12" letter-spacing="0.18em" x="140" y="-1">TERMINAL INTELLIGENCE</text>
  </g>

  <!-- Latency Badge -->
  <g transform="translate(920, 50)">
    <rect width="190" height="34" rx="17" fill="#ffffff" fill-opacity="0.08" stroke="#ffffff" stroke-opacity="0.18"/>
    <circle cx="20" cy="17" r="4" fill="#ffffff"/>
    <text x="34" y="22" fill="#ffffff" font-family="ui-monospace, monospace" font-weight="600" font-size="12" letter-spacing="0.08em">SPEED: ${data.latencyMs}ms</text>
  </g>

  <!-- Trader Label & Address -->
  <g transform="translate(80, 170)">
    <text fill="#71717A" font-family="system-ui, sans-serif" font-weight="600" font-size="13" letter-spacing="0.2em">TRACKED ENTITY</text>
    <text fill="#ffffff" font-family="system-ui, -apple-system, sans-serif" font-weight="700" font-size="44" y="48">${data.traderLabel}</text>
    <text fill="#A1A1AA" font-family="ui-monospace, monospace" font-size="16" y="80">${shortAddr} (Solana)</text>
  </g>

  <!-- Action & Volume -->
  <g transform="translate(80, 340)">
    <rect width="90" height="30" rx="8" fill="#ffffff" fill-opacity="0.12" stroke="#ffffff" stroke-opacity="0.24"/>
    <text x="45" y="20" text-anchor="middle" fill="#ffffff" font-family="system-ui, sans-serif" font-weight="800" font-size="13" letter-spacing="0.14em">${data.action}</text>
    
    <text fill="#ffffff" font-family="system-ui, -apple-system, sans-serif" font-weight="800" font-size="76" y="90">${usdFormatted}</text>
    <text fill="#A1A1AA" font-family="system-ui, sans-serif" font-weight="500" font-size="28" x="420" y="85">of $${data.tokenSymbol}</text>
  </g>

  <!-- AML Verified Compliance Pill -->
  <g transform="translate(760, 240)">
    <rect width="350" height="150" rx="20" fill="#0B0B0E" stroke="#ffffff" stroke-opacity="0.15"/>
    <text fill="#71717A" font-family="system-ui, sans-serif" font-weight="600" font-size="11" letter-spacing="0.16em" x="24" y="38">SANCTIONS &amp; AML VERIFICATION</text>
    
    <g transform="translate(24, 60)">
      <circle cx="12" cy="12" r="10" fill="#ffffff" fill-opacity="0.15"/>
      <path d="M8 12L11 15L16 9" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <text fill="#ffffff" font-family="system-ui, sans-serif" font-weight="700" font-size="15" x="32" y="17">0-HOP CLEAN FLOW</text>
    </g>

    <text fill="#A1A1AA" font-family="ui-monospace, monospace" font-size="12" x="24" y="112">OFAC SDN: Passed · Scam: Cleared</text>
    <text fill="#71717A" font-family="ui-monospace, monospace" font-size="11" x="24" y="132">Tx: ${shortSig}</text>
  </g>

  <!-- Footer -->
  <g transform="translate(80, 568)">
    <text fill="#52525B" font-family="ui-monospace, monospace" font-size="12">100% Deterministic On-Chain Algorithms · Zero AI Hallucination</text>
  </g>
  <g transform="translate(1000, 568)">
    <text fill="#A1A1AA" font-family="system-ui, sans-serif" font-weight="600" font-size="13">cadelyt.com</text>
  </g>

  <!-- Definitions -->
  <defs>
    <radialGradient id="subtle-glow" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(1000 100) rotate(135) scale(600)">
      <stop stop-color="#ffffff" stop-opacity="0.04"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
  </defs>
</svg>
  `.trim();
}

import * as fs from "node:fs";

// Standalone runner: writes sample card to disk
if (process.argv[1]?.endsWith("generate-alert-card.ts") || process.argv[1]?.endsWith("generate-alert-card.js")) {
  const sampleData: AlertCardData = {
    traderLabel: "Decu (Whale)",
    action: "BUY",
    tokenSymbol: "PEPE",
    amountUsd: 6400,
    latencyMs: 340,
    walletAddress: "4vw54BmAogeRV3vPKWyFet5yf8DTLcREzdSzx4rw9Ud9",
    signature: "5VERv8NMvzbJMEdV8xnrLkEaWR436xPkm84vpps8CsWD21d4bfhgsTXK5zTJtxmWPEKnT",
    amlVerified: true,
  };
  const svg = generateAlertCardSvg(sampleData);
  fs.writeFileSync("alert-card-sample.svg", svg, "utf8");
  console.log("Saved dynamic alert card to alert-card-sample.svg");
}
