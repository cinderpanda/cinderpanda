// Background jobs: the guard decides as always, the chat goes on, and nothing keeps running unseen.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { Jobs, tail } from '../src/core/jobs.ts';
import { Store } from '../src/core/store.ts';
import { powershellTool } from '../src/core/tools/powershell.ts';
import { endLeftovers, runPowerShell } from '../src/core/tools/shell.ts';
import { POWERSHELL } from '../src/core/windows.ts';
import type { CoreEvent, Job } from '../src/shared/types.ts';
import { createCore } from './agreed.ts';
import { fakeHost, tempDir, textOf } from './helpers.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean, ms = 30_000) => { for (const end = Date.now() + ms; !ok();) { if (Date.now() > end) throw new Error('waited too long'); await wait(30); } };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const made: Jobs[] = [];
afterEach(async () => { await Promise.all(made.splice(0).map((j) => j.shutdown().catch(() => {}))); }); // a failed test leaves no script behind
const make = (store = new Store(':memory:')) => {
  const events: CoreEvent[] = [];
  for (const id of ['c', 'd']) if (!store.getConversation(id)) store.createConversation({ id, title: 't', provider: 'fake', model: 'm', updatedAt: 1 });
  let changes = 0;
  const jobs = new Jobs(store, (e) => events.push(e), () => { changes++; });
  made.push(jobs);
  return { store, jobs, events, changes: () => changes, state: (id: string) => store.getJob(id)!.state };
};
const use = async (jobs: Jobs, args: Record<string, unknown>, chat = 'c', signal = new AbortController().signal) => textOf(await (await jobs.tools(chat)[0]!.plan(args)).run(signal, () => {}));
const FOREVER = '"begun"; while ($true) { Start-Sleep -Milliseconds 100 }';

test('jobs run side by side, are told about once, and keep their end', async () => {
  const t = make();
  const good = t.jobs.start('c', 'count', '1..3 | ForEach-Object { "line $_" }; "password=hunter2hunter2"');
  const bad = t.jobs.start('c', 'break', '"before"; exit 3');
  const long = t.jobs.start('c', 'serve', FOREVER);
  assert.deepEqual([good.number, bad.number, long.number, t.jobs.running], [1, 2, 3, 3]);
  assert.throws(() => t.jobs.start('d', 'one more', '1'), /running already/);
  await until(() => t.state(good.id) !== 'running' && t.state(bad.id) !== 'running');
  assert.deepEqual([t.state(good.id), t.state(bad.id)], ['done', 'failed']);
  assert.match(t.store.getJob(good.id)!.output, /line 1\s+line 2\s+line 3/);
  assert.ok(!t.store.getJob(good.id)!.output.includes('hunter2'));
  const news = t.jobs.news('c')!;
  assert.match(news, /job 1 \("count"\) has finished[\s\S]*job 2 \("break"\) has failed[\s\S]*before[\s\S]*Exit code 3/);
  assert.ok(!news.includes('serve'));
  assert.equal(t.jobs.news('c'), undefined, 'told once');
  assert.equal(t.jobs.news('d'), undefined, 'not to other chats');

  await until(() => t.jobs.list('c')[2]!.output === 'begun');
  assert.match(await use(t.jobs, { action: 'read', job: 3 }), /still running[\s\S]*begun/);
  assert.equal(t.jobs.tools('d').length, 0);
  assert.throws(() => t.jobs.tools('c')[0]!.plan({ action: 'stop', job: 9 }), /no background job 9/);
  // Stopping the wait is not stopping the job.
  const abort = new AbortController();
  const waiting = use(t.jobs, { action: 'wait', job: 3 }, 'c', abort.signal);
  setTimeout(() => abort.abort(new Error('user stopped')), 100);
  await assert.rejects(waiting, /user stopped/);
  assert.equal(t.state(long.id), 'running');
  assert.match(await use(t.jobs, { action: 'stop', job: 3 }), /was stopped/);
  assert.deepEqual([t.state(long.id), t.jobs.running, t.changes()], ['stopped', 0, 6]);
  assert.equal(t.jobs.news('c'), undefined, 'it stopped it itself');
  t.jobs.dismiss(good.id);
  assert.ok(t.store.getJob(good.id)!.dismissed);
});

test('a stop right after the start is not missed', async () => {
  const t = make();
  const job = t.jobs.start('c', 'too late', FOREVER);
  await Promise.race([t.jobs.stop(job.id), wait(8000)]);
  assert.deepEqual([t.state(job.id), t.jobs.running], ['stopped', 0]);
  const abort = new AbortController();
  const run = runPowerShell(FOREVER, { timeoutMs: 8000, signal: abort.signal });
  abort.abort(new Error('user stopped'));
  await assert.rejects(run, /user stopped/);
});

test('waiting gives the result', async () => {
  const t = make();
  t.jobs.start('c', 'slow', 'Start-Sleep -Milliseconds 700; "the result"');
  assert.match(await use(t.jobs, { action: 'wait', job: 1 }), /has finished[\s\S]*the result/);
});

test('closing the app ends every job and all it started, and the next start says so', async () => {
  const dir = tempDir();
  const pidFile = join(dir, 'pid.txt');
  const store = new Store(join(dir, 'x.db'));
  const t = make(store);
  const job = t.jobs.start('c', 'nested', `& '${POWERSHELL}' -NoProfile -Command "Set-Content -LiteralPath '${pidFile}' -Value \`$PID; Start-Sleep 300"`);
  await until(() => { try { return /\d+\s/.test(readFileSync(pidFile, 'utf8')); } catch { return false; } }); // not there yet, or being written
  const pid = Number(readFileSync(pidFile, 'utf8'));
  assert.ok(alive(pid));
  await t.jobs.shutdown();
  await until(() => !alive(pid), 5000);
  assert.equal(t.state(job.id), 'interrupted');
  assert.throws(() => t.jobs.start('c', 'late', '1'), /closing/);
  assert.match(t.jobs.news('c')!, /cut off because Cinderpanda closed/);
  store.close();
});

test('after a crash, a script that still runs is ended, and only that one', async () => {
  const [id, other] = [randomUUID(), randomUUID()];
  const run = (name: string) => { const file = join(tmpdir(), `cinderpanda-${name}.ps1`); writeFileSync(file, 'Start-Sleep 300'); return spawn(POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true, stdio: 'ignore' }); };
  const [lost, keep] = [run(id), run(other)];
  try {
    const store = new Store(':memory:');
    store.createConversation({ id: 'c', title: 't', provider: 'fake', model: 'm', updatedAt: 1 });
    store.saveJob({ id, conversationId: 'c', number: 1, title: 'x', script: '', state: 'running', output: 'half', startedAt: Date.now() - 1000 });
    const jobs = new Jobs(store, () => {});
    assert.equal(jobs.list('c')[0]!.state, 'interrupted');
    await until(() => lost.exitCode !== null || lost.signalCode !== null);
    assert.ok(keep.exitCode === null && alive(keep.pid!));
    await endLeftovers([{ id: "x' ; Stop-Process", startedAt: 1 }]); // nothing but its own kind of name gets into the script
  } finally { keep.kill(); lost.kill(); }
});

test('the guard sees a background script exactly like any other, and it can not be allowed for good', async () => {
  const started: string[] = [];
  const tool = powershellTool({ room() {}, start: (title) => { started.push(title); return { number: 4 } as Job; } });
  const script = 'Remove-Item C:\\Users\\Public\\x.txt';
  const [front, back] = [await tool.plan({ reason: 'tidy', script }), await tool.plan({ reason: 'tidy', script, background: true })];
  assert.deepEqual(back.ops, front.ops);
  assert.ok(front.ops.length && front.script && !back.script);
  assert.match(back.show.caution!, /until it ends/);
  assert.deepEqual(started, [], 'planning starts nothing');
  assert.match(textOf(await back.run(new AbortController().signal, () => {})), /background job 4/);
  assert.ok(!('background' in powershellTool().params));
});

test('a long output keeps its end, cut at a line', () => {
  assert.equal(tail('short', 100), 'short');
  const t = tail(Array.from({ length: 1000 }, (_, i) => `line ${i}`).join('\n'), 60);
  assert.ok(t.startsWith('…\nline ') && t.endsWith('line 999') && t.length <= 62);
});

test('in the app: a model starts one, the chat goes on, and it is told the end with the next message', async () => {
  const asked: { messages: { role: string; content: string }[]; tools?: { function: { name: string } }[] }[] = [];
  const replies: object[] = [
    { tool_calls: [{ function: { name: 'run_powershell', arguments: { reason: 'Count slowly', script: 'Start-Sleep -Seconds 2; "all counted"', background: true } } }] },
    { content: 'It is running.' }, { content: 'It has counted.' }];
  const { createServer } = await import('node:http');
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const p = body ? JSON.parse(body) : {};
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'alpha:8b', size: 5e9, details: {} }] }));
    if (req.url === '/api/show') return res.end(JSON.stringify({ capabilities: ['completion', 'tools'], model_info: { 'x.context_length': 32768 }, details: {} }));
    if (req.url !== '/api/chat') return res.end('{"models":[]}');
    asked.push(p);
    res.end(`${JSON.stringify({ message: { role: 'assistant', content: '', ...replies.shift() }, done: true, done_reason: 'stop', prompt_eval_count: 9, eval_count: 9 })}\n`);
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const events: CoreEvent[] = [];
  const core = createCore({ dataDir: tempDir(), promptsDir: 'prompts', skillsDir: 'skills', appDir: tempDir(), host: fakeHost(), ollamaUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    emit: (e) => { events.push(e); if (e.type === 'approval') setImmediate(() => core.api.decide({ approvalId: e.approval.id, choice: 'once' })); } });
  try {
    const target = { provider: 'ollama', model: 'alpha:8b', depth: 'simple' as const };
    const { conversationId } = await core.api.send({ text: 'Count', ...target });
    await until(() => !core.gloss.isRunning(conversationId));
    assert.equal((await core.api.messages({ conversationId })).at(-1)!.content, 'It is running.', JSON.stringify(asked.at(-1)?.messages.slice(-2)));
    assert.ok(asked[1]!.tools!.some((t) => t.function.name === 'background_job') && !asked[0]!.tools!.some((t) => t.function.name === 'background_job'));
    const [job] = await core.api.jobs({ conversationId });
    assert.equal(job!.state, 'running');
    assert.deepEqual((await core.api.bootstrap()).working, { tasks: [], jobs: [conversationId] });
    await until(() => core.store.getJob(job!.id)!.state === 'done');
    await core.api.send({ conversationId, text: 'And?', ...target });
    await until(() => !core.gloss.isRunning(conversationId));
    assert.ok(asked[2]!.messages.some((m) => /has finished[\s\S]*all counted/.test(m.content)));
    assert.deepEqual(events.findLast((e) => e.type === 'working'), { type: 'working', working: { tasks: [], jobs: [] } });
    const s = await core.api.saveSettings({ closing: 'wrong' as never, awake: 1 as never });
    assert.deepEqual([s.closing, s.awake], ['busy', true]);
    // Deleting the chat stops what still runs in it.
    core.jobs.start(conversationId, 'left', FOREVER);
    await core.api.remove({ conversationId });
    assert.equal(core.jobs.running, 0);
  } finally { await core.close(); server.close(); }
});
