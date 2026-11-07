const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage();
  await page.goto('https://cadelyt.com/dashboard', { waitUntil: 'networkidle' });
  console.log('Final URL when accessing /dashboard directly:', page.url());
  await browser.close();
})();
