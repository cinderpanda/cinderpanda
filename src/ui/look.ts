// Puts the theme and fonts on the page, and remembers them so the next start has no flash.
import type { Settings } from '../shared/types.ts';
import { activeTheme, themeVars, typeVars } from './theme.ts';

const KEY = 'cinderpanda-look';
const put = (vars: Record<string, string>) => { for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v); };

export function applyLook(s: Settings, dark: boolean) {
  const type = typeVars(s.typography);
  const of = (d: boolean) => ({ ...themeVars(activeTheme(s.appearance, d), s.appearance), ...type });
  put(of(dark));
  localStorage.setItem(KEY, JSON.stringify({ mode: s.theme, light: of(false), dark: of(true) }));
}

export function applyRemembered() {
  try {
    const k = JSON.parse(localStorage.getItem(KEY) ?? '');
    put(k[k.mode === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : k.mode]);
  } catch { /* first start: styles.css has the defaults */ }
}
