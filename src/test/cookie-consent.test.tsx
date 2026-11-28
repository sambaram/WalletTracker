import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CookieConsentBanner } from "@/components/site/CookieConsentBanner";
import { ANALYTICS_CONSENT_EVENT, ANALYTICS_CONSENT_STORAGE_KEY } from "@/lib/analytics";

describe("CookieConsentBanner", () => {
  beforeEach(() => {
    try {
      localStorage.clear();
    } catch {
      // jsdom can be configured without persistent local storage.
    }
  });

  it("renders on mount by default on every page load", () => {
    render(<CookieConsentBanner />);
    expect(
      screen.getByRole("complementary", { name: /cookie and privacy consent/i }),
    ).toBeDefined();
    expect(screen.getByText(/Privacy & Cookies:/i)).toBeDefined();
    expect(screen.getByRole("button", { name: /accept/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /essential/i })).toBeDefined();
  });

  it("hides when 'Accept' is clicked", () => {
    render(<CookieConsentBanner />);
    const acceptBtn = screen.getByRole("button", { name: /accept/i });
    fireEvent.click(acceptBtn);
    expect(screen.queryByRole("complementary", { name: /cookie and privacy consent/i })).toBeNull();
  });

  it("hides when 'Essential' is clicked", () => {
    render(<CookieConsentBanner />);
    const declineBtn = screen.getByRole("button", { name: /essential/i });
    fireEvent.click(declineBtn);
    expect(screen.queryByRole("complementary", { name: /cookie and privacy consent/i })).toBeNull();
  });

  it("hides when close X button is clicked", () => {
    render(<CookieConsentBanner />);
    const closeBtn = screen.getByRole("button", { name: /close banner/i });
    fireEvent.click(closeBtn);
    expect(screen.queryByRole("complementary", { name: /cookie and privacy consent/i })).toBeNull();
  });

  it("records the analytics choice and notifies the analytics layer", () => {
    const onConsent = vi.fn();
    window.addEventListener(ANALYTICS_CONSENT_EVENT, onConsent);

    render(<CookieConsentBanner />);
    fireEvent.click(screen.getByRole("button", { name: /accept analytics/i }));

    expect(window.localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY)).toBe("accepted");
    expect(onConsent).toHaveBeenCalledTimes(1);

    window.removeEventListener(ANALYTICS_CONSENT_EVENT, onConsent);
  });

  it("keeps analytics off when the visitor chooses 'Essential only'", () => {
    const onConsent = vi.fn();
    window.addEventListener(ANALYTICS_CONSENT_EVENT, onConsent);

    render(<CookieConsentBanner />);
    fireEvent.click(screen.getByRole("button", { name: /essential only/i }));

    expect(window.localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY)).toBe("essential");
    expect(onConsent).toHaveBeenCalledTimes(1);

    window.removeEventListener(ANALYTICS_CONSENT_EVENT, onConsent);
  });
});
