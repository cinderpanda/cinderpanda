// The code workspace: the files of a chat, shown beside it. Some exist only here, in Cinderpanda's own
// data. Others are files on this PC that were changed in the chat; for those the workspace keeps
// what they looked like before, so the user can see every change. Models reach it through the file
// tools, with paths that begin with workspace/.
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { belongsInWorkspace, blocksOf, cleanName, defaultName, markFor, unfold } from '../shared/code.ts';
import type { CoreEvent, WorkFile } from '../shared/types.ts';
import type { Store } from './store.ts';
import { isSensitive } from './tools/paths.ts';
import { ToolError } from './tools/types.ts';

const MOST_FILES = 80;
const MOST_TEXT = 400_000;
const START = /^["'\s]*workspace(?:[\\/:]+|["'\s]*$)/i;
export const inWorkspace = (path: unknown) => START.test(String(path));
export const workName = (path: string) => cleanName(path.replace(START, ''));

export class Workspace {
  private store: Store;
  private emit: (e: CoreEvent) => void;
  private toDisk: (path: string, text: string, before: string) => Promise<unknown>;
  private known = new Map<string, number>(); // file id -> the version a model last read or wrote
  constructor(store: Store, emit: (e: CoreEvent) => void, toDisk: Workspace['toDisk']) { this.store = store; this.emit = emit; this.toDisk = toDisk; }

  private writes = new Map<string, number>(); // file id -> how often it was written as a whole for the current request
  newRequest(conversationId: string) { for (const f of this.list(conversationId)) this.writes.delete(f.id); }
  // Small models like to write a finished file over and over. The answer they get tells them to stop.
  wrote(f: WorkFile): string {
    const n = (this.writes.get(f.id) ?? 0) + 1;
    this.writes.set(f.id, n);
    return n === 1 ? ' It is complete as it stands: don\'t read or write it again to check it. Finish with a short answer, unless something is really missing.' : ` You have now written this whole file ${n} times for one request. Stop improving it and answer the user now. For a real mistake use edit_file on that one place.`;
  }

  list(conversationId: string): WorkFile[] { return this.store.getFiles(conversationId); }
  own(conversationId: string): WorkFile[] { return this.list(conversationId).filter((f) => !f.path); }
  private get(id: string): WorkFile {
    const f = this.store.getFile(id);
    if (!f) throw new Error('This file is no longer in the workspace.');
    return f;
  }
  private put(f: WorkFile): WorkFile { this.store.saveFile(f); this.emit({ type: 'file', file: f }); return f; }
  private name(raw: string): string {
    const n = workName(raw);
    if (!n) throw new ToolError('Give the file a name, such as workspace/respawn.lua.');
    return n;
  }
  find(conversationId: string, raw: string): WorkFile | undefined {
    const n = this.name(raw).toLowerCase();
    return this.own(conversationId).find((f) => f.name.toLowerCase() === n);
  }
  mustFind(conversationId: string, raw: string): WorkFile {
    const f = this.find(conversationId, raw);
    if (!f) throw new ToolError(`There is no ${this.name(raw)} in the workspace. It has: ${this.own(conversationId).map((x) => x.name).join(', ') || 'no files yet'}.`);
    return f;
  }
  seen(f: WorkFile) { this.known.set(f.id, f.updatedAt); }
  // The user's own changes are never lost to a model that hasn't seen them.
  private unseen(f: WorkFile) { return f.by === 'user' && f.text !== '' && this.known.get(f.id) !== f.updatedAt; }

  // While the user types, every pause saves the file. All of that is one change, so undoing it goes
  // back to what Cinderpanda last wrote.
  private change(f: WorkFile, text: string, by: WorkFile['by'], previous = by === 'user' && f.by === 'user' ? f.previous ?? f.text : f.text): WorkFile {
    if (text.length > MOST_TEXT) throw new ToolError('This file is too large for the workspace.');
    if (f.text === text) return f;
    return this.put({ ...f, previous, text, by, updatedAt: Math.max(Date.now(), f.updatedAt + 1) });
  }
  private create(conversationId: string, name: string, text: string, by: WorkFile['by'], path?: string, original = text): WorkFile {
    if (text.length > MOST_TEXT) throw new ToolError('This file is too large for the workspace.');
    if (this.list(conversationId).length >= MOST_FILES) throw new ToolError(`The workspace of this chat is full (${MOST_FILES} files).`);
    const now = Date.now();
    return this.put({ id: randomUUID(), conversationId, name, path, text, original, by, createdAt: now, updatedAt: now });
  }

  // ---- for models ----
  write(conversationId: string, raw: string, text: string): WorkFile {
    const old = this.find(conversationId, raw);
    if (old && (this.writes.get(old.id) ?? 0) >= 3 && text !== old.text) throw new ToolError(`${old.name} was already written ${this.writes.get(old.id)} times for this request, and the last version is saved. It is not written as a whole again. Change single places with edit_file if something is really wrong, or answer the user now.`);
    if (old && this.unseen(old)) throw new ToolError(`The user changed ${old.name} since you last saw it. Read it first, and keep their changes.`);
    const f = old ? this.change(old, text, 'cinderpanda') : this.create(conversationId, this.name(raw), text, 'cinderpanda');
    this.seen(f);
    return f;
  }
  edit(f: WorkFile, text: string): WorkFile {
    const now = this.get(f.id);
    if (now.text !== f.text) throw new ToolError('The file changed after this was prepared, so nothing was written. Read it again first.');
    const knew = !this.unseen(now);
    const next = this.change(now, text, 'cinderpanda');
    if (knew) this.seen(next);
    return next;
  }
  // A file on this PC that a tool has just changed. The file itself is saved by now, so nothing
  // that goes wrong here may look like a failure to save it.
  track(conversationId: string, path: string, before: string | undefined, after: string) {
    if (isSensitive(path) || Math.max(after.length, before?.length ?? 0) > MOST_TEXT) return;
    const old = this.list(conversationId).find((f) => f.path?.toLowerCase() === path.toLowerCase());
    try { if (old) this.change(old, after, 'cinderpanda'); else this.create(conversationId, basename(path), after, 'cinderpanda', path, before ?? ''); } catch { /* only the view of it is missing */ }
  }
  // What a model is told about the workspace: names only, the files themselves would cost too much.
  note(conversationId: string): string | undefined {
    const files = this.own(conversationId);
    return files.length ? `Files in the code workspace: ${files.map((f) => `workspace/${f.name}${f.by === 'user' ? ' (changed by the user)' : ''}`).join(', ')}` : undefined;
  }
  // For a model without tools, which can't read them itself. Newest first, whole files only.
  contents(conversationId: string, room: number): string | undefined {
    const parts: string[] = [];
    for (const f of this.own(conversationId).sort((a, b) => b.updatedAt - a.updatedAt)) {
      const part = `${f.name}:\n\`\`\`\n${f.text}\n\`\`\``;
      if (part.length > room) continue;
      room -= part.length;
      parts.push(part);
    }
    return parts.length ? `Files in the code workspace, as they are now:\n\n${parts.join('\n\n')}` : undefined;
  }

  // Moves long code out of an answer and into files. A shorter piece of a file that is already
  // there may be just an excerpt, so it stays in the chat and never replaces the file.
  lift(conversationId: string, answer: string): string {
    let out = '';
    let at = 0;
    for (const b of blocksOf(answer)) {
      if (b.open || !belongsInWorkspace(b)) continue;
      const mine = this.own(conversationId);
      let f = mine.find((x) => x.text.trim() === b.code.trim());
      try {
        if (!f) {
          const name = defaultName(b);
          const old = b.name ? mine.find((x) => x.name.toLowerCase() === name.toLowerCase()) : undefined;
          if (old && (b.lines < old.text.split('\n').length * 0.6 || this.unseen(old))) continue;
          f = old ? this.change(old, b.code, 'cinderpanda') : this.create(conversationId, this.unused(name, mine), b.code, 'cinderpanda');
        }
      } catch { continue; } // then it stays in the chat
      this.seen(f);
      out += answer.slice(at, b.start) + markFor(f.name);
      at = b.end;
    }
    return out + answer.slice(at);
  }
  private unused(name: string, files: WorkFile[]): string {
    const taken = new Set(files.map((f) => f.name.toLowerCase()));
    const [, stem, end = ''] = /^(.*?)(\.[^./]+)?$/.exec(name)!;
    let next = name;
    for (let n = 2; taken.has(next.toLowerCase()); n++) next = `${stem}-${n}${end}`;
    return next;
  }
  unfold(conversationId: string, text: string): string { return unfold(text, this.list(conversationId)); }

  // ---- for the user ----
  add(conversationId: string, raw: string): WorkFile { return this.create(conversationId, this.unused(this.name(raw), this.own(conversationId)), '', 'user'); }
  async save(id: string, text: string, base?: string): Promise<WorkFile> {
    const f = this.get(id);
    if (base !== undefined && base !== f.text) throw new Error('Cinderpanda changed this file in the meantime. Nothing was saved.');
    if (f.path) await this.toDisk(f.path, text, f.text); // refuses when another program changed it
    return this.change(this.get(id), text, 'user');
  }
  // Takes back the last change. Doing it twice brings the change back.
  async undo(id: string): Promise<WorkFile> {
    const f = this.get(id);
    if (f.previous === undefined) return f;
    if (f.path) await this.toDisk(f.path, f.previous, f.text);
    return this.change(f, f.previous, 'user', f.text);
  }
  remove(id: string) { const f = this.get(id); this.store.deleteFile(id); this.emit({ type: 'file-gone', id, conversationId: f.conversationId }); }
}
