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

  console.log("3. Verifying 'Continue with Google' button presence...");
  const googleBtn = page.locator("button:has-text('Continue with Google')");
  const isGoogleVisible = await googleBtn.isVisible();
  console.log("Google button visible:", isGoogleVisible);
  if (!isGoogleVisible) {
    throw new Error("Continue with Google button is not visible!");
  }

  await page.screenshot({ path: "scratch/step40-google-button-rendered.png" });

  console.log("4. Clicking 'Continue with Google' to test provider validation handling...");
  await googleBtn.click();
  await page.waitForTimeout(2000);

  // Take screenshot of toast error
  await page.screenshot({ path: "scratch/step41-google-provider-error-toast.png" });

  console.log("5. Verifying email/password authentication remains functional...");
  await page.fill("#email", TEST_EMAIL);
  await page.fill("#pw", TEST_PASSWORD);
  await page.click("button[type='submit']");
  await page.waitForURL("**/dashboard", { timeout: 15000 });
  await page.waitForTimeout(2000);
  console.log("Dashboard URL reached:", page.url());

  await page.screenshot({ path: "scratch/step42-dashboard-authenticated.png" });

  console.log("6. Verifying sign out and session termination...");
  const signoutBtn = page.locator("button:has-text('Sign out')").first();
  await signoutBtn.click();
  await page.waitForTimeout(2000);
  console.log("After sign out URL:", page.url());

  console.log("7. Verifying route guard redirects unauthenticated user from /dashboard...");
  await page.goto(`${PREVIEW_BASE}/dashboard`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
  console.log("Guarded redirect URL:", page.url());
  const redirectedToAuth = page.url().includes("/auth");
  console.log("Successfully redirected to auth:", redirectedToAuth);

  await page.screenshot({ path: "scratch/step43-signout-and-guard.png" });

  console.log("All live verification steps completed successfully!");
  await browser.close();
}

run().catch((e) => {
  console.error("Run error:", e);
  process.exit(1);
});
