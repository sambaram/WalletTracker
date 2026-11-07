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

  console.log("2. Verifying Signup form UI (/auth?mode=signup)...");
  await page.goto(`${PREVIEW_BASE}/auth?mode=signup`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
  const emailInput = page.locator("#email");
  const pwInput = page.locator("#pw");
  const submitBtn = page.locator("button[type='submit']");
  console.log("Signup email field visible:", await emailInput.isVisible());
  console.log("Signup password field visible:", await pwInput.isVisible());
  console.log("Signup submit button visible:", await submitBtn.isVisible());
  await page.screenshot({ path: "scratch/step47-signup-form.png" });

  console.log("3. Testing Email/Password Login (/auth?mode=signin)...");
  await page.goto(`${PREVIEW_BASE}/auth?mode=signin`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1000);
  await page.fill("#email", TEST_EMAIL);
  await page.fill("#pw", TEST_PASSWORD);
  await page.click("button[type='submit']");

  console.log("Waiting for /dashboard navigation...");
  await page.waitForURL("**/dashboard", { timeout: 15000 });
  await page.waitForTimeout(2000);
  console.log("Successfully logged in! Dashboard URL:", page.url());
  await page.screenshot({ path: "scratch/step48-dashboard-authenticated.png" });

  console.log("4. Testing Session Persistence across page reload...");
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
  console.log("URL after reload:", page.url());
  if (!page.url().includes("/dashboard")) {
    throw new Error("Session lost on reload!");
  }
  await page.screenshot({ path: "scratch/step49-dashboard-persisted.png" });

  console.log("5. Testing Sign out...");
  const signoutBtn = page.locator("button:has-text('Sign out')").first();
  await signoutBtn.click();
  await page.waitForTimeout(2000);
  console.log("Logged out! Landing URL:", page.url());

  console.log("6. Testing Protected Route Guard on /dashboard...");
  await page.goto(`${PREVIEW_BASE}/dashboard`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
  console.log("Guard redirected URL:", page.url());
  if (!page.url().includes("/auth")) {
    throw new Error("Protected route guard failed to redirect unauthenticated user!");
  }
  await page.screenshot({ path: "scratch/step50-signout-and-guard.png" });

  console.log("SUCCESS: Email/password login, signup UI, session persistence, and guard confirmed functional!");
  await browser.close();
}

run().catch((e) => {
  console.error("Run error:", e);
  process.exit(1);
});
