const { chromium } = require("playwright");

const PREVIEW_BASE = "https://entire-page-pixel-catcher-e7iqgy2pg-sambaram-s-projects.vercel.app";
const SHARE_PARAM = "_vercel_share=inlC1a4XYqZPVItRprGMVbezrOZpNLFc";
const SHARE_URL = `${PREVIEW_BASE}/?${SHARE_PARAM}`;

const TEST_EMAIL = "beta-tester-1793974335658@example.com";
const TEST_PASSWORD = "Password123!";

async function run() {
  console.log("Launching Edge browser via Playwright...");
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 1200 } });
  const page = await context.newPage();

  console.log("1. Visiting Share URL...");
  await page.goto(SHARE_URL, { waitUntil: "networkidle" });

  console.log("2. Navigating to signin...");
  await page.goto(`${PREVIEW_BASE}/auth?mode=signin`, { waitUntil: "networkidle" });
  await page.fill("#email", TEST_EMAIL);
  await page.fill("#pw", TEST_PASSWORD);
  await page.click("button[type='submit']");
  await page.waitForURL("**/dashboard", { timeout: 15000 });
  await page.waitForTimeout(3000);

  console.log("3. Finding Raydium Vault row and clicking Activity...");
  const raydiumRow = page.locator("tr, div").filter({ hasText: "Raydium Vault" }).first();
  const activityBtn = raydiumRow.locator("button:has-text('Activity')").first();
  await activityBtn.click();
  await page.waitForTimeout(2000);

  console.log("4. In Activity drawer, clicking Refresh to trigger Solana Mainnet ingestion...");
  const refreshBtn = page.locator("button:has-text('Refresh')").first();
  await refreshBtn.click();
  console.log("Clicked Refresh! Waiting 15s for RPC fetch and persistence...");
  await page.waitForTimeout(15000);

  console.log("5. Taking screenshot after refresh...");
  await page.screenshot({ path: "scratch/step34-raydium-vault-synced.png" });

  console.log("6. Checking for token deltas in the table...");
  const deltaRow = page.locator("tr").filter({ hasText: "token delta" }).first();
  if (await deltaRow.isVisible()) {
    console.log("Found token delta row! Expanding it...");
    await deltaRow.click();
    await page.waitForTimeout(2000);
    await page.evaluate(() => window.scrollBy(0, 300));
    await page.waitForTimeout(1000);
    await page.screenshot({ path: "scratch/step35-raydium-vault-expanded.png" });
  } else {
    console.log("No token delta row found in first page or all are non-token transactions.");
  }

  console.log("Sync test complete!");
  await browser.close();
}

run().catch((e) => {
  console.error("Error during sync test:", e);
  process.exit(1);
});
