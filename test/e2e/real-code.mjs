// Writes and changes a script with a real model in Ollama, the way a user would ask for it, and then
// switches to another one. Usage: node test/e2e/real-code.mjs <folder for screenshots> [model] [second model]
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { settle } from './settle.mjs';

const [, , shots, first = 'qwen3.5:9b', second = 'qwen3.5:4b'] = process.argv;
mkdirSync(shots, { recursive: true });
const app = await _electron.launch({ executablePath: electronPath, args: ['.', '--lang=en-US'], env: { ...process.env, CINDERPANDA_PROFILE: mkdtempSync(join(tmpdir(), 'cinderpanda-e2e-')) } });
const page = await app.firstWindow();
const call = (method, params = {}) => page.evaluate(async ([m, p]) => { const r = await window.cinderpanda.call(m, p); if (r.error) throw new Error(r.error); return r.ok; }, [method, params]);
let chat;
const ask = async (text, model) => {
  const at = Date.now();
  const sent = await call('send', { conversationId: chat, text, provider: 'ollama', model });
  chat = sent.conversationId;
  for (;;) {
    await page.waitForTimeout(1000);
    const m = (await call('messages', { conversationId: chat })).at(-1);
    if (m.task && ['COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED'].includes(m.task.state)) {
      const files = await call('files', { conversationId: chat });
      console.log(`\n${model}, ${Math.round((Date.now() - at) / 1000)} s, ${m.task.state}, mode ${m.task.depth}/${m.task.work}: ${text.slice(0, 60)}`);
      console.log('  steps:', m.task.steps.filter((s) => s.kind !== 'thinking').map((s) => `${s.title}${s.status === 'ok' ? '' : ` (${s.status}: ${s.output?.slice(0, 160)})`}`).join(' | ') || 'none');
      console.log('  answer:', (m.task.error ?? m.content).replace(/\s+/g, ' ').slice(0, 300));
      console.log('  files:', files.map((f) => `${f.name} ${f.text.split('\n').length} lines`).join(', ') || 'none');
      return { m, files };
    }
  }
};
try {
  await settle(page);
  await ask('hi', first);
  chat = undefined;
  const made = await ask('Write a complete Roblox Luau script of about 100 lines: a round system with lobby countdown, random spawn points, a kill counter and rewards. One file.', first);
  assert.equal(made.m.task.state, 'COMPLETED');
  assert.ok(made.files.length, 'the script is in the workspace');
  assert.ok(!/```lua/.test(made.m.content), 'and not in the chat');
  await page.locator('.chat-open').first().click();
  await page.waitForTimeout(800);
  await page.locator('.file-card').first().click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(shots, 'real-code.png') });
  const changed = await ask('Change the lobby countdown to 45 seconds. Change nothing else.', second);
  assert.equal(changed.m.task.state, 'COMPLETED');
  const which = await ask('Which AI model are you running on? Answer in one sentence.', second);
  console.log(/4b/i.test(which.m.content) && !/9b/i.test(which.m.content) ? '\nok names the new model' : '\nLOOK: it did not name itself clearly');
} catch (e) { console.error(e); process.exitCode = 1; } finally { await app.close(); }
