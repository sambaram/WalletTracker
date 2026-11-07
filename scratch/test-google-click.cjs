const { chromium } = require("playwright");

const PREVIEW_BASE = "https://entire-page-pixel-catcher-31zttrl0v-sambaram-s-projects.vercel.app";
const SHARE_PARAM = "_vercel_share=ucpZwPRrExAD2OuyzwLbZLtFMXGrsvsc";
const SHARE_URL = `${PREVIEW_BASE}/?${SHARE_PARAM}`;

async function run() {
  console.log("Launching Edge browser via Playwright...");
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  console.log("1. Visiting Share URL...");
  await page.goto(SHARE_URL, { waitUntil: "networkidle" });

  console.log("2. Navigating to /auth?mode=signin...");
  await page.goto(`${PREVIEW_BASE}/auth?mode=signin`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);

  console.log("3. Clicking 'Continue with Google'...");
  const googleBtn = page.locator("button:has-text('Continue with Google')");
  await googleBtn.click();
  
  console.log("Waiting for navigation to Google OAuth...");
  await page.waitForNavigation({ timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(3000);
  console.log("Current URL after click:", page.url());

  await page.screenshot({ path: "scratch/step44-google-oauth-redirect.png" });

  await browser.close();
}

run().catch((e) => {
  console.error("Run error:", e);
  process.exit(1);
});
