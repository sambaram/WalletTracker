const { chromium } = require('playwright');

const PREVIEW_BASE = 'https://entire-page-pixel-catcher-31zttrl0v-sambaram-s-projects.vercel.app';
const SHARE_PARAM = '_vercel_share=ucpZwPRrExAD2OuyzwLbZLtFMXGrsvsc';
const SHARE_URL = `${PREVIEW_BASE}/?${SHARE_PARAM}`;

(async () => {
  console.log('1. Launching Edge browser...');
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  console.log('2. Bypassing protection with share token...');
  await page.goto(SHARE_URL, { waitUntil: 'networkidle' });

  console.log('3. Navigating to CADELYT /auth?mode=signin...');
  await page.goto(`${PREVIEW_BASE}/auth?mode=signin`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  console.log('4. Clicking "Continue with Google"...');
  const googleBtn = page.locator("button:has-text('Continue with Google')");
  console.log('Button visible:', await googleBtn.isVisible());
  
  // Click and wait for navigation
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle', timeout: 20000 }),
    googleBtn.click()
  ]);

  console.log('5. Current Page URL after Google button click:', page.url());
  console.log('Page Title:', await page.title());

  const bodyText = await page.innerText('body');
  console.log('Body Text:\n', bodyText.substring(0, 400));

  await page.screenshot({ path: 'scratch/step52-google-signin-live.png' });
  await browser.close();
})();
