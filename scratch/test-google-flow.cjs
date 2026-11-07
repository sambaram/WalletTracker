const { chromium } = require('playwright');

const PREVIEW_BASE = 'https://entire-page-pixel-catcher-31zttrl0v-sambaram-s-projects.vercel.app';
const SHARE_PARAM = '_vercel_share=ucpZwPRrExAD2OuyzwLbZLtFMXGrsvsc';
const SHARE_URL = `${PREVIEW_BASE}/?${SHARE_PARAM}`;

async function run() {
  console.log('Launching browser...');
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  page.on('request', req => {
    if (req.url().includes('supabase') || req.url().includes('google')) {
      console.log(`[REQ] ${req.method()} ${req.url().substring(0, 120)}`);
    }
  });

  page.on('response', async res => {
    if (res.url().includes('supabase') || res.url().includes('google')) {
      console.log(`[RES] ${res.status()} ${res.url().substring(0, 120)}`);
    }
  });

  console.log('1. Visiting Share URL...');
  await page.goto(SHARE_URL, { waitUntil: 'networkidle' });

  console.log('2. Navigating to /auth?mode=signin...');
  await page.goto(`${PREVIEW_BASE}/auth?mode=signin`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);

  console.log('3. Clicking Continue with Google...');
  const googleBtn = page.locator("button:has-text('Continue with Google')");
  await googleBtn.click();

  console.log('Waiting for navigation...');
  await page.waitForNavigation({ timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(4000);

  console.log('Landed URL:', page.url());
  const title = await page.title();
  console.log('Page Title:', title);

  const bodyText = await page.innerText('body');
  console.log('Body Text Excerpt:\n', bodyText.substring(0, 400));

  await page.screenshot({ path: 'scratch/step46-google-signin-page.png' });
  await browser.close();
}

run().catch(e => {
  console.error('Error:', e);
  process.exit(1);
});
