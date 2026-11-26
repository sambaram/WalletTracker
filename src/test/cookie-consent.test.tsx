import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CookieConsentBanner } from "@/components/site/CookieConsentBanner";

describe("CookieConsentBanner", () => {
  beforeEach(() => {
    try {
      localStorage.clear();
    } catch {}
  });

  it("renders on mount by default on every page load", () => {
    render(<CookieConsentBanner />);
    expect(screen.getByRole("complementary", { name: /cookie and privacy consent/i })).toBeDefined();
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
});
