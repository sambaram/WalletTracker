import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { PricingTable, PRICING_PLANS } from "./PricingTable";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, ...props }: any) => (
    <a href={typeof to === "string" ? to : "/auth"} {...props}>
      {children}
    </a>
  ),
}));

describe("PricingTable Component & Product Alignment", () => {
  it("1. PRICING_PLANS data matches backend database schema limits and pricing", () => {
    const freePlan = PRICING_PLANS.find((p) => p.id === "free");
    expect(freePlan).toBeDefined();
    expect(freePlan?.price).toBe("$0");
    expect(freePlan?.features).toContain("Up to 3 tracked Solana wallets");

    const proPlan = PRICING_PLANS.find((p) => p.id === "pro");
    expect(proPlan).toBeDefined();
    expect(proPlan?.name).toBe("Pro Pilot");
    expect(proPlan?.price).toBe("0.05 SOL");
    expect(proPlan?.features).toContain("Up to 25 tracked Solana wallets");
    expect(proPlan?.features).toContain("Telegram alert notifications (Setup required in beta)");
    expect(proPlan?.features).toContain("On-demand & scheduled batch activity syncing");

    const advancedPlan = PRICING_PLANS.find((p) => p.id === "advanced");
    expect(advancedPlan).toBeDefined();
    expect(advancedPlan?.price).toBe("In Development");
    expect(advancedPlan?.badge).toBe("Post-Beta");
    expect(advancedPlan?.ctaLink).toBe("#");

    const enterprisePlan = PRICING_PLANS.find((p) => p.id === "enterprise");
    expect(enterprisePlan).toBeDefined();
    expect(enterprisePlan?.price).toBe("Custom");
    expect(enterprisePlan?.badge).toBe("Roadmap");
  });

  it("2. Renders Free Tier with 3 wallet limit and Pro Pilot with 25 wallet limit", () => {
    render(<PricingTable />);

    expect(screen.getByText("Free")).toBeInTheDocument();
    expect(screen.getByText("Up to 3 tracked Solana wallets")).toBeInTheDocument();

    expect(screen.getByText("Pro Pilot")).toBeInTheDocument();
    expect(screen.getByText("0.05 SOL")).toBeInTheDocument();
    expect(screen.getByText("Up to 25 tracked Solana wallets")).toBeInTheDocument();
    expect(
      screen.getByText("Telegram alert notifications (Setup required in beta)"),
    ).toBeInTheDocument();
  });

  it("3. Renders Advanced plan as disabled roadmap item", () => {
    render(<PricingTable />);

    expect(screen.getByText("In Development")).toBeInTheDocument();
    expect(screen.getByText("Post-Beta")).toBeInTheDocument();
    const disabledButton = screen.getByRole("button", { name: /Planned for Q1 2027/i });
    expect(disabledButton).toBeDisabled();
  });
});
