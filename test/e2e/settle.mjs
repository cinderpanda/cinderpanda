// A new profile starts with the welcome and the language of Windows. Tests of other things start
// after the welcome, in English.
export async function settle(page) {
  await page.waitForFunction(() => !!window.ember);
  const r = await page.evaluate(() => window.ember.call('saveSettings', { language: 'en', tour: { welcomed: true, again: false } }));
  if (r.error) throw new Error(JSON.stringify(r.error));
  await page.reload();
  await page.locator('.composer').waitFor();
}
