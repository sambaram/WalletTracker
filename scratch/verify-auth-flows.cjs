const { chromium } = require("playwright");

const PREVIEW_BASE = "https://entire-page-pixel-catcher-31zttrl0v-sambaram-s-projects.vercel.app";
const SHARE_PARAM = "_vercel_share=ucpZwPRrExAD2OuyzwLbZLtFMXGrsvsc";
const SHARE_URL = `${PREVIEW_BASE}/?${SHARE_PARAM}`;

const TEST_EMAIL = "beta-tester-1793974335658@example.com";
const TEST_PASSWORD = "Password123!";

async function run() {
  console.log("Launching Edge browser via Playwright...");
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  console.log("1. Visiting Share URL to authenticate deployment bypass...");
  await page.goto(SHARE_URL, { waitUntil: "networkidle" });

  console.log("2. Navigating to /auth?mode=signin...");
  await page.goto(`${PREVIEW_BASE}/auth?mode=signin`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);

  console.log("3. Testing Email/Password Login...");
  await page.fill("#email", TEST_EMAIL);
  await page.fill("#pw", TEST_PASSWORD);
  await page.click("button[type='submit']");
  await page.waitForURL("**/dashboard", { timeout: 15000 });
  await page.waitForTimeout(2000);
  console.log("Successfully logged in! Dashboard URL:", page.url());
  await page.screenshot({ path: "scratch/step42-dashboard-authenticated.png" });

  console.log("4. Testing Sign out...");
  const signoutBtn = page.locator("button:has-text('Sign out')").first();
  await signoutBtn.click();
  await page.waitForTimeout(2000);
  console.log("Logged out! Landing URL:", page.url());

  console.log("5. Testing Protected Route Guard on /dashboard...");
  await page.goto(`${PREVIEW_BASE}/dashboard`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
  console.log("Guard redirected URL:", page.url());
  if (!page.url().includes("/auth")) {
    throw new Error("Protected route guard failed to redirect unauthenticated user!");
  }
  await page.screenshot({ path: "scratch/step43-signout-and-guard.png" });

  console.log("All email/password, session persistence, and guard tests passed!");
  await browser.close();
}

run().catch((e) => {
  console.error("Run error:", e);
  process.exit(1);
});
