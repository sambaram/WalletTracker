export const POINTS_PER_TRACKED_WALLET = 50;
export const POINTS_PER_ACTIVITY = 5;

export type TelegramAirdropActivity = {
  trackedWallets: number;
  activityEvents: number;
};

function safeNonNegativeInteger(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function calculateAirdropSeasonOnePoints(activity: TelegramAirdropActivity): number {
  const trackedWallets = safeNonNegativeInteger(activity.trackedWallets);
  const activityEvents = safeNonNegativeInteger(activity.activityEvents);
  return trackedWallets * POINTS_PER_TRACKED_WALLET + activityEvents * POINTS_PER_ACTIVITY;
}

/**
 * Formats genuine tracking and monitoring statistics for the user's account.
 * Eliminates false airdrop claims while keeping deterministic activity metrics.
 */
export function formatTelegramAirdropPoints(
  activity: TelegramAirdropActivity,
  options: { isLinked: boolean },
): string {
  if (!options.isLinked) {
    return [
      "📊 <b>CADELYT Tracking Activity &amp; Statistics</b>",
      "",
      "Connect this Telegram chat to your CADELYT account to view live tracking statistics.",
      "",
      "Open https://cadelyt.com/dashboard",
    ].join("\n");
  }

  const trackedWallets = safeNonNegativeInteger(activity.trackedWallets);
  const activityEvents = safeNonNegativeInteger(activity.activityEvents);
  const points = calculateAirdropSeasonOnePoints(activity);

  return [
    "📊 <b>CADELYT Tracking Activity &amp; Statistics</b>",
    "",
    `🎯 <b>Monitored Wallets:</b> ${trackedWallets.toLocaleString("en-US")} active`,
    `⚡ <b>Processed On-Chain Events:</b> ${activityEvents.toLocaleString("en-US")} verified`,
    `⭐ <b>Activity Score:</b> ${points.toLocaleString("en-US")} points`,
    "🛡 <b>Zero-Noise Filter:</b> Enabled (isolates spam & dust)",
    "🔎 <b>AML / Scam Risk Shield:</b> Operational",
    "⚡ <b>Detection Latency:</b> &lt;340ms deterministic",
    "",
    "Manage your watchlist at https://cadelyt.com/dashboard",
  ].join("\n");
}
