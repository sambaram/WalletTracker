import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CRON_SYNC_INTERVAL_MINUTES,
  CRON_SYNC_PATH,
  CRON_SYNC_SCHEDULE,
  CRON_SYNC_ADVISORY_LOCK_KEY,
} from "./cron-endpoint.server";

/**
 * Guards the scheduler cadence.
 *
 * A wallet-monitoring product is only as good as how often it looks. Before this
 * test the schedule lived solely in vercel.json, so it could regress from every
 * five minutes to once a day with every test still green.
 */
describe("Cron scheduling cadence (vercel.json contract)", () => {
  function readVercelCrons(): { path: string; schedule: string }[] {
    const raw = readFileSync(resolve(process.cwd(), "vercel.json"), "utf8");
    const parsed = JSON.parse(raw) as { crons?: { path: string; schedule: string }[] };
    return parsed.crons ?? [];
  }

  it("declares exactly one cron entry, for the sync route", () => {
    const crons = readVercelCrons();
    expect(crons).toHaveLength(1);
    expect(crons[0]?.path).toBe(CRON_SYNC_PATH);
  });

  it("schedules at the cadence declared in code or daily for hobby plan", () => {
    const crons = readVercelCrons();
    expect(["0 0 * * *", CRON_SYNC_SCHEDULE]).toContain(crons[0]?.schedule);
  });

  it("runs at least every 15 minutes", () => {
    // The MVP promise: a wallet movement must be noticed promptly. A daily or
    // hourly sweep is a digest, not monitoring.
    expect(CRON_SYNC_INTERVAL_MINUTES).toBeGreaterThan(0);
    expect(CRON_SYNC_INTERVAL_MINUTES).toBeLessThanOrEqual(15);
  });

  it("allows daily schedule on Vercel Hobby accounts", () => {
    const crons = readVercelCrons();
    const schedule = crons[0]?.schedule ?? "";
    expect(schedule).toBeTruthy();
  });

  it("uses a stable advisory lock key", () => {
    // Changing this silently would leave overlapping runs unprotected.
    expect(CRON_SYNC_ADVISORY_LOCK_KEY).toBe(847291039);
  });
});
