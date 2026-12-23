// The official list of verified publishers and skills: market/verified.json in the repository on GitHub.
//
// A copy comes with the app, so everything works offline. While the app runs, it looks for a newer one.
// The list names each skill with a fingerprint of every file. The files lie in the skill's own repository.
// They are loaded from the one version the list names, and kept only if they match. Nothing is installed or switched on here,
// and the list can't change a permission: it only decides what is called verified.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pinnedFetch, type Way } from './cloud/net.ts';
import { VERIFIED_FILE } from '../shared/official.ts';
import { EXTENSION_FILES, FILES, HIDDEN, markOf, MAX_PICTURE, type Approval, type Package, type Source } from './market.ts';

const MOST = 1_000_000; // bytes of the list
const DATE = /^\d{4}-\d\d-\d\d$/;
export const NAME = /^[a-z0-9-]{1,64}$/;

export interface Publisher { id: string; name: string; github: string } // github: the name of the account
export interface VerifiedList { updated: string; publishers: Publisher[]; skills: Approval[]; extensions: Approval[] }

// Broken entries for publishers are left out, and with them their skills. The skills are checked in market.ts.
export function parseVerified(json: string): VerifiedList {
  let data: { format?: unknown; updated?: unknown; publishers?: unknown; skills?: unknown; extensions?: unknown };
  try { data = JSON.parse(json); } catch { throw new Error('Cinderpanda could not read the list of verified skills.'); }
  if (data?.format !== 1 || !Array.isArray(data.publishers) || !Array.isArray(data.skills) || typeof data.updated !== 'string' || !DATE.test(data.updated)) throw new Error('This list of verified skills needs a newer version of Cinderpanda.');
  const publishers = (data.publishers as Partial<Publisher>[]).filter((p): p is Publisher => typeof p?.id === 'string' && NAME.test(p.id)
    && typeof p.name === 'string' && !!p.name.trim() && p.name.length <= 80 && !HIDDEN.test(p.name) && !/\p{Cc}/u.test(p.name)
    && typeof p.github === 'string' && /^[a-z\d][a-z\d-]{0,38}$/i.test(p.github));
  return { updated: data.updated, publishers, skills: data.skills as Approval[], extensions: Array.isArray(data.extensions) ? data.extensions as Approval[] : [] };
}

const read = (file: string) => { try { return parseVerified(readFileSync(file, 'utf8')); } catch { return undefined; } };

// Only a repository of the publisher itself counts, and only one exact version of it.
export const ownSource = (s: Source, p: Publisher) => typeof s?.repo === 'string' && /^[\w-]+\/(?!\.+$)[\w.-]{1,100}$/.test(s.repo) && s.repo.split('/')[0]!.toLowerCase() === p.github.toLowerCase()
  && typeof s.commit === 'string' && /^[0-9a-f]{40}$/.test(s.commit) && (s.path === undefined || (typeof s.path === 'string' && s.path.length < 300 && s.path.split('/').every((x) => /^[\w .()+@-]+$/.test(x) && !/^\.+$/.test(x))));

// The files of a package, or nothing if one is missing or not the listed one.
export function matching(a: Approval, load: (file: string) => Buffer, allowed = FILES): Package | undefined {
  try {
    const files: Package = new Map(Object.keys(a.files).filter((f) => allowed.includes(f)).map((f) => [f, load(f)]));
    return files.size === Object.keys(a.files).length && [...files].every(([f, data]) => a.files[f] === markOf(data)) ? files : undefined;
  } catch { return undefined; }
}

export class Verified {
  private bundled: string; // the folder that comes with the app
  readonly kept: string; // what came from GitHub, in the profile
  private site?: Way;
  private busy?: Promise<boolean>;
  private tried = 0;
  constructor(bundled: string, dataDir: string, site?: Way) { this.bundled = bundled; this.kept = join(dataDir, 'verified'); this.site = site; }

  private get file() { return join(this.kept, 'verified.json'); }

  // The newer one of both. An app that was just updated may bring a later list than the one kept before.
  list(): VerifiedList {
    const online = this.site && read(this.file);
    const own = join(this.bundled, 'verified.json');
    if (!online) return existsSync(own) ? parseVerified(readFileSync(own, 'utf8')) : { updated: '', publishers: [], skills: [], extensions: [] };
    const here = read(own);
    return here && here.updated > online.updated ? here : online;
  }

  // When GitHub last answered.
  checked(): number | undefined { try { return this.site ? statSync(this.file).mtimeMs : undefined; } catch { return undefined; } }

  // Looks for a newer list, at most once in the given time. True if something changed.
  look(every = 0): Promise<boolean> {
    if (!this.site || (!this.busy && Date.now() - this.tried < every)) return Promise.resolve(false);
    this.tried = Date.now();
    return this.busy ??= this.load(this.site).catch(() => false).finally(() => { this.busy = undefined; }); // offline, or not what it should be: the old one counts
  }

  private async get(way: Way, path: string, most: number): Promise<Buffer> {
    const res = await pinnedFetch(way)(`${way.base}/${path}`, { signal: AbortSignal.timeout(15_000), headers: { 'user-agent': 'Cinderpanda' }, cache: 'no-store' });
    if (!res.ok || !res.body) { await res.body?.cancel().catch(() => {}); throw new Error(`GitHub answered ${res.status}.`); }
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) { size += part.length; if (size > most) throw new Error('too large'); parts.push(part); }
    return Buffer.concat(parts);
  }

  private async load(way: Way): Promise<boolean> {
    const data = await this.get(way, VERIFIED_FILE, MOST);
    parseVerified(data.toString('utf8')); // throws if it is none
    let changed = !existsSync(this.file) || !readFileSync(this.file).equals(data);
    if (changed) this.write(this.file, data);
    else utimesSync(this.file, new Date(), new Date());
    const list = this.list(); // the one that counts
    for (const [folder, allowed, a] of [...list.skills.map((x) => ['skills', FILES, x] as const), ...list.extensions.map((x) => ['extensions', EXTENSION_FILES, x] as const)]) {
      const by = list.publishers.find((p) => p.id === a?.publisher);
      if (!by || !a.source || !ownSource(a.source, by) || !NAME.test(a.name) || !a.files || typeof a.files !== 'object') continue;
      const here = [this.bundled, this.kept].some((root) => matching(a, (f) => readFileSync(join(root, folder, a.name, f)), allowed));
      if (here || !Object.keys(a.files).every((f) => allowed.includes(f))) continue;
      const files: Package = new Map();
      try { for (const f of Object.keys(a.files)) files.set(f, await this.get(way, `${[a.source.repo, a.source.commit, ...(a.source.path?.split('/') ?? []).map(encodeURIComponent)].join('/')}/${f}`, MAX_PICTURE)); } catch { continue; } // the next look tries again
      if (!matching(a, (f) => files.get(f)!, allowed)) continue;
      rmSync(join(this.kept, folder, a.name), { recursive: true, force: true }); // only a copy of what is on GitHub
      for (const [f, d] of files) this.write(join(this.kept, folder, a.name, f), d);
      changed = true;
    }
    return changed;
  }

  // Whole or not at all, so the app being closed can't leave half a file.
  private write(to: string, data: Uint8Array) {
    mkdirSync(dirname(to), { recursive: true });
    const temp = `${to}.${randomUUID().slice(0, 8)}.new`;
    try { writeFileSync(temp, data); renameSync(temp, to); } finally { rmSync(temp, { force: true }); }
  }
}
