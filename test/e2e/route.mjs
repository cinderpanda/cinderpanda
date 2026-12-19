// A real local model looks for something in a real project. Shows how many steps and minutes it takes
// and whether it keeps to the question. Nothing can be changed: only reading is allowed.
// Usage: node test/e2e/route.mjs <model> <folder> "<question>" "<what a right answer contains>" [mode ...]
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../../src/core/core.ts';
import { fakeHost, tempDir } from '../helpers.ts';

const [model, folder, question, right, ...modes] = process.argv.slice(2);
let over;
const core = createCore({
  dataDir: mkdtempSync(join(tmpdir(), 'ember-route-')), promptsDir: 'prompts', skillsDir: 'skills', appDir: tempDir(), host: fakeHost(),
  emit: (e) => {
    if (e.type === 'approval') setImmediate(() => void core.api.decide({ approvalId: e.approval.id, choice: 'deny' }));
    if (e.type === 'message' && /COMPLETED|FAILED|CANCELLED/.test(e.message.task?.state)) over?.();
  },
});
try {
  await core.api.savePermissions({ workspaces: [{ path: folder, write: false }] });
  for (const depth of modes.length ? modes : ['none', 'medium']) {
    const started = Date.now();
    const done = new Promise((r) => { over = r; });
    const { conversationId } = await core.api.send({ text: question, provider: 'ollama', model, depth });
    await Promise.race([done, new Promise((r) => setTimeout(r, 560_000 / Math.max(1, modes.length)))]);
    await new Promise((r) => setTimeout(r, 200));
    const reply = (await core.api.messages({ conversationId }))[1];
    const { task } = reply;
    console.log(`\n${model}, ${depth}: ${task.state}, ${((Date.now() - started) / 1000).toFixed(0)} s, ${task.use?.replies} replies of at most ${task.notes.of}, ${task.steps.filter((s) => s.callId).length} tools, right: ${new RegExp(right, 'i').test(reply.content)}`);
    for (const s of task.steps) if (s.kind !== 'thinking') console.log(`   ${s.status.padEnd(7)} ${s.title}`);
    console.log(`   failed ways: ${JSON.stringify(task.notes.failed)}\n   ${(reply.content || task.error || '').replace(/\s+/g, ' ').slice(0, 500)}`);
    if (!/COMPLETED|FAILED/.test(task.state)) await core.api.cancel({ taskId: task.id });
  }
} catch (e) { console.error('FAILED', e); process.exitCode = 1; } finally { await core.close?.(); setTimeout(() => process.exit(), 500); }
