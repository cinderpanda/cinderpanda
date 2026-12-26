// The AI websites the user added: what is kept about each one. Every website has rows of its own, so a
// change to one never touches another. The browser sessions belong to the main process (sites.ts there).
import { randomUUID } from 'node:crypto';
import { isAiSite } from '../shared/browser.ts';
import { cleanCustom, cleanPicked, cleanSite, configOf, NEW_SITE, siteOf, SWITCHES, websiteUrl, type Auth, type Checks, type Picked, type Site, type SiteInfo, type SiteSaved, type SwitchId, type WebsiteData } from '../shared/website.ts';

export interface SiteRows { value<T>(key: string): T | undefined; keep(key: string, value: unknown): void; drop(key: string): void; together<T>(fn: () => T): T }

const PNG = [0x89, 0x50, 0x4e, 0x47];
const LOGO_MOST = 600_000;

export class Sites {
  private rows: SiteRows;
  private changed: (models: boolean) => void; // models: also what the model menu shows
  constructor(rows: SiteRows, changed: (models: boolean) => void) { this.rows = rows; this.changed = changed; }

  private ids(): string[] { return this.rows.value<string[]>('sites') ?? []; }
  get(id: string): Site | undefined {
    const saved = this.rows.value<Site>(`site:${id}`);
    return saved && { ...NEW_SITE, ...saved, custom: cleanCustom(saved.custom), reading: { ...NEW_SITE.reading, ...saved.reading } };
  }
  private must(id: string): Site { const s = this.get(String(id)); if (!s) throw new Error('This website is no longer there.'); return s; }
  all(): Site[] { return this.ids().flatMap((id) => this.get(id) ?? []); }
  list(): SiteInfo[] { return this.all().map((site) => ({ site, saved: this.saved(site.id), found: this.data(site.id).answer })); }
  saved(id: string): SiteSaved { return this.rows.value(`site-state:${id}`) ?? { auth: 'unknown' }; }
  data(id: string): WebsiteData { return this.rows.value(`site-data:${id}`) ?? { threads: {} }; }
  keepData(id: string, data: WebsiteData) { if (this.get(id)) this.rows.keep(`site-data:${id}`, data); }

  // Some companies don't allow programs to use their website. The user has to have read that, once for each host.
  private agreed(url: string, accepted: unknown, before?: string): { accepted?: string } {
    const host = siteOf(url).split(':')[0]!;
    if (!isAiSite(host)) return {};
    if (accepted !== true && before !== host) throw new Error('Read the note about the terms of this website and confirm it first.');
    return { accepted: host };
  }

  add({ url, name, accepted, config }: { url: string; name: string; accepted?: boolean; config?: Partial<Site> }): SiteInfo {
    const address = websiteUrl(url);
    if (!address) throw new Error('Enter the address of the website.');
    const id = randomUUID();
    const site = cleanSite({ ...NEW_SITE, id, name: siteOf(address), url: address, ...this.agreed(address, accepted) }, { ...(config ? configOf(config) : {}), name });
    return this.put(site);
  }
  save(id: string, patch: Partial<Site>, accepted?: boolean): SiteInfo {
    const now = this.must(id);
    const { accepted: _never, ...rest } = patch; // only the confirmation itself counts
    const next = cleanSite(now, rest);
    if (!next.url && now.url) throw new Error('Enter the address of the website.');
    delete next.accepted;
    Object.assign(next, this.agreed(next.url, accepted, now.accepted));
    // Another website: what was learned about the old one doesn't fit any more.
    if (siteOf(next.url) !== siteOf(now.url)) { this.rows.drop(`site-data:${id}`); this.rows.drop(`site-state:${id}`); }
    if (next.logo.kind === 'own' && now.logo.kind !== 'own') next.logo = now.logo; // a picture comes in through logo()
    if (next.logo.kind !== 'own') this.rows.drop(`site-logo:${id}`);
    return this.put(next);
  }
  // The same settings and logo, but a browser session of its own that starts empty.
  duplicate(id: string, name: string): SiteInfo {
    const from = this.must(id);
    const logo = this.rows.value<string>(`site-logo:${id}`);
    const copy = cleanSite({ ...structuredClone(from), id: randomUUID() }, { name: name || from.name });
    if (logo) this.rows.keep(`site-logo:${copy.id}`, logo);
    return this.put(copy, id);
  }
  remove(id: string) { this.rows.together(() => this.drop(id)); this.changed(true); }
  private drop(id: string) {
    this.rows.keep('sites', this.ids().filter((x) => x !== id));
    for (const kind of ['site', 'site-data', 'site-state', 'site-logo']) this.rows.drop(`${kind}:${id}`);
  }
  private put(site: Site, after?: string): SiteInfo {
    this.rows.together(() => {
      this.rows.keep(`site:${site.id}`, site);
      const ids = this.ids();
      if (!ids.includes(site.id)) { ids.splice(after ? ids.indexOf(after) + 1 : ids.length, 0, site.id); this.rows.keep('sites', ids); }
    });
    this.changed(true);
    return { site, saved: this.saved(site.id), found: this.data(site.id).answer };
  }

  // Always a PNG that the logo editor drew, whatever kind of file the user chose.
  setLogo(id: string, data: Uint8Array): SiteInfo {
    const site = this.must(id);
    if (!(data?.length > 8) || PNG.some((b, i) => data[i] !== b)) throw new Error('This picture could not be used as a logo.');
    if (data.length > LOGO_MOST) throw new Error('This picture is too large for a logo.');
    this.rows.keep(`site-logo:${id}`, Buffer.from(data).toString('base64'));
    return this.put({ ...site, logo: { kind: 'own', at: Math.max(Date.now(), site.logo.kind === 'own' ? site.logo.at + 1 : 0) } });
  }
  logo(id: string): string | undefined { const data = this.rows.value<string>(`site-logo:${id}`); return data && `data:image/png;base64,${data}`; }

  // What the main process saw on the page. fresh: the session was cleared, so nothing of it counts any more.
  // flipped: a switch the user pressed on the page itself. Where one is set from here, that is the newer wish.
  // stop: the button that stops an answer. It is taken over only where none was chosen.
  note(id: string, { auth, checks, opened, fresh, flipped, stop }: { stop?: Picked; auth?: Auth; checks?: Checks; opened?: number; fresh?: boolean; flipped?: Partial<Record<SwitchId, boolean>> }) {
    const site = this.get(id);
    if (!site) return;
    const wishes = Object.fromEntries(SWITCHES.flatMap((k) => (typeof flipped?.[k] === 'boolean' && site[k] !== 'keep' ? [[k, flipped[k] ? 'on' : 'off']] : [])));
    const found = site.actions.stop || site.off.includes('stop') ? undefined : cleanPicked(stop);
    if (Object.keys(wishes).length || found) this.rows.keep(`site:${id}`, cleanSite(site, { ...wishes, ...(found ? { actions: { ...site.actions, stop: found } } : {}) }));
    if (fresh) { const { answer, accept, ends } = this.data(id); this.keepData(id, { threads: {}, answer, accept, ends }); }
    this.rows.keep(`site-state:${id}`, { ...(fresh ? { auth: 'unknown' } : this.saved(id)), ...(auth ? { auth } : {}), ...(checks ? { checks } : {}), ...(opened ? { opened } : {}), at: Date.now() } satisfies SiteSaved);
    this.changed(false);
  }
}
