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

  // Accept any window.confirm automatically
  page.on("dialog", async (dialog) => {
    console.log(`Accepted dialog: ${dialog.message()}`);
    await dialog.accept();
  });

  console.log("1. Visiting Share URL...");
  await page.goto(SHARE_URL, { waitUntil: "networkidle" });

  console.log("2. Navigating to signin...");
  await page.goto(`${PREVIEW_BASE}/auth?mode=signin`, { waitUntil: "networkidle" });
  await page.fill("#email", TEST_EMAIL);
  await page.fill("#pw", TEST_PASSWORD);
  await page.click("button[type='submit']");
  await page.waitForURL("**/dashboard", { timeout: 15000 });
  await page.waitForTimeout(3000);

  // Close any open activity drawer
  const hideBtn = page.locator("button:has-text('Hide activity')");
  if (await hideBtn.count() > 0) {
    await hideBtn.first().click();
    await page.waitForTimeout(1000);
  }

  console.log("3. Removing Validator Beta Test...");
  const valRow = page.locator("tbody tr").filter({ hasText: "Validator Beta Test" });
  if (await valRow.count() > 0) {
    const removeBtn = valRow.locator("button:has-text('Remove')");
    await removeBtn.click();
    await page.waitForTimeout(2000);
  }

  console.log(`4. Adding Trader Wallet: ${TRADER_WALLET}...`);
  await page.fill("input[placeholder*='address' i], #address, input[name='address']", TRADER_WALLET);
  const labelInput = page.locator("input[placeholder*='name' i], #display_name, input[name='display_name']");
  if (await labelInput.isVisible()) {
    await labelInput.fill("Raydium Trader Bot");
  }
  const addBtn = page.locator("button:has-text('Add wallet')").first();
  await addBtn.click();
  await page.waitForTimeout(4000);

  console.log("5. Finding Raydium Trader Bot row and opening Activity drawer...");
  const traderRow = page.locator("tbody tr").filter({ hasText: TRADER_WALLET.slice(0, 6) });
  const actBtn = traderRow.locator("button:has-text('Activity')");
  await actBtn.click();
  await page.waitForTimeout(2000);

  console.log("6. Clicking Refresh to ingest live transactions for Trader Bot...");
  const refreshBtn = page.locator("button:has-text('Refresh')").first();
  await refreshBtn.click();
  console.log("Waiting 15s for Solana RPC ingestion...");
  await page.waitForTimeout(15000);

  console.log("7. Taking screenshot of Trader Bot activity...");
  await page.screenshot({ path: "scratch/step38-trader-bot-synced.png" });

  const deltaRow = page.locator("tr").filter({ hasText: "token delta" }).first();
  if (await deltaRow.isVisible()) {
    console.log("Found token delta row! Expanding it...");
    await deltaRow.click();
    await page.waitForTimeout(2000);
    await page.evaluate(() => window.scrollBy(0, 300));
    await page.waitForTimeout(1000);
    await page.screenshot({ path: "scratch/step39-trader-bot-deltas-expanded.png" });
  } else {
    console.log("No token delta row found in first page.");
  }

  console.log("Finished successfully!");
  await browser.close();
}

run().catch((e) => {
  console.error("Error:", e);
  process.exit(1);
});
