// Makes Ember.exe next to electron.exe: the same program, but Task Manager calls it Ember.
// Windows takes that name from the description inside the file. electron.exe itself stays as it is.
import { readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const DIST = join(import.meta.dirname, '..', 'node_modules', 'electron', 'dist');
export const EMBER_EXE = join(DIST, 'Ember.exe');

const wide = (text) => Buffer.from(`${text}\0`, 'utf16le');

// Changes the description in place. The new name has to fit where the old one was, so nothing in the
// file moves. Anything unexpected stops it, because a wrong guess would damage the program.
export function describe(program, from, to) {
  const key = wide('FileDescription');
  const [old, next] = [wide(from), wide(to)];
  if (next.length > old.length) throw new Error(`"${to}" is longer than "${from}".`);
  const places = [];
  for (let at = program.indexOf(key); at >= 0; at = program.indexOf(key, at + 2)) {
    const value = at + key.length + 2; // two bytes of filling, so the value begins at a multiple of four
    if (program.readUInt16LE(at - 4) * 2 === old.length && program.subarray(value, value + old.length).equals(old)) places.push({ length: at - 4, value });
  }
  if (places.length !== 1) throw new Error(`The description "${from}" was found ${places.length} times instead of once.`);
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
  if (made && made.size === now.size && Math.abs(made.mtimeMs - now.mtimeMs) < 2000) return false;
  const temp = `${EMBER_EXE}.new`;
  try {
    await writeFile(temp, describe(await readFile(source), 'Electron', 'Ember'));
    await utimes(temp, now.atime, now.mtime);
    await rename(temp, EMBER_EXE);
  } catch (e) {
    if (['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw new Error('Ember.exe could not be replaced. Close Ember and build again.', { cause: e });
    throw e;
  } finally { await rm(temp, { force: true }); }
  return true;
}
