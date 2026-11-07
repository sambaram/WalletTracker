
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  // Try accessing preview with share parameter
  const shareUrls = [
    'https://entire-page-pixel-catcher-m4pbhu2er-sambaram-s-projects.vercel.app/?_vercel_share=ucpZwPRrExAD2OuyzwLbZLtFMXGrsvsc',
    'https://entire-page-pixel-catcher-m4pbhu2er-sambaram-s-projects.vercel.app/?_vercel_share=inlC1a4XYqZPVItRprGMVbezrOZpNLFc',
    'https://entire-page-pixel-catcher-m4pbhu2er-sambaram-s-projects.vercel.app'
  ];

  for (const url of shareUrls) {
    console.log('Testing URL:', url);
    await page.goto(url, { waitUntil: 'networkidle' });
    console.log('Landed title:', await page.title());
    console.log('Landed URL:', page.url());
    if ((await page.title()).includes('CADELYT')) {
      console.log('CADELYT loaded successfully on:', url);
      break;
    }
  }

  // Navigate to auth
  await page.goto('https://entire-page-pixel-catcher-m4pbhu2er-sambaram-s-projects.vercel.app/auth?mode=signin', { waitUntil: 'networkidle' });
  console.log('Auth title:', await page.title());
  console.log('Auth URL:', page.url());

  page.on('request', req => {
    if (req.url().includes('authorize?provider=google')) {
      console.log('AUTH REQ ON PREVIEW:', req.url());
    }
  });

  const btn = page.locator("button:has-text('Continue with Google')");
  if (await btn.isVisible()) {
    console.log('Google button visible on preview!');
    await btn.click();
    await page.waitForTimeout(3000);
    console.log('Page URL after click:', page.url());
  } else {
    console.log('Google button not found. Body text:', (await page.innerText('body')).substring(0, 200));
  }

  await browser.close();
})();
