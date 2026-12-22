// Makes Ember.exe next to electron.exe: the same program, but Windows calls it Ember. The name comes
// from two texts inside the file, the description and the product. electron.exe itself stays as it is.
// Windows also knows the app by its shortcut in the start menu, see src/main/identity.ts.
import { readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const DIST = join(import.meta.dirname, '..', 'node_modules', 'electron', 'dist');
export const EMBER_EXE = join(DIST, 'Ember.exe');
const STAMP = join(DIST, 'Ember.exe.made'); // from which electron.exe it was made, and which texts were changed
const FIELDS = ['FileDescription', 'ProductName'];

const wide = (text) => Buffer.from(`${text}\0`, 'utf16le');

// Changes one of these texts in place. The new name has to fit where the old one was, so nothing in the
// file moves. Anything unexpected stops it, because a wrong guess would damage the program.
export function describe(program, from, to, field = 'FileDescription') {
  const key = wide(field);
  const [old, next] = [wide(from), wide(to)];
  if (next.length > old.length) throw new Error(`"${to}" is longer than "${from}".`);
  const places = [];
  for (let at = program.indexOf(key); at >= 0; at = program.indexOf(key, at + 2)) {
    const value = at + key.length + 2; // two bytes of filling, so the value begins at a multiple of four
    if (program.readUInt16LE(at - 4) * 2 === old.length && program.subarray(value, value + old.length).equals(old)) places.push({ length: at - 4, value });
  }
  if (places.length !== 1) throw new Error(`${field} "${from}" was found ${places.length} times instead of once.`);
  const out = Buffer.from(program);
  out.fill(0, places[0].value, places[0].value + old.length);
  next.copy(out, places[0].value);
  out.writeUInt16LE(next.length / 2, places[0].length);
  return out;
}

// Only when it is missing or Electron was updated: the file is large.
export async function brand() {
  const source = join(DIST, 'electron.exe');
  const now = await stat(source);
  const made = await stat(EMBER_EXE).catch(() => undefined);
  const stamp = `${now.size} ${Math.round(now.mtimeMs)} ${FIELDS.join(' ')}`;
  for (const f of await readdir(DIST)) if (/^Ember\.exe\.\d+\.old$/.test(f)) await rm(join(DIST, f), { force: true }).catch(() => {}); // still in use: next time
  if (made?.size === now.size && await readFile(STAMP, 'utf8').catch(() => '') === stamp) return false;
  const temp = `${EMBER_EXE}.new`;
  try {
    await writeFile(temp, FIELDS.reduce((program, field) => describe(program, 'Electron', 'Ember', field), await readFile(source)));
    await utimes(temp, now.atime, now.mtime);
    // Windows lets a running program be renamed, but not replaced. So an open Ember simply keeps its old file.
    const old = `${EMBER_EXE}.${Date.now()}.old`;
    if (made) await rename(EMBER_EXE, old);
    try { await rename(temp, EMBER_EXE); } catch (e) { if (made) await rename(old, EMBER_EXE); throw e; }
    await rm(old, { force: true }).catch(() => {});
    await writeFile(STAMP, stamp);
  } catch (e) {
    if (['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw new Error('Ember.exe could not be replaced. Close Ember and build again.', { cause: e });
    throw e;
  } finally { await rm(temp, { force: true }); }
  return true;
}
