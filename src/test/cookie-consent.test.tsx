import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CookieConsentBanner } from "@/components/site/CookieConsentBanner";

describe("CookieConsentBanner", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders when consent has not been recorded", () => {
    render(<CookieConsentBanner />);
    expect(screen.getByRole("region", { name: /cookie and privacy consent/i })).toBeDefined();
    expect(screen.getByText(/Data Privacy & Essential Cookies/i)).toBeDefined();
    expect(screen.getByRole("button", { name: /accept all/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /essential only/i })).toBeDefined();
  });

  it("does not render when consent is already accepted", () => {
    localStorage.setItem("cadelyt_cookie_consent_v1", "accepted");
    const { container } = render(<CookieConsentBanner />);
    expect(container.firstChild).toBeNull();
  });

  it("saves 'accepted' to localStorage and hides when 'Accept All' is clicked", () => {
    render(<CookieConsentBanner />);
    const acceptBtn = screen.getByRole("button", { name: /accept all/i });
    fireEvent.click(acceptBtn);

    expect(localStorage.getItem("cadelyt_cookie_consent_v1")).toBe("accepted");
    expect(screen.queryByRole("region", { name: /cookie and privacy consent/i })).toBeNull();
  });

  it("saves 'essential_only' to localStorage and hides when 'Essential Only' is clicked", () => {
    render(<CookieConsentBanner />);
    const declineBtn = screen.getByRole("button", { name: /essential only/i });
    fireEvent.click(declineBtn);

    expect(localStorage.getItem("cadelyt_cookie_consent_v1")).toBe("essential_only");
    expect(screen.queryByRole("region", { name: /cookie and privacy consent/i })).toBeNull();
  });
});
