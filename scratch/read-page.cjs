const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage();
  const url = 'https://accounts.google.com/signin/oauth/error?authError=ChVyZWRpcmVjdF91cmlfbWlzbWF0Y2gSgwIKQuG6oW4ga2jDtG5nIHRo4buDIMSRxINuZyBuaOG6rXAgdsOgbyDhu6luZyBk4bulbmcgbsOgeSB2w6wg4bupbmcgZOG7pW5nIGtow7RuZyB0dcOibiB0aOG7pyBjaMOtbmggc8OhY2ggT0F1dGggMi4wIGPhu6dhIEdvb2dsZS4KCk7hur91IGLhuqFuIGzDoCBuaMOgIHBow6F0IHRyaeG7g24gY-G7p2Eg4bupbmcgZOG7pW5nIG7DoHksIGjDo3kgxJHEg25nIGvDvSBVUkkgY2h1eeG7g24gaMaw4bubbmcgdHJvbmcgR29vZ2xlIENsb3VkIENvbnNvbGUuCiAgGm1odHRwczovL2RldmVsb3BlcnMuZ29vZ2xlLmNvbS9pZGVudGl0eS9wcm90b2NvbHMvb2F1dGgyL3dlYi1zZXJ2ZXIjYXV0aG9yaXphdGlvbi1lcnJvcnMtcmVkaXJlY3QtdXJpLW1pc21hdGNoIJADKkkKDHJlZGlyZWN0X3VyaRI5aHR0cHM6Ly96YWZiZW1vcXRuaHRiY2N1YmZndS5zdXBhYmFzZS5jby9hdXRoL3YxL2NhbGxiYWNrMvcCCAESgwIKQuG6oW4ga2jDtG5nIHRo4buDIMSRxINuZyBuaOG6rXAgdsOgbyDhu6luZyBk4bulbmcgbsOgeSB2w6wg4bupbmcgZOG7pW5nIGtow7RuZyB0dcOibiB0aOG7pyBjaMOtbmggc8OhY2ggT0F1dGggMi4wIGPhu6dhIEdvb2dsZS4KCk7hur91IGLhuqFuIGzDoCBuaMOgIHBow6F0IHRyaeG7g24gY-G7p2Eg4bupbmcgZOG7pW5nIG7DoHksIGjDo3kgxJHEg25nIGvDvSBVUkkgY2h1eeG7g24gaMaw4bubbmcgdHJvbmcgR29vZ2xlIENsb3VkIENvbnNvbGUuCiAgGm1odHRwczovL2RldmVsb3BlcnMuZ29vZ2xlLmNvbS9pZGVudGl0eS9wcm90b2NvbHMvb2F1dGgyL3dlYi1zZXJ2ZXIjYXV0aG9yaXphdGlvbi1lcnJvcnMtcmVkaXJlY3QtdXJpLW1pc21hdGNo&flowName=GeneralOAuthFlow&client_id=545877131863-sbc0i4fv70rpd8khmf8pb5e41satnkf5.apps.googleusercontent.com';
  await page.goto(url, { waitUntil: 'networkidle' });
  const errorDetailsBtn = page.locator("text=/error details|chi tiết lỗi/i");
  if (await errorDetailsBtn.count() > 0) {
    await errorDetailsBtn.first().click();
    await page.waitForTimeout(1000);
  }
  const fullText = await page.innerText('body');
  console.log('FULL TEXT WITH DETAILS:\n' + fullText);
  await browser.close();
})();
