// Pictures: what a model gets, what it is told, and that older data survives the upgrade.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createCore } from './agreed.ts';
import { Images } from '../src/core/images.ts';
import { OllamaProvider } from '../src/core/providers/ollama.ts';
import { LOCAL_RUNTIMES, OpenAiLocalProvider } from '../src/core/providers/openai-local.ts';
import { Store } from '../src/core/store.ts';
import type { CoreEvent, ImageRef } from '../src/shared/types.ts';
import { fakeHost, tempDir } from './helpers.ts';

const PNG = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const user = (seq: number, images: ImageRef[]) => ({ seq, entry: { role: 'user' as const, content: `q${seq}`, images } });

test('only real pictures are kept, under names Cinderpanda chooses', async () => {
  const dir = tempDir();
  const images = new Images(dir, async () => '');
  const i = await images.save('../../evil\n.png', PNG);
  assert.deepEqual([i.mime, i.width, i.height], ['image/png', 1, 1]);
  assert.match(readdirSync(dir).join(), /^[0-9a-f-]{36}\.png$/);
  await assert.rejects(images.save('x', new TextEncoder().encode('<svg onload=alert(1)>')), /could not read/);
  await assert.rejects(images.save('x', new Uint8Array(20_000_001)), /20 MB/);
  assert.throws(() => images.data({ id: '../../cinderpanda.db', mime: 'image/png' }), /not a picture/);
  await images.remove([i]);
  assert.equal(readdirSync(dir).length, 0);
});

test('a model that can see gets the picture, any other only its text and is told so', async () => {
  let reads = 0;
  const images = new Images(tempDir(), async () => { reads++; return 'TOTAL 42'; });
  const i = await images.save('bill.png', PNG);
  const see = await images.forModel([user(1, [i])], 'see');
  const m = see.entries[0].entry as any;
  assert.equal(m.pictures[0], Buffer.from(PNG).toString('base64'));
  assert.ok(!m.content.includes('TOTAL'), 'no text version when the real picture is there');
  assert.equal(reads, 0);
  const text = (await images.forModel([user(1, [i])], 'text')).entries[0].entry as any;
  assert.equal(text.pictures, undefined);
  assert.match(text.content, /TOTAL 42/);
  assert.match(text.content, /You can NOT see the picture/);
  await images.forModel([user(1, [i])], 'text');
  assert.equal(reads, 1, 'read once, then kept');
  assert.match(((await images.forModel([user(1, [i])], 'hand')).entries[0].entry as any).content, /may also attach the picture itself/);
});

test('only the newest pictures stay attached, and tool pictures travel after the result', async () => {
  const images = new Images(tempDir(), async () => '');
  const list = await Promise.all([1, 2, 3, 4].map((n) => images.save(`p${n}`, PNG)));
  const { entries } = await images.forModel([
    user(1, [list[0]]), user(2, [list[1], list[2]]), { seq: 3, entry: { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'browser_screenshot', args: {} }] } },
    { seq: 4, entry: { role: 'tool', callId: 'a', name: 'browser_screenshot', content: 'Took it.', images: [list[3]] } },
  ], 'see');
  assert.match((entries[0].entry as any).content, /no longer attached/);
  assert.equal((entries[1].entry as any).pictures.length, 2);
  assert.equal(entries[3].entry.role, 'tool');
  assert.deepEqual([entries[4].entry.role, (entries[4].entry as any).pictures.length], ['user', 1]);
});

test('Ollama and the OpenAI-style servers get pictures in their own format', async () => {
  const bodies: any[] = [];
  const server = createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    if (req.url === '/api/chat') { bodies.push(JSON.parse(body)); return res.end(`${JSON.stringify({ message: { content: 'a cat' }, done: true })}\n`); }
    if (req.url === '/v1/chat/completions') { bodies.push(JSON.parse(body)); res.setHeader('content-type', 'text/event-stream'); return res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: 'a cat' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`); }
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'm', digest: 'd' }] }));
    if (req.url === '/props') return res.end(JSON.stringify({ modalities: { vision: true } }));
    res.end(JSON.stringify({ data: [{ id: 'm', type: 'vlm' }], capabilities: ['vision', 'completion'], model_info: {} }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const b64 = Buffer.from(PNG).toString('base64');
  const req = { taskId: 't', conversationId: 'c', model: 'm', round: 1, system: '', skills: [], tools: [], messages: [{ seq: 1, entry: { role: 'user' as const, content: 'what is it', pictures: [b64] } }] };
  const hooks = { signal: AbortSignal.timeout(5000), onText() {}, onThinking() {}, onRelay() {} };
  await new OllamaProvider(url).turn(req, hooks);
  await new OpenAiLocalProvider(LOCAL_RUNTIMES[0], url).turn(req, hooks);
  for (const rt of LOCAL_RUNTIMES) assert.equal((await new OpenAiLocalProvider(rt, url).capsOf('m')).vision, true, `${rt.id} knows it without a status check first`);
  server.closeAllConnections(); server.close();
  assert.deepEqual(bodies[0].messages.at(-1), { role: 'user', content: 'what is it', images: [b64] });
  assert.deepEqual(bodies[1].messages.at(-1).content[1], { type: 'image_url', image_url: { url: `data:image/png;base64,${b64}` } });
});

test('a database from the last version opens with everything in it', () => {
  const file = join(tempDir(), 'cinderpanda.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE conversations (id TEXT PRIMARY KEY, title TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, role TEXT NOT NULL, intro TEXT, content TEXT NOT NULL, created_at INTEGER NOT NULL);
    INSERT INTO conversations VALUES ('c', 'Old chat', 'ollama', 'm', 1, 1); INSERT INTO messages VALUES ('m', 'c', 'user', NULL, 'hello', 1);`);
  old.close();
  for (let i = 0; i < 2; i++) { const s = new Store(file); assert.equal(s.getMessages('c')[0].content, 'hello'); assert.equal(s.getPermissions().mode, 'auto'); s.close(); }
});

test('permissions: saved, checked, and broad or protected folders are refused', async () => {
  const dataDir = tempDir();
  const ws = tempDir();
  const events: CoreEvent[] = [];
  const make = () => createCore({ dataDir, promptsDir: 'prompts', skillsDir: 'skills', appDir: tempDir(), host: fakeHost(), emit: (e) => events.push(e) });
  const core = make();
  await core.api.savePermissions({ mode: 'restricted', rules: { 'system.read': 'allow', 'roblox.run': 'allow', nonsense: 'allow' } as any, workspaces: [{ path: ws, write: true }] });
  for (const path of ['C:\\', process.env.USERPROFILE!, dataDir, join(ws, 'missing')]) await assert.rejects(async () => core.api.savePermissions({ workspaces: [{ path, write: true }] }), path);
  await core.api.savePermissions({ trusted: [{ script: 'calc', reason: '', at: 1 }] });
  await core.close();
  const again = make();
  const p = (await again.api.bootstrap()).permissions;
  await again.close();
  assert.equal(p.mode, 'restricted');
  assert.equal(p.rules['system.read'], 'allow');
  assert.equal((p.rules as any).nonsense, undefined);
  assert.equal(p.workspaces.length, 1);
  assert.deepEqual(p.trusted, [], 'a script is only trusted from an approval card');
});

test('deleting a chat deletes its pictures', async () => {
  const dataDir = tempDir();
  const core = createCore({ dataDir, promptsDir: 'prompts', skillsDir: 'skills', appDir: tempDir(), host: fakeHost(), emit() {}, ollamaUrl: 'http://127.0.0.1:9' });
  const image = await core.api.addImage({ name: 'a', data: PNG });
  const { conversationId } = await core.api.send({ text: '', images: [image], provider: 'ollama', model: 'm' });
  assert.ok(existsSync(join(dataDir, 'images', `${image.id}.png`)));
  for (let i = 0; i < 100 && (await core.api.messages({ conversationId })).some((m: any) => m.task && !/COMPLETED|FAILED|CANCELLED/.test(m.task.state)); i++) await new Promise((r) => setTimeout(r, 50));
  await core.api.remove({ conversationId });
  assert.ok(!readdirSync(join(dataDir, 'images')).length);
  assert.ok(readFileSync(join(dataDir, 'cinderpanda.db')).length);
  await core.close();
});

test('a screenshot is gone after the task, unless the user keeps it', async () => {
  const dir = tempDir();
  const images = new Images(dir, async () => 'text');
  const a = await images.save('Screenshot', PNG, true);
  const b = await images.save('Screenshot', PNG, true);
  const own = await images.save('mine', PNG);
  await images.text(a);
  await images.keep(b);
  await images.forget([a, b, own]);
  assert.deepEqual([images.exists(a), images.exists(b), images.exists(own)], [false, true, true]);
  assert.equal(readdirSync(dir).filter((f) => f.includes(a.id)).length, 0, 'the text found in it is gone too');
  const shown = await images.forModel([{ seq: 1, entry: { role: 'tool', callId: 'x', name: 'browser_screenshot', content: 'Took it.', images: [a] } }], 'see');
  assert.match(shown.entries[0].entry.content, /deleted after use/);
  const crash = await images.save('Screenshot', PNG, true);
  assert.equal(new Images(dir).exists(crash), false, 'one left over from a crash is deleted at the next start');
});
