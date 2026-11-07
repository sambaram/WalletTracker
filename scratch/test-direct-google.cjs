const { chromium } = require('playwright');

const client_id = '545877131863-sbc0i4fv70rpd8khmf8pb5e41satnkf5.apps.googleusercontent.com';
const redirect_uri = 'https://zafbemoqtnhtbccubfgu.supabase.co/auth/v1/callback';
const url2 = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${client_id}&redirect_to=https%3A%2F%2Fentire-page-pixel-catcher-31zttrl0v-sambaram-s-projects.vercel.app%2Fauth%2Fcallback&redirect_uri=${encodeURIComponent(redirect_uri)}&response_type=code&scope=email+profile&state=test-state`;

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage();
  console.log('Navigating directly to Google OAuth URL...');
  await page.goto(url2, { waitUntil: 'networkidle' });
  console.log('Final URL in Playwright:', page.url());
  console.log('Title in Playwright:', await page.title());
  const body = await page.innerText('body');
  console.log('Body in Playwright (200 chars):\n', body.substring(0, 200));
  await page.screenshot({ path: 'scratch/direct-google-playwright.png' });
  await browser.close();
})();
