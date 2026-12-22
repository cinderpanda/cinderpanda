import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createCore } from './agreed.ts';
import { withSkills, type TurnRequest } from '../src/core/providers/types.ts';
import type { CoreEvent, PromptMode, RelayRequest } from '../src/shared/types.ts';
import { fakeHost, tempDir } from './helpers.ts';

// A stand-in for Ollama that keeps what it is sent, behind the real core.
async function start(replies: unknown[] = []) {
  const sent: { messages: { role: string; content: string }[]; tools?: { function: { name: string } }[] }[] = [];
  const server = createServer((q, res) => {
    let body = '';
    q.on('data', (d) => { body += d; }).on('end', () => {
      if (q.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'm', digest: 'd', size: 1 }] }));
      if (q.url === '/api/show') return res.end(JSON.stringify({ capabilities: ['tools'], model_info: { 'x.context_length': 131072 } }));
      if (q.url === '/api/ps') return res.end(JSON.stringify({ models: [{ name: 'm' }] }));
      if (q.url !== '/api/chat') return res.end('{}');
      const chat = JSON.parse(body);
      if (chat.messages?.length) sent.push(chat);
      res.end(`${JSON.stringify({ message: { content: 'Fine.', ...(chat.messages?.length ? replies.shift() ?? {} : {}) }, done: true, done_reason: 'stop' })}\n`);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const seen: CoreEvent[] = [];
  let over = () => {};
  const core = createCore({
    dataDir: tempDir(), promptsDir: 'prompts', skillsDir: 'skills', appDir: tempDir(), host: fakeHost(), ollamaUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    emit: (e) => {
      seen.push(e);
      if (e.type === 'approval') setImmediate(() => void core.api.decide({ approvalId: e.approval.id, choice: 'deny' }));
      if (e.type === 'message' && /COMPLETED|FAILED|CANCELLED/.test(e.message.task?.state ?? '')) over();
    },
  });
  await core.api.saveSettings({ customInstructions: 'Call me Captain.', autoDepth: false, memory: { on: true, auto: false, cloud: false, focus: '', never: '' } } as never);
  await core.api.saveMemory({ text: 'Builds a website about a racing game', kind: 'project' } as never);
  const ask = async (systemPrompt: PromptMode, text: string) => {
    await core.api.saveSettings({ systemPrompt });
    const from = sent.length;
    const done = new Promise<void>((r) => { over = r; });
    await core.api.send({ text, provider: 'ollama', model: 'm', depth: 'medium' });
    await done;
    return sent.slice(from);
  };
  return { core, ask, seen, stop: async () => { await core.close?.(); server.closeAllConnections(); server.close(); } };
}
const system = (r: { messages: { role: string; content: string }[] }) => r.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
const names = (r: { tools?: { function: { name: string } }[] }) => (r.tools ?? []).map((t) => t.function.name);
const TEXT = 'Open the website example.com in the browser';

test('the three choices send the persona and skills, only the skills, or no system message at all', async () => {
  const t = await start();
  try {
    const [full] = await t.ask('full', TEXT);
    assert.match(system(full), /You are Cinderpanda/);
    assert.match(system(full), /Call me Captain/);
    assert.match(system(full), /racing game/);
    assert.match(system(full), /# Skill: /);
    assert.ok(names(full).some((n) => n.startsWith('browser_')), names(full).join());

    const [skills] = await t.ask('skills', TEXT);
    assert.match(system(skills), /# Skill: /);
    assert.match(system(skills), /Skills you can load with use_skill/);
    assert.doesNotMatch(system(skills), /You are Cinderpanda|Captain|racing game|Thinking mode|Right now|Models the user can switch to/);
    assert.deepEqual(names(skills), names(full));

    const [none] = await t.ask('none', TEXT);
    assert.deepEqual(none.messages.map((m) => m.role), ['user']);
    assert.ok(names(none).includes('read_file'));
    assert.ok(!names(none).some((n) => n === 'use_skill' || n.startsWith('browser_') || n.startsWith('roblox_')), names(none).join());
  } finally { await t.stop(); }
});

test('without a prompt the guard asks as always, and an unknown choice is not saved', async () => {
  const t = await start([{ content: '', tool_calls: [{ function: { name: 'run_powershell', arguments: { reason: 'x', script: 'Remove-Item C:\\nothing-here-cinderpanda -Recurse' } } }] }]);
  try {
    assert.equal((await t.core.api.bootstrap()).settings.systemPrompt, 'full');
    await t.ask('none', 'Remove that folder');
    assert.equal(t.seen.filter((e) => e.type === 'approval').length, 1);
    await t.core.api.saveSettings({ systemPrompt: 'everything' as never });
    assert.equal((await t.core.api.bootstrap()).settings.systemPrompt, 'none');
  } finally { await t.stop(); }
});

test('a website without a prompt still gets the rules for tools and replies', async () => {
  const t = await start();
  try {
    await t.core.api.saveSettings({ systemPrompt: 'none' });
    await t.core.api.send({ text: 'Hello there', provider: 'relay', model: 'deepseek', depth: 'medium' });
    let relay: RelayRequest | undefined;
    for (let i = 0; i < 100 && !relay; i++) { await new Promise((r) => setTimeout(r, 20)); relay = t.seen.flatMap((e) => (e.type === 'relay' ? [e.relay] : []))[0]; }
    const { text } = await t.core.api.relayPrompt({ taskId: relay!.taskId } as never) as { text: string };
    assert.match(text, /^# How to use tools and finish a reply/);
    assert.match(text, /Hello there/);
    assert.doesNotMatch(text, /You are Cinderpanda|# Skill: |Captain/);
    await t.core.api.cancel({ taskId: relay!.taskId });
  } finally { await t.stop(); }
});

test('no instructions give an empty text, not blank lines', () => {
  const req = (system: string, skills: { name: string; text: string }[]) => withSkills({ system, skills } as unknown as TurnRequest);
  assert.equal(req('', []), '');
  assert.equal(req('', [{ name: 'a', text: 'b' }]), '# Skill: a\n\nb');
});
