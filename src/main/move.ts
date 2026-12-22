// Brings chats, keys and settings over from the folder the app used under its first name. It copies and
// never changes the old folder, so that one stays as a backup. The database comes last and only after a
// check: as long as it is missing, nothing counts as moved, and the next start tries again.
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { FIRST_NAME } from '../shared/first-name.ts';

const DB = 'cinderpanda.db';
const OLD_DB = `${FIRST_NAME.toLowerCase()}.db`;
// Windows and Chromium make these anew. They are most of the size.
const SKIP = /^(.*cache.*|blob_storage|lockfile|Crashpad|DIPS.*|declarative_performance_observer\.db.*|Shared Dictionary)$/i;

// A file that a running app keeps open for itself alone.
function open(folder: string): boolean {
  const lock = join(folder, 'lockfile');
  if (!existsSync(lock)) return false;
  try { closeSync(openSync(lock, 'r+')); return false; } catch { return true; }
}

// `chromium`: in the folders it uses itself. Files the app keeps for the user are all copied, whatever they are called.
function copy(from: string, to: string, top = true, chromium = true): void {
  mkdirSync(to, { recursive: true });
  for (const e of readdirSync(from, { withFileTypes: true })) {
    if ((chromium && SKIP.test(e.name)) || (top && e.name.startsWith(OLD_DB))) continue;
    const [a, b] = [join(from, e.name), join(to, e.name.replace(/^ember-browser$/, 'cinderpanda-browser'))];
    if (e.isDirectory()) copy(a, b, false, chromium && (top ? e.name === 'Partitions' : true));
    else if (e.isFile()) {
      copyFileSync(a, b);
      if (statSync(a).size !== statSync(b).size) throw new Error(`${e.name} was not copied completely.`);
    }
  }
}

export type Move = 'nothing' | 'moved' | 'open';
export function bringOver(from: string, to: string): Move {
  if (existsSync(join(to, DB)) || !existsSync(join(from, OLD_DB))) return 'nothing';
  if (open(from)) return 'open';
  copy(from, to);
  const temp = join(to, `${DB}.new`);
  for (const end of ['', '-wal', '-shm']) rmSync(temp + end, { force: true });
  copyFileSync(join(from, OLD_DB), temp);
  if (existsSync(join(from, `${OLD_DB}-wal`))) copyFileSync(join(from, `${OLD_DB}-wal`), `${temp}-wal`); // the newest changes, after a crash
  const db = new DatabaseSync(temp);
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE'); // everything in one file, which can then be renamed
    const [row] = db.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[];
    if (row?.integrity_check !== 'ok') throw new Error('The copy of the chats is damaged.');
  } finally { db.close(); }
  renameSync(temp, join(to, DB));
  return 'moved';
}
