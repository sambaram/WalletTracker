import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const posthogMock = vi.hoisted(() => ({
  init: vi.fn(),
  capture: vi.fn(),
  identify: vi.fn(),
  reset: vi.fn(),
}));

vi.mock("posthog-js", () => ({ default: posthogMock }));

import {
  ANALYTICS_CONSENT_STORAGE_KEY,
  captureAnalyticsEvent,
  capturePageview,
  getPostHogClientConfig,
  hasAnalyticsConsent,
  identifyAnalyticsUser,
  initAnalytics,
  isAnalyticsReady,
  readAnalyticsConsent,
  resetAnalytics,
  resetAnalyticsStateForTests,
} from "./analytics";

function setConsent(value: "accepted" | "essential"): void {
  window.localStorage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, value);
}

describe("analytics consent", () => {
  beforeEach(() => {
    resetAnalyticsStateForTests();
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetAnalyticsStateForTests();
    window.localStorage.clear();
  });

  it("reports no consent before the banner is answered", () => {
    expect(readAnalyticsConsent()).toBeNull();
    expect(hasAnalyticsConsent()).toBe(false);
  });

  it("distinguishes accepted from essential", () => {
    setConsent("essential");
    expect(readAnalyticsConsent()).toBe("essential");
    expect(hasAnalyticsConsent()).toBe(false);

    setConsent("accepted");
    expect(hasAnalyticsConsent()).toBe(true);
  });

  it("ignores unknown stored values", () => {
    window.localStorage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, "yes-please");
    expect(readAnalyticsConsent()).toBeNull();
  });
});

describe("PostHog configuration", () => {
  beforeEach(() => {
    resetAnalyticsStateForTests();
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetAnalyticsStateForTests();
  });

  it("is disabled without a project key", () => {
    expect(getPostHogClientConfig()).toBeNull();
  });

  it("accepts a public project key and defaults the host", () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "phc_abcdefghijklmnop1234");
    expect(getPostHogClientConfig()).toEqual({
      key: "phc_abcdefghijklmnop1234",
      host: "https://us.i.posthog.com",
    });
  });

  it("honours a custom host (EU region)", () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "phc_abcdefghijklmnop1234");
    vi.stubEnv("VITE_POSTHOG_HOST", "https://eu.i.posthog.com");
    expect(getPostHogClientConfig()?.host).toBe("https://eu.i.posthog.com");
  });

  it("rejects a personal API key so it can never ship to the browser", () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "phx_personal_secret_key");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(getPostHogClientConfig()).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("PostHog initialisation", () => {
  beforeEach(() => {
    resetAnalyticsStateForTests();
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetAnalyticsStateForTests();
    window.localStorage.clear();
  });

  it("loads nothing before consent, even with a valid key", async () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "phc_abcdefghijklmnop1234");
    await expect(initAnalytics()).resolves.toBeNull();
    expect(posthogMock.init).not.toHaveBeenCalled();
    expect(isAnalyticsReady()).toBe(false);
  });

  it("does not initialise on 'essential only'", async () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "phc_abcdefghijklmnop1234");
    setConsent("essential");
    await expect(initAnalytics()).resolves.toBeNull();
    expect(posthogMock.init).not.toHaveBeenCalled();
  });

  it("initialises once after consent and shares the client", async () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "phc_abcdefghijklmnop1234");
    setConsent("accepted");

    const [first, second] = await Promise.all([initAnalytics(), initAnalytics()]);

    expect(first).toBe(second);
    expect(isAnalyticsReady()).toBe(true);
    expect(posthogMock.init).toHaveBeenCalledTimes(1);
    const [key, options] = posthogMock.init.mock.calls[0] ?? [];
    expect(key).toBe("phc_abcdefghijklmnop1234");
    expect(options).toMatchObject({
      api_host: "https://us.i.posthog.com",
      capture_pageview: false,
      disable_session_recording: true,
    });
  });

  it("enables session replay only when explicitly opted in", async () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "phc_abcdefghijklmnop1234");
    vi.stubEnv("VITE_POSTHOG_SESSION_REPLAY", "true");
    setConsent("accepted");

    await initAnalytics();

    expect(posthogMock.init.mock.calls[0]?.[1]).toMatchObject({
      disable_session_recording: false,
    });
  });

  it("forwards events only to an initialised client", async () => {
    // No consent yet: every helper is a silent no-op.
    capturePageview("/dashboard");
    captureAnalyticsEvent("trade_alert_opened", { mint: "abc" });
    identifyAnalyticsUser("user-1");
    resetAnalytics();
    expect(posthogMock.capture).not.toHaveBeenCalled();

    vi.stubEnv("VITE_POSTHOG_KEY", "phc_abcdefghijklmnop1234");
    setConsent("accepted");
    await initAnalytics();

    capturePageview("/dashboard");
    captureAnalyticsEvent("trade_alert_opened", { mint: "abc" });
    identifyAnalyticsUser("user-1");
    resetAnalytics();

    expect(posthogMock.capture).toHaveBeenCalledWith("$pageview", {
      $current_url: window.location.href,
      path: "/dashboard",
    });
    expect(posthogMock.capture).toHaveBeenCalledWith("trade_alert_opened", { mint: "abc" });
    expect(posthogMock.identify).toHaveBeenCalledWith("user-1", undefined);
    expect(posthogMock.reset).toHaveBeenCalled();
  });

  it("ignores empty event names and never throws", async () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "phc_abcdefghijklmnop1234");
    setConsent("accepted");
    await initAnalytics();

    expect(() => captureAnalyticsEvent("   ")).not.toThrow();
    expect(posthogMock.capture).not.toHaveBeenCalled();
  });
});
