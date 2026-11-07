
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto('https://cadelyt.com/auth?mode=signin', { waitUntil: 'networkidle' });

  page.on('request', req => {
    if (req.url().includes('authorize?provider=google')) {
      console.log('FULL AUTH URL: ' + req.url());
    }
  });

  await page.locator("button:has-text('Continue with Google')").click();
  await page.waitForTimeout(3000);
  await browser.close();
})();
