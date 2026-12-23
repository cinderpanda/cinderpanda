// The marketplace of reviewed skills.
//
// verified.json (verified.ts) names each approved skill with a fingerprint of every file, taken when a
// person approved it. Everything shown comes from those files, so it always belongs to the version that was
// reviewed. If one byte differs, the skill is not listed. Nothing in a skill is ever run: a package
// may hold only a few plain files, they are read as text, and the picture is checked to be one.
//
// Looking, installing and using are separate steps. Installing copies the files and leaves the skill
// off. Only the user switches it on, the same way as a skill of their own (skills.ts).
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATEGORIES, CONNECTION_OPS, MAX_SKILL_TEXT, SKILL_CONNECTIONS, type SkillConnection } from '../shared/skills.ts';
import type { MarketInfo, SkillListing } from '../shared/types.ts';
import { jpegSize, pngSize } from './images.ts';
import { headOf, parseSkill, Skills, type Skill } from './skills.ts';
import { NAME, ownSource, type Publisher, type Verified } from './verified.ts';

export const REQUIRED = ['SKILL.md', 'README.md', 'LICENSE'];
export const PICTURES = ['preview.png', 'preview.jpg'];
export const ICON = 'icon.png';
export const FILES = [...REQUIRED, ICON, ...PICTURES]; // all a skill may consist of
// All an extension may consist of. main.mjs is its program.
export const EXTENSION_NEEDS = ['extension.json', 'main.mjs', 'README.md', 'LICENSE'];
export const EXTENSION_FILES = [...EXTENSION_NEEDS, ICON, ...PICTURES];
const MAX_TEXT_FILE = 64_000;
export const MAX_PICTURE = 1_000_000;
const MAX_ICON = 300_000;
const VIDEO_SITES = ['www.youtube.com', 'youtube.com', 'youtu.be', 'vimeo.com'];
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/; // names Windows keeps for itself
// Letters nobody sees, or that turn the direction of the text: a way to hide orders from a reader.
export const HIDDEN = /[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069]|[\u{e0000}-\u{e007f}]/u;

export type Package = Map<string, Buffer>;
export type Contents = Pick<SkillListing, 'name' | 'title' | 'category' | 'description' | 'version' | 'developer' | 'license' | 'connection' | 'ops' | 'triggers' | 'text' | 'readme' | 'icon' | 'preview' | 'video' | 'size' | 'disk'>;
// source: the repository of the skill and the exact version of it. Without one, its files come with the app.
export interface Source { repo: string; commit: string; path?: string }
export interface Approval { name: string; publisher: string; source?: Source; version: string; reviewedAt: string; notes?: string; files: Record<string, string>; sizes?: Record<string, number> } // sizes: in bytes, to show them before a download
export interface Installed { version: string; mark: string; at: number }

export const markOf = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

// The files of a skill or an extension (kind): all there, and each really what its name says. code: the file that is a program.
export function checkFiles(files: Package, required: string[], kind: string, code?: string): string[] {
  const problems: string[] = [];
  for (const f of required) if (!files.get(f)?.length) problems.push(`${f} is missing or empty.`);
  for (const [f, data] of files) {
    if (required.includes(f)) {
      const most = f === code ? MAX_PICTURE : MAX_TEXT_FILE;
      if (data.length > most) problems.push(`${f} is larger than ${most / 1000} KB.`);
      let text = '';
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(data); } catch { problems.push(`${f} is not a text file in UTF-8.`); }
      if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) problems.push(`${f} contains characters that don't belong in a text.`);
      if (HIDDEN.test(text)) problems.push(`${f} contains invisible characters. They can hide something from a reader.`);
    } else if (f === ICON) {
      const size = pngSize(data);
      if (!size || data.length > MAX_ICON || size.width !== size.height || size.width < 64 || size.width > 1024) problems.push(`${f} has to be a square PNG picture from 64 to 1024 pixels, up to 300 KB.`);
    } else if (PICTURES.includes(f)) {
      const size = f.endsWith('.png') ? pngSize(data) : jpegSize(data);
      if (!size || data.length > MAX_PICTURE || size.width > 4000 || size.height > 4000) problems.push(`${f} is not a picture Cinderpanda can show. It takes real PNG and JPEG files up to 1 MB.`);
    } else problems.push(`${f.slice(0, 80)} doesn't belong in ${kind}. Allowed are ${[...required, ICON, ...PICTURES].join(', ')}.`);
  }
  if (PICTURES.every((f) => files.has(f))) problems.push('There may be only one preview picture.');
  return problems;
}

// Looks whether a skill is complete and well formed. That says nothing about whether it is safe.
export function inspect(files: Package, builtIn: ReadonlySet<string> = new Set()): { contents?: Contents; problems: string[] } {
  const problems = checkFiles(files, REQUIRED, 'a skill');
  const raw = files.get('SKILL.md')?.toString('utf8') ?? '';
  const head = headOf(raw);
  if (raw && !head) problems.push('SKILL.md has no settings between two lines of three hyphens at its start.');
  if (!head) return { problems };
  if (!/^[a-z0-9-]{1,64}$/.test(head.name ?? '') || RESERVED.test(head.name!)) problems.push('name in SKILL.md is missing or not allowed. Use a to z in lower case, numbers and hyphens, at most 64 characters.');
  else if (builtIn.has(head.name!)) problems.push(`Cinderpanda has a skill called ${head.name} itself. Choose another name.`);
  if (!head.description || head.description.length > 300) problems.push('description in SKILL.md is missing or longer than 300 characters.');
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(head.version ?? '')) problems.push('version in SKILL.md is missing or not three numbers such as 1.0.0.');
  if (!head.author || head.author.length > 80) problems.push('author in SKILL.md is missing or longer than 80 characters.');
  if (!head.license || head.license.length > 60) problems.push('license in SKILL.md is missing or longer than 60 characters.');
  if (head.connection && !(SKILL_CONNECTIONS as readonly string[]).includes(head.connection)) problems.push(`connection in SKILL.md has to be one of these: ${SKILL_CONNECTIONS.join(', ')}.`);
  // The title is only a nicer way to write the name, so it can't pretend to be another skill.
  if (head.title && head.title.toLowerCase().replace(/ +/g, '-') !== head.name) problems.push('title in SKILL.md has to be the name with spaces and capital letters, such as Remote Control for remote-control.');
  if (head.category && !(CATEGORIES as readonly string[]).includes(head.category)) problems.push(`category in SKILL.md has to be one of these: ${CATEGORIES.join(', ')}.`);
  if (head.video && !videoLink(head.video)) problems.push('video in SKILL.md has to be an https link to YouTube or Vimeo.');
  const body = raw.replace(/^\ufeff?---[\s\S]*?\n---\r?\n/, '').trim();
  if (!body) problems.push('SKILL.md has no instructions.');
  if (body.length > MAX_SKILL_TEXT) problems.push(`The instructions in SKILL.md are longer than ${MAX_SKILL_TEXT} characters.`);
  if (problems.length) return { problems };
  const skill = parseSkill(raw, true);
  if (!skill) return { problems: ['Cinderpanda can\'t read SKILL.md.'] };
  const picture = PICTURES.find((f) => files.has(f));
  const sizes = [...files.values()].map((d) => d.length);
  return {
    problems,
    contents: {
      name: skill.name, title: head.title || undefined, category: head.category || undefined, description: skill.description, version: head.version!, developer: head.author!, license: head.license!,
      connection: skill.connection, ops: skill.connection ? [...CONNECTION_OPS[skill.connection as SkillConnection]] : [],
      triggers: skill.triggers, text: skill.text, readme: files.get('README.md')!.toString('utf8').replace(/^\ufeff/, ''),
      icon: files.has(ICON) ? `data:image/png;base64,${files.get(ICON)!.toString('base64')}` : undefined,
      preview: picture && `data:image/${picture.endsWith('.png') ? 'png' : 'jpeg'};base64,${files.get(picture)!.toString('base64')}`,
      video: videoLink(head.video), size: sizes.reduce((a, b) => a + b, 0), disk: sizes.reduce((a, b) => a + Math.ceil(b / 4096) * 4096, 0),
    },
  };
}

// The window opens it in the user's own browser. It is never loaded inside Cinderpanda.
function videoLink(link = ''): string | undefined {
  if (!URL.canParse(link)) return undefined;
  const u = new URL(link);
  return u.protocol === 'https:' && !u.username && !u.password && !u.port && VIDEO_SITES.includes(u.hostname) ? u.href : undefined;
}

// Only plain files directly in the folder. Folders and links in it are named, so inspect() refuses them.
export function readPackage(dir: string): Package {
  const files: Package = new Map();
  const names = readdirSync(dir);
  if (names.length > 20) throw new Error('There are too many files in this skill.');
  for (const name of names) {
    const info = lstatSync(join(dir, name));
    files.set(info.isFile() ? name : `${name}/`, info.isFile() && info.size <= MAX_PICTURE * 2 ? readFileSync(join(dir, name)) : Buffer.alloc(0));
  }
  return files;
}

// The folder of a skill in the profile. The name is always one that inspect() accepted.
const folderOf = (dataDir: string, name: string) => {
  if (!/^[a-z0-9-]{1,64}$/.test(name)) throw new Error('That is not the name of a skill.');
  return join(dataDir, 'skills', name);
};
export const readSkill = (dataDir: string, name: string) => readPackage(folderOf(dataDir, name));
export function markHere(dataDir: string, name: string): string | undefined { try { return markOf(readFileSync(join(folderOf(dataDir, name), 'SKILL.md'))); } catch { return undefined; } }

// The user may have changed it, so it goes to the backups instead of being deleted.
export function setAside(dataDir: string, name: string): string | undefined {
  const from = folderOf(dataDir, name);
  if (!existsSync(from)) return undefined;
  const dir = join(dataDir, 'backups', 'skills');
  mkdirSync(dir, { recursive: true });
  const to = join(dir, `${name}-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 4)}`);
  renameSync(from, to);
  return to;
}

// How large all files of an entry are. Before the download only the list knows it.
export function sizesOf(a: Approval, files: Package): { size: number; disk: number } {
  const all = Object.keys(a.files).map((f) => files.get(f)?.length ?? a.sizes?.[f]);
  if (!all.every((n): n is number => Number.isSafeInteger(n) && n! >= 0)) return { size: 0, disk: 0 };
  return { size: all.reduce((x, y) => x + y, 0), disk: all.reduce((x, y) => x + Math.ceil(y / 4096) * 4096, 0) };
}
// The preview is on the list, but not loaded yet.
export const pictureLater = (a: Approval, files: Package) => PICTURES.some((f) => Object.hasOwn(a.files, f) && !files.has(f)) || undefined;

// Copies the files of a skill to the profile. mine: what is there now came from the same source.
export function putSkill(dataDir: string, name: string, files: Package, mine: boolean): void {
  const target = folderOf(dataDir, name);
  const elsewhere = new Skills('', join(dataDir, 'skills')).all().some((s) => s.name === name); // in a folder with another name
  if (existsSync(target) ? !mine : elsewhere) throw new Error(`You already have a skill of your own called ${name}. Rename it first, so nothing of yours is replaced.`);
  const temp = join(dataDir, `skill-${randomUUID()}.new`); // beside the skills folder, so a half-finished copy is never seen as a skill
  try {
    mkdirSync(temp, { recursive: true });
    for (const [f, data] of files) writeFileSync(join(temp, f), data);
    mkdirSync(join(dataDir, 'skills'), { recursive: true });
    const old = setAside(dataDir, name);
    try { renameSync(temp, target); } catch (e) { if (old) renameSync(old, target); throw e; }
  } finally { rmSync(temp, { recursive: true, force: true }); }
}

interface Places { market: string; dataDir: string; verified: Verified }
interface Records { get(): Record<string, Installed>; save(list: Record<string, Installed>): void; distrust(name: string): void }

export class Market {
  private at: Places;
  private skills: () => Skill[];
  private records: Records;
  constructor(at: Places, skills: () => Skill[], records: Records) { this.at = at; this.skills = skills; this.records = records; }

  private approvals(): Approval[] {
    return this.at.verified.list().skills;
  }

  // The files of an approved skill, or nothing if they are not exactly the ones that were reviewed.
  private approved(a: Approval): { files: Package; contents: Contents; publisher: Publisher } | undefined {
    try {
      const publisher = this.at.verified.list().publishers.find((p) => p.id === a.publisher);
      if (!publisher || !NAME.test(a.name) || (a.source && !ownSource(a.source, publisher)) || !/^\d{4}-\d\d-\d\d$/.test(a.reviewedAt)) return undefined;
      const files = this.at.verified.shown('skills', a);
      if (!files) return undefined;
      const { contents } = inspect(files, new Set(this.skills().filter((s) => !s.custom).map((s) => s.name)));
      return contents?.name === a.name && contents.version === a.version ? { files, contents, publisher } : undefined;
    } catch { return undefined; }
  }

  // The names no unverified skill may take, also when the files of the reviewed one are damaged.
  names(): Set<string> { try { return new Set(this.approvals().map((a) => String(a?.name))); } catch { return new Set(); } }

  publishers(): Publisher[] { try { return this.at.verified.list().publishers; } catch { return []; } }

  // Installed skills that are no longer listed. Called when the list changed: they are switched off, and
  // the user can read why and switch them on again. Nothing is deleted.
  retire(before: ReadonlySet<string>): void {
    const now = this.names();
    for (const name of Object.keys(this.records.get())) if (before.has(name) && !now.has(name)) this.records.distrust(name);
  }

  list(): Pick<MarketInfo, 'listings' | 'left' | 'waiting'> {
    const records = this.records.get();
    const own = this.skills().filter((s) => s.custom);
    const listings: SkillListing[] = [];
    let left = 0;
    let waiting = 0;
    for (const a of this.approvals()) {
      const found = this.approved(a);
      if (!found && a?.source) { waiting++; continue; }
      if (!found || listings.some((l) => l.name === a.name)) { left++; continue; }
      const mark = markHere(this.at.dataDir, a.name);
      const record = Object.hasOwn(records, a.name) ? records[a.name] : undefined;
      const state = !record || !mark ? 'new' : mark === a.files['SKILL.md'] ? 'installed' : mark === record.mark ? 'update' : 'changed';
      listings.push({
        ...found.contents, ...sizesOf(a, found.files), previewLater: pictureLater(a, found.files), developer: found.publisher.name, github: found.publisher.github, page: a.source && `https://github.com/${a.source.repo}/tree/${a.source.commit}${a.source.path ? `/${a.source.path}` : ''}`, reviewedAt: a.reviewedAt, notes: typeof a.notes === 'string' ? a.notes.slice(0, 600) : undefined, state,
        on: state !== 'new' && own.some((s) => s.name === a.name && s.on), installedVersion: state === 'new' ? undefined : record!.version,
      });
    }
    return { listings, left, waiting };
  }

  // reviewed: the version, while the skill is exactly what the marketplace gave out and is still listed.
  // withdrawn: it was installed from here, and has been taken off the list since.
  standing(name: string, mark: string): { reviewed?: string; withdrawn?: boolean } {
    const r = this.records.get();
    if (!Object.hasOwn(r, name)) return {};
    let listed: boolean;
    try { listed = this.approvals().some((a) => a?.name === name); } catch { return {}; }
    return !listed ? { withdrawn: true } : r[name]!.mark === mark ? { reviewed: r[name]!.version } : {};
  }

  private entry(name: string): Approval | undefined { return this.approvals().find((x) => x?.name === name); }

  async picture(name: string): Promise<void> { const a = this.entry(name); if (a && this.approved(a)) await this.at.verified.picture('skills', a); }

  // got: how much of the download is here
  async install(name: string, got: (bytes: number) => void = () => {}): Promise<void> {
    const a = this.entry(name);
    const found = a && this.approved(a);
    if (!found) throw new Error('This skill is not in the marketplace, or its files are not the ones that were reviewed.');
    const files = a!.source ? await this.at.verified.download('skills', a!, got) : found.files;
    // The list may have changed meanwhile, and only now all files can be looked at.
    if (JSON.stringify(this.entry(name)) !== JSON.stringify(a) || inspect(files).contents?.version !== a!.version) throw new Error('This skill is not in the marketplace, or its files are not the ones that were reviewed.');
    putSkill(this.at.dataDir, name, files, Object.hasOwn(this.records.get(), name));
    this.records.distrust(name); // installed is not switched on
    this.records.save({ ...this.records.get(), [name]: { version: a!.version, mark: a!.files['SKILL.md']!, at: Date.now() } });
  }

  remove(name: string): void {
    const all = this.records.get();
    if (!Object.hasOwn(all, name) || !/^[a-z0-9-]{1,64}$/.test(name)) throw new Error('This skill did not come from the marketplace.');
    setAside(this.at.dataDir, name);
    this.records.distrust(name);
    const { [name]: _gone, ...rest } = all;
    this.records.save(rest);
  }
}
