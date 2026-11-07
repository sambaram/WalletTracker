import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { BetaOnboardingCard } from "./BetaOnboardingCard";

describe("BetaOnboardingCard Component", () => {
  it("1. Renders onboarding guide with 3 clear steps when isOpen is true", () => {
    render(<BetaOnboardingCard isOpen={true} onDismiss={() => {}} />);

    expect(screen.getByText("Closed Beta Guide")).toBeInTheDocument();
    expect(screen.getByText("Track wallets. Decode the chain.")).toBeInTheDocument();
    expect(screen.getByText("Add a Public Wallet")).toBeInTheDocument();
    expect(screen.getByText("Inspect Token Deltas")).toBeInTheDocument();
    expect(screen.getByText("Refresh On Demand")).toBeInTheDocument();
    expect(screen.getByText("Free plan includes up to 3 tracked wallets.", { exact: false })).toBeInTheDocument();
  });

  it("2. Returns null when isOpen is false", () => {
    const { container } = render(<BetaOnboardingCard isOpen={false} onDismiss={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it("3. Clicking Dismiss Guide triggers onDismiss callback", () => {
    const onDismiss = vi.fn();
    render(<BetaOnboardingCard isOpen={true} onDismiss={onDismiss} />);

    const dismissButton = screen.getByRole("button", { name: "Dismiss Guide" });
    fireEvent.click(dismissButton);

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("4. Clicking X button triggers onDismiss callback", () => {
    const onDismiss = vi.fn();
    render(<BetaOnboardingCard isOpen={true} onDismiss={onDismiss} />);

    const closeButton = screen.getByRole("button", { name: "Dismiss guide" });
    fireEvent.click(closeButton);

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("5. Clearly communicates live features vs in-development roadmap items", () => {
    render(<BetaOnboardingCard isOpen={true} onDismiss={() => {}} />);

    expect(screen.getByText("Live Features:")).toBeInTheDocument();
    expect(screen.getByText("Wallet Watchlist")).toBeInTheDocument();
    expect(screen.getByText("Token Balance Deltas")).toBeInTheDocument();
    expect(screen.getByText("Smart Money & Bot Alerts (In Development)")).toBeInTheDocument();
  });
});
