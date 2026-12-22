// The terms: nothing works before they are accepted, newer ones are asked for again, and what the website
// sends is only believed when it looks exactly right.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCore } from '../src/core/core.ts';
import { parseTerms, TermsBook, type SavedTerms } from '../src/core/terms.ts';
import { TERMS } from '../src/shared/terms.ts';
import type { CoreEvent } from '../src/shared/types.ts';
import { fakeHost, tempDir } from './helpers.ts';

const next = (updated: string, text = 'A new rule.') => ({ updated, sections: [{ title: 'Rules', text: [text] }] });
const soon = new Date().toISOString().slice(0, 10);
const later = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10); // tomorrow is as far as it may be ahead, for other time zones
const book = (saved: SavedTerms = {}) => new TermsBook({ get: () => saved, save: (s) => { saved = s; } });

test('the terms in the app are well formed', () => {
  assert.deepEqual(parseTerms(JSON.stringify(TERMS), Date.parse(TERMS.updated)), TERMS);
});

test('the core does no work before the terms are accepted', async () => {
  const dataDir = tempDir();
  const make = () => createCore({ dataDir, promptsDir: 'prompts', skillsDir: 'skills', appDir: join(tempDir(), 'app'), host: fakeHost(), emit() {}, ollamaUrl: 'http://127.0.0.1:9' });
  let core = make();
  const open = ['terms', 'acceptTerms', 'bootstrap', 'saveSettings', 'conversations', 'messages', 'files', 'documents', 'providers', 'fonts', 'fontData', 'imageData', 'cancel', 'jobs', 'stopJob', 'dismissJob', 'stopWork'];
  for (const [name, run] of Object.entries(core.api)) if (!open.includes(name)) assert.throws(() => (run as (p: object) => unknown)({}), /accept the terms first/, name);
  assert.equal((await core.api.terms()).due, true);
  await core.api.saveSettings({ language: 'de' });
  assert.throws(() => core.api.acceptTerms({ updated: '2020-01-01' }), /updated just now/);
  const state = await core.api.acceptTerms({ updated: TERMS.updated });
  assert.equal(state.due, false);
  assert.ok(Math.abs(state.accepted!.at - Date.now()) < 5000);
  await core.api.savePermissions({ mode: 'ask' });
  await core.close();
  core = make();
  assert.equal((await core.api.terms()).due, false, 'only asked once');
  assert.equal(core.store.getSettings().language, 'de');
  await core.close();
});

test('what the website sends has to look exactly right', () => {
  assert.deepEqual(parseTerms(JSON.stringify({ ...next(soon), more: 1 })), next(soon));
  assert.equal(parseTerms(JSON.stringify(next(soon, 'a\u202eb\u0000c <b>x</b>'))).sections[0]!.text[0], 'a b c <b>x</b>', 'no hidden characters. Tags stay plain text');
  const wrong = ['', '<html></html>', '[]', 'null', '{}', JSON.stringify({ ...next(soon), sections: [] }), JSON.stringify({ ...next(soon), sections: [{ title: 'x', text: 'y' }] }), JSON.stringify({ ...next(soon), sections: [null] }),
    ...['2026-13-01', '2026-02-30', '22.12.2026', '9999-01-01', '', 5].map((d) => JSON.stringify(next(d as string))), JSON.stringify(next(soon, 'x'.repeat(4001))), JSON.stringify(next(soon, ' '))];
  for (const w of wrong) assert.throws(() => parseTerms(w), w.slice(0, 80));
});

test('newer terms from the website are asked for again, and everything else is ignored', async () => {
  let answer: { status?: number; headers?: Record<string, string>; body: string } = { status: 404, body: 'no page yet' };
  const asked: string[] = [];
  const server = createServer((q, r) => { asked.push(`${q.method} ${q.url} ${q.headers['user-agent']} ${q.headers.cookie ?? ''}`.trim()); r.writeHead(answer.status ?? 200, answer.headers).end(answer.body); });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const site = { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/terms`, local: true };
  try {
    const b = book({ accepted: { updated: TERMS.updated, at: 1 } });
    assert.equal(await b.look({ base: 'http://127.0.0.1:9/terms', local: true }), false, 'not reachable');
    assert.equal(await b.look(site), false, 'not there yet');
    for (const x of [{ body: '<html>' }, { body: JSON.stringify(next('2020-01-01')) }, { body: JSON.stringify(next(TERMS.updated, 'Changed without a new date.')) }, { status: 302, headers: { location: 'http://127.0.0.1:9/' }, body: '' }, { body: `${JSON.stringify(next(later))}${' '.repeat(300_000)}` }]) {
      answer = x;
      assert.equal(await b.look(site), false, x.body.slice(0, 60));
    }
    assert.deepEqual([b.state().terms, b.state().due], [TERMS, false]);
    assert.deepEqual([...new Set(asked)], ['GET /terms/terms.json Cinderpanda'], 'nothing about the user goes there');

    answer = { body: JSON.stringify(next(later)) };
    const events: CoreEvent[] = [];
    const dataDir = tempDir();
    const make = (termsSite?: typeof site) => createCore({ dataDir, promptsDir: 'prompts', skillsDir: 'skills', appDir: join(tempDir(), 'app'), host: fakeHost(), emit: (e) => events.push(e), ollamaUrl: 'http://127.0.0.1:9', termsSite });
    let core = make();
    await core.api.acceptTerms({ updated: TERMS.updated });
    await core.close();
    core = make(site);
    for (let i = 0; i < 100 && !events.some((e) => e.type === 'terms'); i++) await new Promise((done) => setTimeout(done, 20));
    assert.ok(events.some((e) => e.type === 'terms'));
    const now = await core.api.terms();
    assert.deepEqual([now.terms, now.due, now.accepted!.updated], [next(later), true, TERMS.updated]);
    assert.throws(() => core.api.clearMemories(), /accept the terms first/);
    await core.close();
    core = make(); // offline at the next start: the newer ones still count
    assert.equal((await core.api.terms()).due, true);
    assert.throws(() => core.api.acceptTerms({ updated: TERMS.updated }), /updated just now/);
    assert.equal((await core.api.acceptTerms({ updated: later })).due, false);
    await core.close();
  } finally { server.close(); }
});
