const { chromium } = require('playwright');

const urls = [
  'https://entire-page-pixel-catcher-31zttrl0v-sambaram-s-projects.vercel.app/?_vercel_share=ucpZwPRrExAD2OuyzwLbZLtFMXGrsvsc',
  'https://entire-page-pixel-catcher.vercel.app',
  'https://cadelyt.com'
];

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });

  for (const url of urls) {
    console.log(`\n========================================`);
    console.log(`TESTING URL: ${url}`);
    console.log(`========================================`);
    const context = await browser.newContext();
    const page = await context.newPage();

    let authReq = null;
    let authRes = null;

    page.on('request', req => {
      if (req.url().includes('authorize?provider=google')) {
        authReq = {
          url: req.url(),
          method: req.method(),
          headers: req.headers()
        };
        console.log(`  [AUTH REQ] ${req.url()}`);
      }
    });

    page.on('response', async res => {
      if (res.url().includes('authorize?provider=google')) {
        let text = '';
        try { text = await res.text(); } catch(e) { text = '<could not read text>'; }
        authRes = {
          status: res.status(),
          headers: res.headers(),
          body: text
        };
        console.log(`  [AUTH RES] ${res.status()} -> sb-project-ref: ${res.headers()['sb-project-ref']} -> Body: ${text.substring(0, 150)}`);
      }
    });

    try {
      if (url.includes('_vercel_share')) {
        await page.goto(url, { waitUntil: 'networkidle' });
        await page.goto(url.split('/?')[0] + '/auth?mode=signin', { waitUntil: 'networkidle' });
      } else {
        await page.goto(url + '/auth?mode=signin', { waitUntil: 'networkidle' });
      }

      await page.waitForTimeout(1500);

      const btn = page.locator("button:has-text('Continue with Google')");
      if (await btn.isVisible()) {
        console.log('  Clicking Continue with Google button...');
        await btn.click();
        await page.waitForTimeout(3000);
        console.log('  Current page URL:', page.url());
      } else {
        console.log('  Google button is NOT visible on page');
      }
    } catch(e) {
      console.log('  Error:', e.message);
    } finally {
      await context.close();
    }
  }

  await browser.close();
})();
