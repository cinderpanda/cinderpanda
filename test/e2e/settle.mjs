// A new profile starts with the welcome and the language of Windows. Tests of other things start
// after the terms and the welcome, in English.
export async function settle(page) {
  await page.waitForFunction(() => !!window.cinderpanda);
  const r = await page.evaluate(async () => {
    const { ok } = await window.cinderpanda.call('terms');
    const a = ok.due ? await window.cinderpanda.call('acceptTerms', { updated: ok.terms.updated }) : {};
    return a.error ? a : window.cinderpanda.call('saveSettings', { language: 'en', tour: { welcomed: true, again: false } });
  });
  if (r.error) throw new Error(JSON.stringify(r.error));
  await page.reload();
  await page.locator('.composer').waitFor();
}
// What a person does at the very first start, in any language.
export async function acceptTerms(page) {
  const box = page.locator('.terms-dialog');
  await box.or(page.locator('.composer')).first().waitFor();
  if (!(await box.count())) return;
  if (await box.locator('.launch-go').count()) await box.locator('.launch-go').click();
  await box.locator('input[type=checkbox]').check();
  await box.locator('footer .primary').click();
  await box.waitFor({ state: 'detached' });
}
