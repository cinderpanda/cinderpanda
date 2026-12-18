import assert from 'node:assert/strict';
import { copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Fonts } from '../src/core/fonts.ts';
import { Store } from '../src/core/store.ts';
import { tempDir } from './helpers.ts';

test('looks and fonts survive a restart, and settings from the first version are filled up', () => {
  const file = join(tempDir(), 'e.db');
  let s = new Store(file);
  const start = s.getSettings();
  s.saveSettings({ ...start, typography: { ...start.typography, ui: 'Lora' }, appearance: { ...start.appearance, dark: 'forest' } });
  s.close();
  s = new Store(file);
  assert.equal(s.getSettings().typography.ui, 'Lora');
  assert.equal(s.getSettings().appearance.dark, 'forest');
  s.close();
  const db = new DatabaseSync(file);
  const row = db.prepare("select * from settings").all() as any[];
  const key = Object.keys(row[0]).find((k) => String(row[0][k]).startsWith('{'))!;
  db.prepare(`update settings set ${key} = ?`).run(JSON.stringify({ theme: 'dark', model: 'qwen3.5:4b', typography: { ui: 'Lora' } }));
  db.close();
  s = new Store(file);
  const old = s.getSettings();
  assert.deepEqual([old.theme, old.typography.ui, old.typography.code, old.companion.show, old.roblox], ['dark', 'Lora', 'JetBrains Mono', true, true]);
  s.close();
});

test('only real font files can be imported, and only from the fonts folder', async () => {
  const dir = tempDir();
  const fonts = new Fonts(join(dir, 'fonts'));
  const woff = join(dir, 'My-Font.woff2');
  copyFileSync('node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2', woff);
  assert.deepEqual(await fonts.add(woff), { file: 'My-Font.woff2', family: 'My Font' });
  assert.equal((await fonts.custom()).length, 1);
  assert.equal(Buffer.from((await fonts.data('My-Font.woff2')).slice(0, 4)).toString(), 'wOF2');
  writeFileSync(join(dir, 'fake.ttf'), 'MZ not a font');
  await assert.rejects(fonts.add(join(dir, 'fake.ttf')), /not a font/);
  await assert.rejects(fonts.data('../e.db'), /Unknown font/);
  await fonts.remove('My-Font.woff2');
  assert.equal((await fonts.custom()).length, 0);
});
