const { chromium } = require('playwright');

const PREVIEW_BASE = 'https://entire-page-pixel-catcher-31zttrl0v-sambaram-s-projects.vercel.app';
const SHARE_PARAM = '_vercel_share=ucpZwPRrExAD2OuyzwLbZLtFMXGrsvsc';
const SHARE_URL = `${PREVIEW_BASE}/?${SHARE_PARAM}`;

async function run() {
  console.log('Launching browser...');
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  const requests = [];
  page.on('request', req => {
    if (req.url().includes('supabase') || req.url().includes('auth')) {
      console.log(`[REQ] ${req.method()} ${req.url()}`);
      requests.push({ method: req.method(), url: req.url() });
    }
  });

  page.on('response', async res => {
    if (res.url().includes('supabase') || res.url().includes('auth')) {
      let body = '';
      try {
        body = await res.text();
      } catch (e) {
        body = '<could not read text>';
      }
      console.log(`[RES] ${res.status()} ${res.url()} -> ${body.substring(0, 300)}`);
    }
  });

  console.log('1. Bypassing protection with share token...');
  await page.goto(SHARE_URL, { waitUntil: 'networkidle' });

  console.log('2. Navigating to /auth?mode=signin...');
  await page.goto(`${PREVIEW_BASE}/auth?mode=signin`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);

  // Extract env or supabase client configuration from page
  const pageInfo = await page.evaluate(() => {
    const scripts = Array.from(document.querySelectorAll('script')).map(s => s.src || s.innerText.substring(0, 100));
    return {
      title: document.title,
      url: window.location.href,
      scripts: scripts
    };
  });
  console.log('Page info:', JSON.stringify(pageInfo, null, 2));

  console.log('3. Clicking Continue with Google...');
  const googleBtn = page.locator("button:has-text('Continue with Google')");
  console.log('Google button visible:', await googleBtn.isVisible());
  await googleBtn.click();

  await page.waitForTimeout(4000);
  console.log('Current page URL after click:', page.url());

  // Also check if any toast or error message is on screen
  const pageText = await page.innerText('body');
  console.log('Body text excerpt (first 500 chars):\n', pageText.substring(0, 500));

  await page.screenshot({ path: 'scratch/live-google-auth-check.png' });
  await browser.close();
}

run().catch(e => {
  console.error('Error:', e);
  process.exit(1);
});
