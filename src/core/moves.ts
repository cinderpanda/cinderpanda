// Moves and renames files, and can take it back. Nothing is ever overwritten or deleted.
//
// What is about to happen is written down before the first file moves, so even after a crash every
// file can go back to where it was.
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, rmdir, stat, utimes, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';

export interface Move { from: string; to: string }
interface Batch { id: string; at: number; label: string; folders: string[]; moves: Move[]; undone?: boolean }
export interface MoveResult { done: Move[]; failed: { file: string; why: string }[]; folders?: number } // folders: empty ones that were removed again

const KEEP = 50; // batches that can be undone
const there = (path: string) => lstat(path).then(() => true, () => false);
const key = (path: string) => path.toLowerCase(); // Windows doesn't tell A from a

// Gives every file a free name: what is there stays, and two files never get the same place.
export async function freeNames(moves: Move[]): Promise<Move[]> {
  const used = new Set<string>();
  const left = new Set<string>(); // places that are empty by the time it gets there
  const out: Move[] = [];
  for (const { from, to } of moves) {
    if (from === to) continue;
    let free = to;
    for (let n = 2; used.has(key(free)) || (key(free) !== key(from) && !left.has(key(free)) && await there(free)); n++) free = join(dirname(to), `${basename(to, extname(to))} (${n})${extname(to)}`);
    used.add(key(free));
    if (free === from) continue;
    out.push({ from, to: free });
    left.add(key(from));
  }
  return out;
}

async function move(from: string, to: string) {
  if (key(from) !== key(to) && await there(to)) throw new Error('there is a file with this name already');
  try { await rename(from, to); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
    // To another drive: the original goes only after the copy is complete.
    const info = await stat(from);
    if (!info.isFile()) throw new Error('folders can\'t be moved to another drive');
    await copyFile(from, to, constants.COPYFILE_EXCL);
    if ((await stat(to)).size !== info.size) { await rm(to, { force: true }); throw new Error('the copy was not complete'); }
    await utimes(to, info.atime, info.mtime);
    await rm(from);
  }
}
const reason = (e: unknown) => {
  const { code, message } = e as NodeJS.ErrnoException;
  return code === 'ENOENT' ? 'it is not there any more' : code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' ? 'it is open in another program or protected' : message;
};

export class Moves {
  readonly dir: string;
  constructor(dir: string) { this.dir = dir; }

  async run(label: string, moves: Move[], signal?: AbortSignal): Promise<MoveResult> {
    const folders: string[] = [];
    for (const d of new Set(moves.map((m) => dirname(m.to)))) for (let x = d; !await there(x) && x !== dirname(x); x = dirname(x)) if (!folders.includes(x)) folders.push(x);
    const batch: Batch = { id: `${Date.now()}-${randomUUID().slice(0, 4)}`, at: Date.now(), label, folders, moves };
    await this.save(batch);
    const result: MoveResult = { done: [], failed: [] };
    for (const m of moves) {
      if (signal?.aborted) break; // what was moved until now is in the list, and can be undone
      try { await mkdir(dirname(m.to), { recursive: true }); await move(m.from, m.to); result.done.push(m); } catch (e) { result.failed.push({ file: m.from, why: reason(e) }); }
    }
    await this.save({ ...batch, moves: result.done, undone: !result.done.length });
    await this.trim();
    return result;
  }

  // The last batch that was not undone yet.
  async last(): Promise<Batch | undefined> {
    for (const f of (await this.files()).reverse()) {
      const b = await readFile(join(this.dir, f), 'utf8').then((t) => JSON.parse(t) as Batch, () => undefined);
      if (b && !b.undone) return b;
    }
    return undefined;
  }

  async undo(batch: Batch, signal?: AbortSignal): Promise<MoveResult> {
    const result: MoveResult = { done: [], failed: [] };
    const left: Move[] = [];
    for (const { from, to } of [...batch.moves].reverse()) {
      if (signal?.aborted) { left.push({ from, to }); continue; }
      // After a crash the list can hold files that never moved.
      if (!await there(to) && await there(from)) continue;
      try { await mkdir(dirname(from), { recursive: true }); await move(to, from); result.done.push({ from: to, to: from }); } catch (e) { result.failed.push({ file: to, why: reason(e) }); left.push({ from, to }); }
    }
    // What is left can be tried again, for example after closing the program that has it open. When
    // nothing at all worked, it must not stand in the way of undoing older ones.
    await this.save({ ...batch, moves: left.reverse(), undone: !left.length || (!signal?.aborted && !result.done.length) });
    for (const f of [...batch.folders].sort((a, b) => b.length - a.length)) await rmdir(f).then(() => { result.folders = (result.folders ?? 0) + 1; }, () => {}); // only works when empty
    return result;
  }

  private async files() { return (await readdir(this.dir).catch(() => [])).filter((f) => f.endsWith('.json')).sort(); }
  private async save(b: Batch) {
    await mkdir(this.dir, { recursive: true });
    const path = join(this.dir, `${b.id}.json`);
    await writeFile(`${path}.tmp`, JSON.stringify(b));
    await rename(`${path}.tmp`, path);
  }
  private async trim() { for (const f of (await this.files()).slice(0, -KEEP)) await rm(join(this.dir, f), { force: true }); }
}
