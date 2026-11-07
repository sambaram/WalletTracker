const { chromium } = require('playwright');
const urllib = require('url');

const client_id = '545877131863-sbc0i4fv70rpd8khmf8pb5e41satnkf5.apps.googleusercontent.com';
const redirect_uri = 'https://zafbemoqtnhtbccubfgu.supabase.co/auth/v1/callback';
const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${client_id}&redirect_to=https%3A%2F%2Fentire-page-pixel-catcher-31zttrl0v-sambaram-s-projects.vercel.app%2Fauth%2Fcallback&redirect_uri=${encodeURIComponent(redirect_uri)}&response_type=code&scope=email+profile&state=test-12345`;

(async () => {
  console.log('Starting Edge...');
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  page.on('response', res => {
    if (res.status() >= 300 && res.status() < 400) {
      console.log(`[REDIRECT ${res.status()}] ${res.url()} -> ${res.headers()['location']}`);
    } else if (res.url().includes('error') || res.url().includes('identifier')) {
      console.log(`[PAGE ${res.status()}] ${res.url().substring(0, 100)}`);
    }
  });

  console.log('Navigating to authUrl:', authUrl);
  await page.goto(authUrl, { waitUntil: 'networkidle' });

  console.log('Final URL:', page.url());
  console.log('Page Title:', await page.title());

  const bodyText = await page.innerText('body');
  console.log('Body Text:\n', bodyText.substring(0, 500));

  await page.screenshot({ path: 'scratch/step51-google-final-page.png' });
  await browser.close();
})();
