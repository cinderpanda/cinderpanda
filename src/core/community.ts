// Skills nobody has reviewed, straight from a GitHub repository the user names.
//
// Everything that comes from there is untrusted. The steps are separate, and each needs the user:
//   check    loads a few plain files of one exact version and looks at their form. Nothing is written.
//   install  copies exactly the files that were shown. Refused without the accepted warning.
//   use      is the same switch as for every skill of the user's own (skills.ts). It starts off.
// A good form never makes a skill verified, and no listing from here gets into the reviewed ones.
import { createHash } from 'node:crypto';
import { pinnedFetch, type Way } from './cloud/net.ts';
import type { SkillListing } from '../shared/types.ts';
import { FILES, inspect, markHere, markOf, putSkill, readSkill, setAside, type Contents, type Package } from './market.ts';

const MAX_FILE = 1_000_000;
const MAX_LIST = 3_000_000;
const MAX_FOUND = 20;
const WARNING = 'Read and accept the warning first.';

export interface GitHub { api: Way; raw: Way }
export const GITHUB: GitHub = { api: { base: 'https://api.github.com', local: false }, raw: { base: 'https://raw.githubusercontent.com', local: false } };

export interface Place { owner: string; repo: string; ref?: string; path: string[] }
export interface CommunityRecord { version: string; mark: string; at: number; url: string; commit: string }
interface Found { id: string; url: string; commit: string; others: number; files: Package; contents: Contents }

// Takes a link to a repository or to a folder in it, and nothing else.
export function placeOf(link: string): Place {
  const example = 'It should look like https://github.com/name/repository.';
  if (typeof link !== 'string' || link.length > 500 || !URL.canParse(link.trim())) throw new Error(`That is not a link. ${example}`);
  const u = new URL(link.trim());
  if (u.protocol !== 'https:' || !['github.com', 'www.github.com'].includes(u.hostname) || u.port || u.username || u.password) throw new Error('Only links that start with https://github.com/ work here.');
  let parts: string[];
  try { parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent); } catch { throw new Error(`That is not a link. ${example}`); }
  const [owner = '', name = '', kind, ref, ...path] = parts;
  const repo = name.replace(/\.git$/, '');
  if (!/^[a-z\d][a-z\d-]{0,38}$/i.test(owner) || !/^[\w.-]{1,100}$/.test(repo) || /^\.+$/.test(repo)) throw new Error(`This link does not lead to a repository. ${example}`);
  if (kind === undefined) return { owner, repo, path: [] };
  if (kind !== 'tree' || !ref || !/^[\w.-]{1,100}$/.test(ref) || /^\.+$/.test(ref) || path.length > 8 || path.some((p) => !/^[\w .()+@-]{1,100}$/.test(p) || /^\.+$/.test(p))) throw new Error('Use the link to the repository or to a folder in it, not to a file or another page.');
  return { owner, repo, ref, path };
}

async function read(res: Response, most: number): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  if (res.body) for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += part.length;
    if (size > most) throw new Error('GitHub sent more than Cinderpanda accepts for a skill.'); // leaving the loop ends the transfer
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function get(way: Way, path: string, accept: string, most: number, missing: string): Promise<Buffer> {
  let res: Response;
  const signal = AbortSignal.timeout(20_000);
  try {
    res = await pinnedFetch(way)(way.base + path, { signal, headers: { accept, 'user-agent': 'Cinderpanda' } });
    if (res.ok) return await read(res, most);
  } catch (e) {
    if (e instanceof TypeError && String((e.cause as Error | undefined)?.message).includes('redirect')) throw new Error('This repository was moved or renamed. Open it in your browser and use its new link.');
    if (e instanceof TypeError || signal.aborted) throw new Error('Cinderpanda could not reach GitHub. Check your internet connection and try again.');
    throw e;
  }
  await res.body?.cancel().catch(() => {});
  if (res.status === 404 || res.status === 422) throw new Error(missing);
  if (res.status === 409) throw new Error('This repository is empty.');
  if (res.status === 403 || res.status === 429) throw new Error('GitHub allows only a limited number of requests an hour. Try again later.');
  throw new Error(`GitHub has a problem right now (${res.status}). Try again later.`);
}

// Loads the files a skill may have, all from one commit, so nothing can change between two of them.
export async function load(place: Place, github: GitHub = GITHUB, allowed = FILES): Promise<{ files: Package; commit: string; others: number; problems: string[] }> {
  const root = `/repos/${place.owner}/${place.repo}`;
  const inner = place.path.map((p) => `/${encodeURIComponent(p)}`).join('');
  const commit = (await get(github.api, `${root}/commits/${place.ref ?? 'HEAD'}`, 'application/vnd.github.sha', 1000, place.ref ? 'GitHub has no public repository or branch at this address.' : 'GitHub has no public repository at this address.')).toString('utf8').trim();
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('Cinderpanda did not understand GitHub\'s answer.');
  let list: { name: string; type: string; size: number; sha: string }[];
  try { list = JSON.parse((await get(github.api, `${root}/contents${inner}?ref=${commit}`, 'application/vnd.github+json', MAX_LIST, 'This folder is not in the repository.')).toString('utf8')); } catch (e) { throw e instanceof SyntaxError ? new Error('Cinderpanda did not understand GitHub\'s answer.') : e; }
  if (!Array.isArray(list)) throw new Error('Use the link to the repository or to a folder in it, not to a file or another page.');
  const files: Package = new Map();
  const problems: string[] = [];
  const wanted = list.filter((f) => allowed.includes(f?.name));
  for (const f of wanted) {
    if (f.type !== 'file') { problems.push(`${f.name} is not a plain file.`); continue; }
    if (!(f.size <= MAX_FILE)) { problems.push(`${f.name} is larger than ${MAX_FILE / 1000} KB.`); continue; }
    const data = await get(github.raw, `/${place.owner}/${place.repo}/${commit}${inner}/${f.name}`, '*/*', MAX_FILE, `GitHub did not send ${f.name}.`);
    // GitHub names every file by its content. This has to be the one from the list.
    if (createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex') !== f.sha) throw new Error(`GitHub sent something other than the listed ${f.name}. Try again.`);
    files.set(f.name, data);
  }
  return { files, commit, others: list.length - wanted.length, problems };
}

interface Names { builtIn(): ReadonlySet<string>; reviewed(): ReadonlySet<string>; publishers(): { name: string; github: string }[] }
interface Records { get(): Record<string, CommunityRecord>; save(list: Record<string, CommunityRecord>): void; distrust(name: string): void; isOn(name: string): boolean }

export class Community {
  private dataDir: string;
  private names: Names;
  private records: Records;
  private github: GitHub;
  private found = new Map<string, Found>(); // only until Cinderpanda closes
  constructor(dataDir: string, names: Names, records: Records, github = GITHUB) { this.dataDir = dataDir; this.names = names; this.records = records; this.github = github; }

  private record(name: string): CommunityRecord | undefined { const all = this.records.get(); return Object.hasOwn(all, name) ? all[name] : undefined; }

  // Problems with the files come back as a list, so all of them can be fixed at once.
  async check(link: string, accepted: boolean): Promise<{ id?: string; problems: string[] }> {
    if (accepted !== true) throw new Error(WARNING);
    const place = placeOf(link);
    const { files, commit, others, problems } = await load(place, this.github);
    const seen = inspect(files, this.names.builtIn());
    const all = [...problems, ...seen.problems.filter((p) => !problems.some((q) => q.split(' ')[0] === p.split(' ')[0]))];
    if (seen.contents && this.names.reviewed().has(seen.contents.name)) all.push(`There is a verified skill called ${seen.contents.name}. An unverified one can't use its name.`);
    if (seen.contents?.connection === 'remote-control') all.push('Only verified skills and your own can control the PC. Remove the connection remote-control from SKILL.md.');
    if (seen.contents?.connection === 'pawsteps') all.push('Only verified skills and your own can read your open windows. Remove the connection pawsteps from SKILL.md.');
    if (/cinder\s*panda/i.test((seen.contents?.developer ?? '').normalize('NFKC'))) all.push('Only skills from Cinderpanda itself may name Cinderpanda as their author.');
    const taken = this.names.publishers().find((p) => p.name.toLowerCase() === (seen.contents?.developer ?? '').normalize('NFKC').trim().toLowerCase());
    if (taken && taken.github.toLowerCase() !== place.owner.toLowerCase()) all.push(`${taken.name} is a verified publisher with another GitHub account. Only that account may use this name.`);
    if (all.length || !seen.contents) return { problems: all };
    const url = `https://github.com/${place.owner}/${place.repo}${place.path.length ? `/tree/${commit}/${place.path.map(encodeURIComponent).join('/')}` : ''}`;
    const id = markOf(Buffer.from(`${place.owner}/${place.repo}/${place.path.join('/')}`.toLowerCase())).slice(0, 24); // a second look at the same place replaces the first
    this.found.delete(id);
    this.found.set(id, { id, url, commit, others, files, contents: seen.contents });
    if (this.found.size > MAX_FOUND) this.found.delete(this.found.keys().next().value!);
    return { id, problems: [] };
  }

  private from(url: string) { return url.toLowerCase().replace(/\/tree\/[0-9a-f]{40}\//, '/tree/'); } // the same place, whatever the version

  list(): SkillListing[] {
    const all: SkillListing[] = [];
    const shown = new Set<string>();
    for (const f of [...this.found.values()].reverse()) {
      const { name } = f.contents;
      const record = this.record(name);
      const mark = record && this.from(record.url) === this.from(f.url) ? markHere(this.dataDir, name) : undefined;
      const state = !mark ? 'new' : mark === markOf(f.files.get('SKILL.md')!) ? 'installed' : mark === record!.mark ? 'update' : 'changed';
      if (mark) shown.add(name);
      all.push({ ...f.contents, state, on: !!mark && this.records.isOn(name), installedVersion: mark && record!.version, source: { id: f.id, url: f.url, commit: f.commit, others: f.others, loaded: true } });
    }
    // Installed earlier. Only the copy on this PC is left to show.
    for (const [name, record] of Object.entries(this.records.get())) {
      const mark = markHere(this.dataDir, name);
      if (!mark || shown.has(name)) continue;
      let contents: Contents | undefined;
      try { contents = inspect(readSkill(this.dataDir, name)).contents; } catch { /* shown without details */ }
      all.push({
        ...(contents ?? { description: '', version: record.version, developer: '', license: '', ops: [], triggers: [], text: '', readme: '', size: 0, disk: 0 }), name,
        state: mark === record.mark ? 'installed' : 'changed', on: this.records.isOn(name), installedVersion: record.version, source: { id: `installed:${name}`, url: record.url, commit: record.commit, others: 0, loaded: false },
      });
    }
    return all;
  }

  install(id: string, accepted: boolean): void {
    if (accepted !== true) throw new Error(WARNING);
    const f = this.found.get(id);
    if (!f) throw new Error('This listing is gone. Load the skill from GitHub again.');
    const { name, version } = f.contents;
    if (this.names.reviewed().has(name)) throw new Error(`There is a verified skill called ${name}. An unverified one can't use its name.`);
    const record = this.record(name);
    putSkill(this.dataDir, name, f.files, !!record && this.from(record.url) === this.from(f.url));
    this.records.distrust(name); // installed is not switched on
    this.records.save({ ...this.records.get(), [name]: { version, mark: markOf(f.files.get('SKILL.md')!), at: Date.now(), url: f.url, commit: f.commit } });
  }

  // Removes an installed skill. One that is only listed goes off the list.
  remove(id: string): void {
    const listing = this.list().find((l) => l.source!.id === id);
    if (!listing) throw new Error('This listing is gone. Load the skill from GitHub again.');
    if (listing.state === 'new') { this.found.delete(id); return; }
    setAside(this.dataDir, listing.name);
    this.records.distrust(listing.name);
    const { [listing.name]: _gone, ...rest } = this.records.get();
    this.records.save(rest);
  }

  // For the list of all skills: where an unverified one came from.
  standing(name: string): { unverified?: string } { const r = this.record(name); return r ? { unverified: r.url } : {}; }
}
