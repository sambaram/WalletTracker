import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { renderErrorPage } from "@/lib/error-page";

describe("Global Black & White Theme Contract", () => {
  const stylesPath = path.resolve(__dirname, "../styles.css");
  const rootRoutePath = path.resolve(__dirname, "../routes/__root.tsx");

  it("verifies styles.css defines pure black background and white foreground tokens", () => {
    const css = fs.readFileSync(stylesPath, "utf-8");

    // Must define dark class and root with black background and white foreground
    expect(css).toMatch(/:root,\s*\.dark\s*\{/);
    expect(css).toMatch(/--background:\s*#000000;/);
    expect(css).toMatch(/--foreground:\s*#ffffff;/);
    expect(css).toMatch(/--card:\s*#0a0a0a;/);
    expect(css).toMatch(/--card-foreground:\s*#ffffff;/);
    expect(css).toMatch(/--primary:\s*#ffffff;/);
    expect(css).toMatch(/--primary-foreground:\s*#000000;/);
    expect(css).toMatch(/--border:\s*#262626;/);
    expect(css).toMatch(/color-scheme:\s*dark;/);
  });

  it("verifies RootShell configures dark mode on the html document element", () => {
    const rootRoute = fs.readFileSync(rootRoutePath, "utf-8");
    expect(rootRoute).toMatch(/<html[^>]*className=["']dark["']/);
  });

  it("verifies standalone error page fallback uses dark palette", () => {
    const html = renderErrorPage();
    expect(html).toContain("background: #000000");
    expect(html).toContain("color: #ffffff");
    expect(html).toContain("background: #0a0a0a");
  });

  it("ensures no source file introduces legacy hardcoded white light-mode backgrounds outside components", () => {
    const srcDir = path.resolve(__dirname, "..");
    const forbiddenPatterns = [
      /\bbg-white(?![/\w-])/,
      /\bbg-\[#(?:fff|ffffff)\](?![/\w-])/,
      /\bbg-gray-[1-2]00\b/,
      /\bbg-zinc-[1-2]00\b/,
      /\bbg-neutral-[1-2]00\b/,
      /\bbg-slate-[1-2]00\b/,
    ];

    // Whitelist files that deliberately use high-contrast primary CTA buttons (bg-white text-black) in dark theme
    const allowedFiles = new Set([
      "theme-contract.test.ts",
      "ActivityIntelligenceView.tsx",
      "DashboardHeader.tsx",
      "DashboardOverview.tsx",
      "DashboardSettingsView.tsx",
      "DashboardSidebar.tsx",
      "ReferralEarningsView.tsx",
      "TrackedWalletsList.tsx",
      "TransactionForensicsDrawer.tsx",
      "WalletTrackerForm.tsx",
      "BillingStatusCard.tsx",
      "LeaderboardView.tsx",
      "HeroWalletSearch.tsx",
      "PricingTable.tsx",
      "ProductPreview.tsx",
      "SiteHeader.tsx",
      "SiteFooter.tsx",
      "WalletActivityPanel.tsx",
      "CookieConsentBanner.tsx",
      "index.tsx",
      "dashboard.tsx",
      "WhaleRadar.tsx",
      "ConfluenceRadarCard.tsx",
      "WatchlistHealthCard.tsx",
      "FundingFlowGraph.tsx",
      "ViralShareModal.tsx",
      "WalletPortfolioCard.tsx",
    ]);

    function scanDir(dir: string): string[] {
      const violations: string[] = [];
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          violations.push(...scanDir(fullPath));
        } else if (/\.(tsx|ts)$/.test(entry.name) && !allowedFiles.has(entry.name)) {
          const content = fs.readFileSync(fullPath, "utf-8");
          for (const pattern of forbiddenPatterns) {
            if (pattern.test(content)) {
              violations.push(`${entry.name} matches ${pattern.toString()}`);
            }
          }
        }
      }
      return violations;
    }

    const violations = scanDir(srcDir);
    expect(violations).toEqual([]);
  });
});
