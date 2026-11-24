export const AIRDROP_SEASON = 1;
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

export function formatTelegramAirdropPoints(
  activity: TelegramAirdropActivity,
  options: { isLinked: boolean },
): string {
  if (!options.isLinked) {
    return [
      "\u{1F3C6} <b>CADELYT Airdrop Season 1</b>",
      "",
      "Connect this Telegram chat to your CADELYT account to view Season 1 points.",
      "",
      "Open https://cadelyt.com/dashboard?tab=settings",
    ].join("\n");
  }

  const trackedWallets = safeNonNegativeInteger(activity.trackedWallets);
  const activityEvents = safeNonNegativeInteger(activity.activityEvents);
  const points = calculateAirdropSeasonOnePoints(activity);

  return [
    "\u{1F3C6} <b>CADELYT Airdrop Season 1</b>",
    "",
    `\u2b50 <b>Current Balance:</b> ${points.toLocaleString("en-US")} points`,
    `\u{1F4CA} Tracked wallets: ${trackedWallets.toLocaleString("en-US")}`,
    `\u26A1 Ingested activity events: ${activityEvents.toLocaleString("en-US")}`,
    "",
    `Each tracked wallet earns ${POINTS_PER_TRACKED_WALLET} points and each newly ingested activity earns ${POINTS_PER_ACTIVITY} points.`,
  ].join("\n");
}
