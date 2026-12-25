// Makes Cinderpanda.exe next to electron.exe: the same program, but Windows calls it Cinderpanda. The name
// comes from the version texts inside the file. electron.exe itself stays as it is.
// Windows also knows the app by its shortcut in the start menu, see src/main/identity.ts.
import { readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const DIST = join(import.meta.dirname, '..', 'node_modules', 'electron', 'dist');
const MADE = join(DIST, 'Cinderpanda.exe');
export const APP_EXE = process.env.CINDERPANDA_EXE ?? MADE; // the app tests can also run in an installed Cinderpanda
const STAMP = join(DIST, 'Cinderpanda.exe.made'); // from which electron.exe it was made, and which texts were changed
// SquirrelAwareVersion is for an installer that isn't used here. Without it there is room for the longer name.
export const TEXTS = { FileDescription: 'Cinderpanda', ProductName: 'Cinderpanda', InternalName: 'Cinderpanda.exe', OriginalFilename: 'Cinderpanda.exe', SquirrelAwareVersion: undefined };

const wide = (text) => Buffer.from(`${text}\0`, 'utf16le');
const up = (n) => (n + 3) & ~3; // everything in there begins at a multiple of four
const pad = (b) => Buffer.concat([b, Buffer.alloc(up(b.length) - b.length)]);

// One entry: length, length of its value, kind, name, value, and entries inside it.
function read(b, at) {
  const [length, size, text] = [b.readUInt16LE(at), b.readUInt16LE(at + 2), b.readUInt16LE(at + 4)];
  let end = at + 6;
  while (end < at + length && b.readUInt16LE(end)) end += 2;
  const key = b.toString('utf16le', at + 6, end);
  const from = up(end + 2);
  const to = from + size * (text ? 2 : 1);
  const inside = [];
  for (let next = up(to); next < at + length;) {
    const child = read(b, next);
    if (!child.length) throw new Error('The version texts look different from what is expected.');
    inside.push(child);
    next = up(next + child.length);
  }
  return { length, size, text, key, value: b.subarray(from, to), inside };
}
function write({ size, text, key, value, inside }) {
  let body = Buffer.concat([Buffer.alloc(6), wide(key)]);
  if (value.length) body = Buffer.concat([pad(body), value]);
  for (const child of inside) body = Buffer.concat([pad(body), write(child)]);
  body.writeUInt16LE(body.length, 0); body.writeUInt16LE(size, 2); body.writeUInt16LE(text, 4);
  return body;
}

// Changes the version texts. They have to fit where the old ones were, so nothing else in the file moves.
// Anything unexpected stops it, because a wrong guess would damage the program.
export function describe(program, texts) {
  const key = wide('VS_VERSION_INFO');
  const places = [];
  for (let at = program.indexOf(key); at >= 0; at = program.indexOf(key, at + 2)) if (at >= 6 && program.readUInt16LE(at - 6) > key.length + 6 && program.readUInt16LE(at - 4) === 52) places.push(at - 6);
  if (places.length !== 1) throw new Error(`The version texts were found ${places.length} times instead of once.`);
  const [at] = places;
  const length = program.readUInt16LE(at);
  const block = Buffer.from(program.subarray(at, at + length));
  const info = read(block, 0);
  if (!write(info).equals(block)) throw new Error('The version texts look different from what is expected.'); // read and written again it has to be the same
  const table = info.inside.find((x) => x.key === 'StringFileInfo')?.inside[0];
  for (const [name, value] of Object.entries(texts)) {
    const found = table?.inside.findIndex((x) => x.key === name) ?? -1;
    if (found < 0) throw new Error(`${name} was not found.`);
    if (value === undefined) table.inside.splice(found, 1);
    else Object.assign(table.inside[found], { size: value.length + 1, value: wide(value) });
  }
  const next = write(info);
  if (next.length > length) throw new Error('The new version texts are longer than the old ones.');
  const out = Buffer.from(program);
  out.fill(0, at, at + length);
  next.copy(out, at);
  return out;
}

// Only when it is missing or Electron was updated: the file is large.
export async function brand() {
  const source = join(DIST, 'electron.exe');
  if (!await stat(source).catch(() => undefined)) createRequire(import.meta.url)('electron'); // npm install doesn't load the program itself. Asking for its path does, and checks it
  const now = await stat(source);
  const made = await stat(MADE).catch(() => undefined);
  const stamp = `${now.size} ${Math.round(now.mtimeMs)} ${JSON.stringify(TEXTS)}`;
  // Files this script made before: copies that were still in use, and those with the app's first name.
  for (const f of await readdir(DIST)) if (/^Cinderpanda\.exe\.\d+\.old$|^Ember\.exe(\.made|\.\d+\.old)?$/.test(f)) await rm(join(DIST, f), { force: true }).catch(() => {}); // still in use: next time
  if (made?.size === now.size && await readFile(STAMP, 'utf8').catch(() => '') === stamp) return false;
  const temp = `${MADE}.new`;
  try {
    await writeFile(temp, describe(await readFile(source), TEXTS));
    await utimes(temp, now.atime, now.mtime);
    // Windows lets a running program be renamed, but not replaced. So an open Cinderpanda simply keeps its old file.
    const old = `${MADE}.${Date.now()}.old`;
    if (made) await rename(MADE, old);
    try { await rename(temp, MADE); } catch (e) { if (made) await rename(old, MADE); throw e; }
    await rm(old, { force: true }).catch(() => {});
    await writeFile(STAMP, stamp);
  } catch (e) {
    if (['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw new Error('Cinderpanda.exe could not be replaced. Close Cinderpanda and build again.', { cause: e });
    throw e;
  } finally { await rm(temp, { force: true }); }
  return true;
}
