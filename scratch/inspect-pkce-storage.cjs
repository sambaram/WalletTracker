
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto('https://cadelyt.com/auth?mode=signin', { waitUntil: 'networkidle' });

  // Monitor navigation
  page.on('framenavigated', async (frame) => {
    if (frame === page.mainFrame()) {
      console.log('Navigated to:', frame.url().substring(0, 80));
    }
  });

  // Evaluate localStorage before clicking
  const initialStorage = await page.evaluate(() => Object.keys(localStorage));
  console.log('Initial localStorage keys:', initialStorage);

  // Click Continue with Google, but prevent unload or capture storage before leaving
  await page.evaluate(() => {
    window.addEventListener('beforeunload', () => {
      console.log('Unloading page. Keys in storage:', Object.keys(localStorage));
    });
  });

  const [request] = await Promise.all([
    page.waitForRequest(req => req.url().includes('authorize?provider=google')),
    page.locator("button:has-text('Continue with Google')").click()
  ]);

  console.log('Intercepted authorize request URL:', request.url().substring(0, 150));
  
  // Wait a fraction of a second to let storage write complete before navigation
  await page.waitForTimeout(500);
  const storageAfterClick = await page.evaluate(() => {
    const res = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      res[k] = localStorage.getItem(k)?.substring(0, 50);
    }
    return res;
  });
  console.log('Storage after click:', storageAfterClick);

  await browser.close();
})();
