// Voice input without a microphone and without the real speech program: where a sentence begins and ends, and
// that only the right files are installed and run. test/e2e/voice.mjs does the same with the real ones.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { zip } from '../src/core/docs/zip.ts';
import { PARTS, tidy, Voice, type VoiceParts } from '../src/core/voice.ts';
import { RATE, VOICE_MODELS, VOICE_PROGRAM_SIZE } from '../src/shared/voice.ts';
import { Ear } from '../src/ui/ear.ts';

const tone = (seconds: number, loud: number) => Array.from({ length: Math.round(seconds * RATE / 512) }, (_, k) => Float32Array.from({ length: 512 }, (_, i) => Math.sin((k * 512 + i) / 9) * loud));
function listen(...parts: [seconds: number, loud: number][]) {
  const sentences: Uint8Array[] = []; const early: Uint8Array[] = [];
  const ear = new Ear((a) => sentences.push(a), (a) => early.push(a));
  for (const [s, l] of parts) for (const p of tone(s, l)) ear.push(p);
  return { sentences: sentences.map((a) => a.length / 2 / RATE), early: early.length, ear, raw: sentences };
}

test('a sentence ends after a pause, and silence, clicks and a humming room are none', () => {
  assert.deepEqual(listen([3, 0]).sentences, []);
  assert.deepEqual(listen([1, 0], [0.06, 0.5], [2, 0]).sentences, [], 'a click');
  assert.deepEqual(listen([10, 0.008]).sentences, [], 'a quiet hum');
  const one = listen([1, 0.002], [1.5, 0.3], [0.4, 0.002], [1.5, 0.3], [2, 0.002]);
  assert.equal(one.sentences.length, 1, 'a short stop does not end it');
  assert.ok(one.sentences[0]! > 3.4 && one.sentences[0]! < 5, String(one.sentences[0]));
  assert.equal(one.early, 1, 'its language can be told before it ends');
  assert.equal(listen([1, 0.002], [1, 0.3], [2, 0.002], [1, 0.3], [2, 0.002]).sentences.length, 2);
  const long = listen([1, 0], [60, 0.3], [1, 0]).sentences;
  assert.ok(long.length >= 2 && long.every((s) => s <= 28.1), 'never more than the model can hear');
});

test('a quiet voice is made louder, and nothing is kept after a stop', () => {
  const { raw } = listen([1, 0.001], [1, 0.04], [2, 0.001]);
  assert.ok(Math.max(...new Int16Array(raw[0]!.buffer)) > 8000);
  const { ear } = listen([1, 0], [1, 0.3]);
  assert.equal(ear.talking, true);
  ear.reset();
  assert.deepEqual([ear.talking, ear.level], [false, 0]);
});

test('noises and sentences that repeat themselves are left out', () => {
  assert.equal(tidy(' [BLANK_AUDIO] '), '');
  assert.equal(tidy('(laughs) ... *music*'), '');
  assert.equal(tidy(' How do I\n turn it? '), 'How do I turn it?');
  assert.equal(tidy('Yes. No. Open it. Open it. Open it. Open it.'), 'Yes. No. Open it.');
  assert.equal(tidy('Gdzie to jest? Nie widzę tego.'), 'Gdzie to jest? Nie widzę tego.');
});

test('the window and the core mean the same downloads, all over https and with a fingerprint', () => {
  assert.equal(PARTS.program.size, VOICE_PROGRAM_SIZE);
  for (const m of VOICE_MODELS) assert.equal(PARTS.models[m.id].size, m.size);
  for (const p of [PARTS.program, ...Object.values(PARTS.models)]) assert.ok(/^https:\/\/(github\.com|huggingface\.co)\//.test(p.url) && /^[0-9a-f]{64}$/.test(p.sha));
});

const sha = (d: Uint8Array) => createHash('sha256').update(d).digest('hex');
async function shop(change: { program?: Uint8Array; model?: Uint8Array; slow?: boolean } = {}) {
  const exe = Buffer.from('a program'); const model = Buffer.from('a model'.repeat(50_000));
  const archive = zip({ 'Release/speak.exe': exe, 'Release/other.exe': Buffer.from('not needed'), '../../evil.exe': Buffer.from('no') });
  const server = createServer((req, res) => {
    const d = req.url === '/p.zip' ? change.program ?? archive : change.model ?? model;
    if (change.slow && req.url !== '/p.zip') return void res.write(d.subarray(0, 1000));
    res.end(d);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${(server.address() as any).port}`;
  const part = { url: `${at}/m.bin`, size: model.length, sha: sha(model) };
  const parts: VoiceParts = { exe: 'speak.exe', program: { url: `${at}/p.zip`, size: archive.length, sha: sha(archive), files: { 'speak.exe': sha(exe) } }, models: { base: part, small: part, large: part } };
  const dir = mkdtempSync(join(tmpdir(), 'cinderpanda-voice-'));
  return { voice: new Voice(dir, parts), dir: join(dir, 'voice'), total: archive.length + model.length, end: () => { server.closeAllConnections(); server.close(); } };
}

test('installs the program and the chosen model, only what is needed, and removes all of it', async () => {
  const s = await shop();
  try {
    assert.deepEqual(s.voice.info(), { program: false, installed: [], disk: 0 });
    let last = 0;
    await s.voice.install('small', (n) => { assert.ok(n >= last); last = n; });
    assert.equal(last, s.total);
    assert.deepEqual(readdirSync(s.dir, { recursive: true }).map(String).sort(), ['program', join('program', 'speak.exe'), 'small.bin']);
    await s.voice.install('base', () => {});
    assert.deepEqual(s.voice.info().installed, ['base', 'small']);
    s.voice.remove('small');
    assert.deepEqual(s.voice.info().installed, ['base']);
    s.voice.remove('base');
    assert.equal(existsSync(s.dir), false, 'with the last model the program goes too');
  } finally { s.end(); }
});

test('wrong files are never installed, and a cancelled download leaves nothing', async () => {
  for (const change of [{ program: Buffer.from('something else') }, { model: Buffer.from('b model'.repeat(50_000)) }, { model: Buffer.alloc(500_000) }]) {
    const s = await shop(change);
    try {
      await assert.rejects(s.voice.install('small', () => {}), /not the file that was checked/);
      assert.deepEqual(s.voice.info().installed, []);
      assert.ok(!readdirSync(s.dir).some((f) => f.endsWith('.part')));
    } finally { s.end(); }
  }
  const s = await shop({ slow: true });
  try {
    await assert.rejects(s.voice.install('small', (n) => { if (n > 900) setImmediate(() => s.voice.cancel()); }), /cancelled/);
    assert.deepEqual(readdirSync(s.dir).filter((f) => f !== 'program'), []);
  } finally { s.end(); }
});

test('a changed program does not run, and strange recordings are refused', async () => {
  const s = await shop();
  try {
    await s.voice.install('small', () => {});
    const audio = new Uint8Array(RATE * 2);
    writeFileSync(join(s.dir, 'program', 'speak.exe'), 'b program');
    await assert.rejects(s.voice.write('small', audio, 'en'), /was changed on this PC/);
    await assert.rejects(s.voice.write('base', audio, 'en'), /not on this PC/);
    for (const bad of [new Uint8Array(100), new Uint8Array(RATE * 2 + 1), new Uint8Array(RATE * 2 * 40), 'text' as any]) await assert.rejects(s.voice.write('small', bad, 'en'), /can't be used/);
  } finally { s.end(); }
});
