const { chromium } = require('playwright');

(async () => {
  console.log('1. Launching Edge browser...');
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage();

  let authReq = null;
  let authRes = null;

  page.on('request', req => {
    if (req.url().includes('authorize?provider=google')) {
      authReq = {
        url: req.url(),
        method: req.method()
      };
      console.log(`[AUTH REQ] ${req.method()} ${req.url()}`);
    }
  });

  page.on('response', async res => {
    if (res.url().includes('authorize?provider=google')) {
      let text = '';
      try { text = await res.text(); } catch(e) {}
      authRes = {
        status: res.status(),
        headers: res.headers(),
        body: text
      };
      console.log(`[AUTH RES] ${res.status()} -> sb-project-ref: ${res.headers()['sb-project-ref']} -> Body: ${text}`);
    }
  });

  console.log('2. Navigating to https://cadelyt.com/auth?mode=signin...');
  await page.goto('https://cadelyt.com/auth?mode=signin', { waitUntil: 'networkidle' });
  console.log('Page title:', await page.title());

  const googleBtn = page.locator("button:has-text('Continue with Google')");
  console.log('Google button visible:', await googleBtn.isVisible());

  console.log('3. Clicking Continue with Google on cadelyt.com...');
  await googleBtn.click();
  await page.waitForTimeout(3000);

  console.log('Current page URL after click:', page.url());
  const bodyText = await page.innerText('body');
  console.log('Body Text Excerpt:\n', bodyText.substring(0, 300));

  await page.screenshot({ path: 'scratch/step53-cadelyt-prod-click.png' });
  await browser.close();
})();
