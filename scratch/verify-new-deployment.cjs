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

  console.log("1. Visiting Share URL to set bypass cookie...");
  await page.goto(SHARE_URL, { waitUntil: "networkidle" });

  console.log("2. Navigating to signin...");
  await page.goto(`${PREVIEW_BASE}/auth?mode=signin`, { waitUntil: "networkidle" });
  await page.fill("#email", TEST_EMAIL);
  await page.fill("#pw", TEST_PASSWORD);
  await page.click("button[type='submit']");
  await page.waitForURL("**/dashboard", { timeout: 15000 });
  await page.waitForTimeout(3000);

  console.log("3. On dashboard. Finding Pump Fun Program row...");
  const pumpRow = page.locator("tr, div").filter({ hasText: "Pump Fun Program" }).first();
  const activityBtn = pumpRow.locator("button:has-text('Activity'), button:has-text('Hide activity')").first();
  const text = await activityBtn.innerText();
  if (text.includes("Activity") && !text.includes("Hide")) {
    await activityBtn.click();
    await page.waitForTimeout(3000);
  }

  console.log("4. Capturing activity drawer screenshot...");
  await page.screenshot({ path: "scratch/step30-new-deployment-activity.png" });

  // Look for any expandable token deltas
  const deltaRow = page.locator("tr").filter({ hasText: "token delta" }).first();
  if (await deltaRow.isVisible()) {
    console.log("5. Expanding token delta row...");
    await deltaRow.click();
    await page.waitForTimeout(2000);
    await page.evaluate(() => window.scrollBy(0, 300));
    await page.waitForTimeout(1000);
    await page.screenshot({ path: "scratch/step31-new-deployment-expanded.png" });
  }

  console.log("Verification finished successfully!");
  await browser.close();
}

run().catch((e) => {
  console.error("Run error:", e);
  process.exit(1);
});
