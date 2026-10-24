import { describe, expect, it } from "vitest";
import { SYNC_LIMIT_MAX, clampLimit } from "./activity.functions";

describe("clampLimit", () => {
  it("defaults to 25 when no limit is requested", () => {
    expect(clampLimit(undefined)).toBe(25);
  });

  it("never exceeds the effective maximum of 25", () => {
    expect(clampLimit(100)).toBe(SYNC_LIMIT_MAX);
    expect(clampLimit(1_000_000)).toBe(SYNC_LIMIT_MAX);
    expect(clampLimit(26)).toBe(SYNC_LIMIT_MAX);
  });

  it("exposes 25 as the maximum sync limit", () => {
    expect(SYNC_LIMIT_MAX).toBe(25);
  });

  it("passes through a limit at or below the maximum", () => {
    expect(clampLimit(25)).toBe(25);
    expect(clampLimit(10)).toBe(10);
    expect(clampLimit(1)).toBe(1);
  });

  it("floors sub-1 values at 1 so a sync always requests something", () => {
    expect(clampLimit(0)).toBe(1);
    expect(clampLimit(-5)).toBe(1);
  });
});
