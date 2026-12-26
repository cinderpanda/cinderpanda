// The AI websites, their pages and their logos, for every part of the window that shows them.
import { useSyncExternalStore } from 'react';
import type { Site, SiteInfo, SiteLive } from '../../shared/website.ts';
import { api, onEvent, websiteStates } from '../bridge.ts';

interface Shown { list: SiteInfo[]; live: Record<string, SiteLive>; logos: Record<string, string> }
let now: Shown = { list: [], live: {}, logos: {} };
const watching = new Set<() => void>();
const asked = new Set<string>();
const put = (p: Partial<Shown>) => { now = { ...now, ...p }; for (const w of watching) w(); };

export const setSites = (list: SiteInfo[]) => put({ list });
export function watchSites() {
  websiteStates().then((l) => put({ live: Object.fromEntries(l.map((x) => [x.id, x])) })).catch(() => {});
  return onEvent((e) => {
    if (e.type === 'sites') put({ list: e.sites });
    if (e.type === 'website') put({ live: { ...now.live, [e.state.id]: e.state } });
  });
}
export const useSites = () => useSyncExternalStore((w) => { watching.add(w); return () => { watching.delete(w); }; }, () => now);

// An own logo is read once for each version of it.
export function logoOf(site: Site, logos: Shown['logos']): string | undefined {
  if (site.logo.kind !== 'own') return undefined;
  const key = `${site.id}:${site.logo.at}`;
  if (!asked.has(key)) { asked.add(key); api('siteLogo', { id: site.id }).then((url) => { if (url) put({ logos: { ...now.logos, [key]: url } }); }).catch(() => asked.delete(key)); }
  return logos[key];
}
