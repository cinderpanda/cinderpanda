// The app was called Ember. What was saved then has to come along, and the old folder must stay as it was.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Guard } from '../src/core/guard/guard.ts';
import { Store } from '../src/core/store.ts';
import { isSensitive } from '../src/core/tools/paths.ts';
import { bringOver } from '../src/main/move.ts';
import { MARKED } from '../src/shared/code.ts';
import { DEFAULT_PERMISSIONS } from '../src/shared/permissions.ts';
import { tempDir } from './helpers.ts';

const files = (dir: string) => readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => statSync(join(dir, f)).isFile()).sort();
const print = (dir: string) => files(dir).map((f) => `${f} ${createHash('sha256').update(readFileSync(join(dir, f))).digest('hex')}`);
function old() {
  const base = tempDir();
  const [from, to] = [join(base, 'Ember'), join(base, 'Cinderpanda')];
  const put = (f: string, text: string) => { mkdirSync(join(from, f, '..'), { recursive: true }); writeFileSync(join(from, f), text); };
  for (const [f, text] of [['keys.json', '{"a":"sealed"}'], ['Local State', 'the key to the keys'], ['images/1.png', 'x'], ['backups/my cache.lua', 'mine'], ['skills/a/SKILL.md', 'b'],
    ['Partitions/ember-browser/Network/Cookies', 'signed in'], ['Partitions/ember-browser/Cache/big', 'no'], ['GPUCache/big', 'no'], ['Code Cache/big', 'no']]) put(f!, text!);
  const store = new Store(join(from, 'ember.db'));
  store.saveSettings({ customInstructions: 'Keep it short.', appearance: { ...store.getSettings().appearance, light: 'ember-day', dark: 'ember-night' } });
  return { from, to, store };
}

test('everything comes along, and the old folder is not changed', () => {
  const { from, to, store } = old();
  store.close();
  const before = print(from);
  assert.equal(bringOver(from, to), 'moved');
  assert.deepEqual(print(from), before);
  assert.deepEqual(files(to).map((f) => f.replaceAll('\\', '/')), ['Local State', 'Partitions/cinderpanda-browser/Network/Cookies', 'backups/my cache.lua', 'cinderpanda.db', 'images/1.png', 'keys.json', 'skills/a/SKILL.md'].sort());
  const s = new Store(join(to, 'cinderpanda.db'));
  assert.equal(s.getSettings().customInstructions, 'Keep it short.');
  assert.deepEqual([s.getSettings().appearance.light, s.getSettings().appearance.dark], ['cinder-day', 'cinder-night'], 'a theme with its old name is still found');
  s.saveSettings({ customInstructions: 'New.' });
  s.close();
  assert.equal(bringOver(from, to), 'nothing', 'only once');
  const again = new Store(join(to, 'cinderpanda.db'));
  assert.equal(again.getSettings().customInstructions, 'New.', 'what was changed since is not overwritten');
  again.close();
});

test('changes that were not written into the database file yet are not lost', () => {
  const { from, to, store } = old();
  const crashed = `${from} crashed`; // as after a power cut: the file and its log, never closed
  cpSync(from, crashed, { recursive: true });
  store.close();
  assert.ok(statSync(join(crashed, 'ember.db-wal')).size > 0);
  assert.equal(bringOver(crashed, to), 'moved');
  const s = new Store(join(to, 'cinderpanda.db'));
  assert.equal(s.getSettings().customInstructions, 'Keep it short.');
  s.close();
});

test('a damaged database stops it, and the next start tries again', () => {
  const { from, to, store } = old();
  store.close();
  const good = readFileSync(join(from, 'ember.db'));
  writeFileSync(join(from, 'ember.db'), Buffer.concat([good.subarray(0, 5000), Buffer.alloc(good.length - 5000, 1)]));
  assert.throws(() => bringOver(from, to));
  assert.equal(existsSync(join(to, 'cinderpanda.db')), false);
  writeFileSync(join(from, 'ember.db'), good);
  assert.equal(bringOver(from, to), 'moved');
  const db = new DatabaseSync(join(to, 'cinderpanda.db'));
  assert.equal((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
  db.close();
});

test('without an old folder nothing happens', () => {
  const base = tempDir();
  assert.equal(bringOver(join(base, 'Ember'), join(base, 'Cinderpanda')), 'nothing');
  assert.deepEqual(readdirSync(base), []);
});

test('no tool gets into the old folder, which still holds chats and keys', () => {
  const base = tempDir();
  const guard = new Guard(() => ({ ...DEFAULT_PERMISSIONS, mode: 'auto' }), { dataDir: join(base, 'Cinderpanda'), appDir: join(base, 'app') });
  for (const op of ['files.read', 'files.write', 'files.delete'] as const) for (const f of ['', 'ember.db', 'keys.json', 'backups/x.txt']) assert.equal(guard.check([{ op, path: join(base, 'Ember', f) }]).decision, 'block', `${op} ${f}`);
  assert.notEqual(guard.check([{ op: 'files.read', path: join(base, 'Embers', 'a.txt') }]).decision, 'block');
  assert.ok(isSensitive('C:\\Users\\x\\AppData\\Roaming\\Ember\\ember.db') && !isSensitive('C:\\Users\\x\\Desktop\\ember\\a.txt'), 'searching leaves it out as well');
});

test('files in older chats are still recognised', () => {
  const names = (text: string) => [...text.matchAll(MARKED)].map((m) => m[1]);
  assert.deepEqual(names('```ember-file\ncar.lua\n```\n\n```cinderpanda-file\nbike.lua\n```'), ['car.lua', 'bike.lua']);
});
