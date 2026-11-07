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

  // If any activity is open, close it
  const hideBtn = page.locator("button:has-text('Hide activity')");
  if (await hideBtn.count() > 0) {
    console.log("Closing existing open activity drawer...");
    await hideBtn.first().click();
    await page.waitForTimeout(1000);
  }

  console.log("3. Targeting Raydium Vault exact row in tbody...");
  const raydiumRow = page.locator("tbody tr").filter({ hasText: "Raydium Vault" });
  const actBtn = raydiumRow.locator("button:has-text('Activity')");
  console.log("Clicking Raydium Vault Activity button...");
  await actBtn.click();
  await page.waitForTimeout(2000);

  console.log("4. Verifying drawer header shows Raydium Vault address (5Q544f...)...");
  const drawerHeader = page.locator("h3, div").filter({ hasText: "5Q544f" }).first();
  await drawerHeader.waitFor({ timeout: 5000 });

  console.log("5. In Raydium Vault drawer, clicking Refresh to ingest from Solana Mainnet...");
  const refreshBtn = page.locator("button:has-text('Refresh')").first();
  await refreshBtn.click();
  console.log("Waiting 15s for Solana RPC ingestion...");
  await page.waitForTimeout(15000);

  console.log("6. Taking screenshot of Raydium Vault synced activity...");
  await page.screenshot({ path: "scratch/step36-raydium-vault-active.png" });

  const deltaRow = page.locator("tr").filter({ hasText: "token delta" }).first();
  if (await deltaRow.isVisible()) {
    console.log("Found token delta row for Raydium Vault! Expanding it...");
    await deltaRow.click();
    await page.waitForTimeout(2000);
    await page.evaluate(() => window.scrollBy(0, 300));
    await page.waitForTimeout(1000);
    await page.screenshot({ path: "scratch/step37-raydium-vault-deltas.png" });
  } else {
    console.log("No token deltas in recent transactions for Raydium Vault.");
  }

  console.log("Verification script finished cleanly!");
  await browser.close();
}

run().catch((e) => {
  console.error("Error:", e);
  process.exit(1);
});
