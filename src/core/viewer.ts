// The PDF files shown beside a chat. The window gets pictures of their pages, never the file or a way
// to name one: what is open here was opened by a tool, with permission to read it, or was attached by
// the user.
import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { CoreEvent, OpenDocument, PagePicture } from '../shared/types.ts';
import { pdf } from './docs/pdf.ts';

const MOST = 12; // open at the same time, over all chats

export class Viewer {
  private docs: (OpenDocument & { path: string })[] = [];
  private emit: (e: CoreEvent) => void;
  constructor(emit: (e: CoreEvent) => void) { this.emit = emit; }

  list(conversationId: string): OpenDocument[] { return this.docs.filter((d) => d.conversationId === conversationId).map(bare); }

  async open(conversationId: string, path: string, page: number | undefined, signal?: AbortSignal): Promise<OpenDocument> {
    const pages = await this.count(path, signal);
    const old = this.docs.find((d) => d.conversationId === conversationId && d.path === path);
    const doc = { id: old?.id ?? randomUUID(), conversationId, path, name: basename(path), pages, version: (old?.version ?? 0) + 1 };
    this.docs = [...this.docs.filter((d) => d !== old), doc].slice(-MOST);
    this.emit({ type: 'document', document: bare(doc), show: true, page: page && Math.min(pages, Math.max(1, page)) });
    return doc;
  }

  // Cinderpanda saved this file again, so what is on screen is out of date.
  async changed(path: string) {
    for (const d of this.docs.filter((x) => x.path.toLowerCase() === path.toLowerCase())) {
      try { d.pages = await this.count(d.path); } catch { continue; }
      d.version++;
      this.emit({ type: 'document', document: bare(d), show: false });
    }
  }

  close(id: string) { this.docs = this.docs.filter((d) => d.id !== id); }

  async pictures(id: string, pages: number[], width: number): Promise<PagePicture[]> {
    const doc = this.docs.find((d) => d.id === id);
    if (!doc) throw new Error('This PDF is not open any more. Ask Cinderpanda to open it again.');
    const wanted = pages.filter((p) => Number.isInteger(p) && p >= 1 && p <= doc.pages).slice(0, 6);
    return (await pdf('draw', { data: await this.data(doc.path), pages: wanted, width: Math.min(2400, Math.max(200, Math.round(width))) }, { ms: 45_000 })).images;
  }

  private async data(path: string) {
    if ((await stat(path).catch(() => { throw new Error('The file is not there any more.'); })).size > 200_000_000) throw new Error('This PDF is too large to show.');
    return new Uint8Array(await readFile(path));
  }
  private async count(path: string, signal?: AbortSignal) { return (await pdf('draw', { data: await this.data(path), pages: [], width: 200 }, { signal })).pages; }
}
const bare = ({ id, conversationId, name, pages, version }: OpenDocument): OpenDocument => ({ id, conversationId, name, pages, version });
