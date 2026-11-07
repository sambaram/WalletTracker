const { chromium } = require('playwright');

async function testUrl(url) {
  console.log('Testing URL:', url);
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage();

  page.on('request', req => {
    if (req.url().includes('supabase') || req.url().includes('auth')) {
      console.log(`  [REQ] ${req.method()} ${req.url()}`);
    }
  });

  page.on('response', async res => {
    if (res.url().includes('supabase') || res.url().includes('auth')) {
      let body = '';
      try { body = await res.text(); } catch(e) {}
      console.log(`  [RES] ${res.status()} ${res.url()} -> ${body.substring(0, 150)}`);
    }
  });

  try {
    await page.goto(`${url}/auth?mode=signin`, { waitUntil: 'networkidle', timeout: 15000 });
    const btn = page.locator("button:has-text('Continue with Google')");
    if (await btn.count() > 0) {
      await btn.click();
      await page.waitForTimeout(3000);
      console.log('  Landed URL:', page.url());
    } else {
      console.log('  No Google button found on page');
    }
  } catch(e) {
    console.log('  Error visiting:', e.message);
  } finally {
    await browser.close();
  }
}

async function run() {
  await testUrl('https://entire-page-pixel-catcher-jybwmcqod-sambaram-s-projects.vercel.app');
  await testUrl('https://cadelyt.com');
  await testUrl('https://entire-page-pixel-catcher.vercel.app');
}

run();
