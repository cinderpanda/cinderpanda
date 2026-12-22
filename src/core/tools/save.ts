// Reading and saving files on the PC, for every tool that does it.
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { ToolError } from './types.ts';

const MAX_READ = 5_000_000;
export const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

export async function readText(path: string): Promise<string> {
  const info = await stat(path).catch(() => { throw new ToolError(`Not found: ${path}`); });
  if (info.isDirectory()) throw new ToolError(`${path} is a folder. Use list_directory.`);
  if (info.size > MAX_READ) throw new ToolError(`The file is ${kb(info.size)}, which is too large to read.`);
  const data = await readFile(path);
  if (data[0] === 0xff && data[1] === 0xfe) return data.toString('utf16le').slice(1);
  if (data.subarray(0, 8000).includes(0)) throw new ToolError(/\.(pdf|docx|xlsx|pptx|docm|xlsm|pptm)$/i.test(path) ? 'This is a document, not a text file. Load the documents skill and use read_document.' : 'This is not a text file.');
  return data.toString('utf8');
}

const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

const backupPath = (dir: string, name: string) => join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 4)}-${name}`);
// Keeps a text that lives in another program, such as a script in Studio, before it is changed.
export async function keepText(dir: string, name: string, text: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  const path = backupPath(dir, name);
  await writeFile(path, text);
  return path;
}

// Replaces a file in one move, after keeping a copy of the old version. `before` is what the
// user saw when approving; if the file changed since then, nothing is written.
export const saver = (backupDir: string) => async (path: string, data: string | Uint8Array, before: string | Uint8Array | undefined): Promise<string> => {
  const now = await (typeof before === 'string' ? readText(path) : readFile(path)).catch((e) => { if (before === undefined && e.code === 'ENOENT') return undefined; throw before === undefined ? e : new ToolError('The file is gone or can\'t be read any more, so nothing was written.'); });
  if ((now === undefined) !== (before === undefined) || (now !== undefined && hash(now) !== hash(before!))) {
    throw new ToolError('The file changed after this was prepared, so nothing was written. Read it again first.');
  }
  let note = '';
  if (before !== undefined) {
    await mkdir(backupDir, { recursive: true });
    const backup = backupPath(backupDir, basename(path));
    await copyFile(path, backup);
    note = ` The previous version is saved at ${backup}`;
  }
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID().slice(0, 8)}.tmp`;
  try { await writeFile(temp, data); await rename(temp, path); } catch (e) {
    if (['EBUSY', 'EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw new ToolError(`Windows doesn't let Cinderpanda save ${path}. It is probably open in another program, such as Word or a PDF reader. Ask the user to close it there, then try again. Nothing was changed.`);
    throw e;
  } finally { await rm(temp, { force: true }); }
  return `Saved ${path} (${kb(typeof data === 'string' ? Buffer.byteLength(data) : data.length)}).${note}`;
};
