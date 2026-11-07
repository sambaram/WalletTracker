import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { BetaOnboardingCard, BETA_ONBOARDING_STORAGE_KEY } from "./BetaOnboardingCard";

describe("BetaOnboardingCard Component", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("1. Renders onboarding guide with 3 clear steps for first-time user", () => {
    render(<BetaOnboardingCard forceShow={true} />);

    expect(screen.getByText("Closed Beta Guide")).toBeInTheDocument();
    expect(screen.getByText("Track wallets. Decode the chain.")).toBeInTheDocument();
    expect(screen.getByText("Add a Public Wallet")).toBeInTheDocument();
    expect(screen.getByText("Inspect Token Deltas")).toBeInTheDocument();
    expect(screen.getByText("Refresh On Demand")).toBeInTheDocument();
    expect(screen.getByText("Free plan includes up to 3 tracked wallets.", { exact: false })).toBeInTheDocument();
  });

  it("2. Dismissing stores dismissal in localStorage and hides guide", () => {
    render(<BetaOnboardingCard forceShow={true} />);

    const dismissButton = screen.getByRole("button", { name: "Dismiss Guide" });
    fireEvent.click(dismissButton);

    expect(localStorage.getItem(BETA_ONBOARDING_STORAGE_KEY)).toBe("true");
    expect(screen.queryByText("Closed Beta Guide")).not.toBeInTheDocument();
  });

  it("3. Clearly communicates live features vs in-development roadmap items", () => {
    render(<BetaOnboardingCard forceShow={true} />);

    expect(screen.getByText("Live Features:")).toBeInTheDocument();
    expect(screen.getByText("Wallet Watchlist")).toBeInTheDocument();
    expect(screen.getByText("Token Balance Deltas")).toBeInTheDocument();
    expect(screen.getByText("Smart Money & Bot Alerts (In Development)")).toBeInTheDocument();
  });
});
