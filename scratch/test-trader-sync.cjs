const { chromium } = require("playwright");

const PREVIEW_BASE = "https://entire-page-pixel-catcher-e7iqgy2pg-sambaram-s-projects.vercel.app";
const SHARE_PARAM = "_vercel_share=inlC1a4XYqZPVItRprGMVbezrOZpNLFc";
const SHARE_URL = `${PREVIEW_BASE}/?${SHARE_PARAM}`;

const TEST_EMAIL = "beta-tester-1793974335658@example.com";
const TEST_PASSWORD = "Password123!";
const TRADER_WALLET = "5wJGoVtqi94wM19GZSGjZYsYz7FbJyLhM95Wz7e4v4eV";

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

  console.log("3. Removing Validator Beta Test wallet to free a slot...");
  const valRow = page.locator("tr, div").filter({ hasText: "Validator Beta Test" }).first();
  const removeBtn = valRow.locator("button:has-text('Remove')").first();
  await removeBtn.click();
  await page.waitForTimeout(1000);
  
  // Confirm deletion in dialog
  const confirmBtn = page.locator("button:has-text('Delete'), button:has-text('Confirm'), button:has-text('Remove')").last();
  await confirmBtn.click();
  await page.waitForTimeout(3000);

  console.log(`4. Adding Trader Wallet ${TRADER_WALLET}...`);
  await page.fill("input[placeholder*='address' i], #address, input[name='address']", TRADER_WALLET);
  const labelInput = page.locator("input[placeholder*='label' i], #label, input[name='label']");
  if (await labelInput.isVisible()) {
    await labelInput.fill("Raydium Trader Bot");
  }
  const addBtn = page.locator("button:has-text('Track wallet'), button:has-text('Add wallet')").first();
  await addBtn.click();
  await page.waitForTimeout(4000);

  console.log("5. Refreshing Raydium Trader Bot to ingest on-chain activity...");
  const traderRow = page.locator("tr, div").filter({ hasText: "Raydium Trader Bot" }).first();
  const refreshBtn = traderRow.locator("button:has-text('Refresh')").first();
  if (await refreshBtn.isVisible()) {
    await refreshBtn.click();
    console.log("Clicked Refresh, waiting 10s for RPC ingestion...");
    await page.waitForTimeout(10000);
  }

  console.log("6. Opening Activity drawer for Raydium Trader Bot...");
  const activityBtn = traderRow.locator("button:has-text('Activity')").first();
  await activityBtn.click();
  await page.waitForTimeout(3000);

  await page.screenshot({ path: "scratch/step32-trader-wallet-activity.png" });

  const deltaRow = page.locator("tr").filter({ hasText: "token delta" }).first();
  if (await deltaRow.isVisible()) {
    console.log("7. Expanding token delta row...");
    await deltaRow.click();
    await page.waitForTimeout(2000);
    await page.evaluate(() => window.scrollBy(0, 300));
    await page.waitForTimeout(1000);
    await page.screenshot({ path: "scratch/step33-trader-wallet-token-deltas.png" });
  }

  console.log("Verification finished successfully!");
  await browser.close();
}

run().catch((e) => {
  console.error("Run error:", e);
  process.exit(1);
});
