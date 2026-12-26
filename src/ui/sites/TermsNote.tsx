import { isAiSite } from '../../shared/browser.ts';
import { siteOf, websiteUrl } from '../../shared/website.ts';
import { t } from '../i18n/index.ts';

// Whether the user has to confirm something about this address first. The core checks it too.
export function needsNote(url: string, accepted?: string): boolean {
  try { const host = siteOf(websiteUrl(url)).split(':')[0]!; return isAiSite(host) && accepted !== host; } catch { return false; }
}
export function TermsNote({ checked, onChange }: { checked: boolean; onChange(v: boolean): void }) {
  return (
    <div className="notice">
      <p><b>{t('Check the terms of this website first')}</b></p>
      <p>{t('The company behind it may not allow programs to use its website. It could limit or close your account. An API key or paste and copy is the safer way.')}</p>
      <label className="sure"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />{t('I have read its terms and take responsibility for using it this way')}</label>
    </div>
  );
}
