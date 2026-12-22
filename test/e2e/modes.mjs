// Every thinking mode a real local model in Ollama offers: what is really sent, how long it takes and
// whether the answer is right. Usage: node test/e2e/modes.mjs [model ...], for example qwen3.5:4b
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../agreed.ts';
import { DEPTHS, fitDepth } from '../../src/shared/thinking.ts';
import { fakeHost, tempDir } from '../helpers.ts';

const toolsOnly = process.env.CINDERPANDA_TOOLS_ONLY; // only the last part
const models = process.argv.slice(2).length ? process.argv.slice(2) : ['qwen3.5:4b'];
// Stands between Cinderpanda and Ollama, passes everything on and notes what was asked for.
const seen = [];
const proxy = createServer((req, res) => {
  const parts = [];
  req.on('data', (d) => parts.push(d)).on('end', () => {
    const body = Buffer.concat(parts);
    const note = {};
    if (req.url === '/api/chat') { note.think = JSON.parse(body).think; note.thought = 0; seen.push(note); }
    const up = request({ host: '127.0.0.1', port: 11434, path: req.url, method: req.method, headers: { ...req.headers, host: '127.0.0.1:11434' } }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      let rest = '';
      r.on('data', (d) => { res.write(d); if (note.thought === undefined) return; const lines = (rest + d).split('\n'); rest = lines.pop(); for (const l of lines) try { note.thought += JSON.parse(l).message?.thinking?.length ?? 0; } catch { /* half a line */ } }).on('end', () => res.end());
    });
    up.on('error', () => res.destroy());
    res.on('close', () => up.destroy());
    up.end(body);
  });
});
await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
const dataDir = mkdtempSync(join(tmpdir(), 'cinderpanda-modes-'));
let over;
const core = createCore({ dataDir, promptsDir: 'prompts', skillsDir: 'skills', appDir: tempDir(), host: fakeHost(), ollamaUrl: `http://127.0.0.1:${proxy.address().port}`,
  emit: (e) => { if (e.type === 'approval') { console.log('          asked and declined:', e.approval.preview.replace(/\s+/g, ' ').slice(0, 160)); setImmediate(() => void core.api.decide({ approvalId: e.approval.id, choice: 'deny' })); } if (e.type === 'message' && /COMPLETED|FAILED|CANCELLED|INTERRUPTED/.test(e.message.task?.state)) over?.(); } });
const { api } = core;
const question = 'A shop sells pens at 3 for 2 euros. Ana buys 12 pens and pays with a 20 euro note. How much change does she get? Answer in one short sentence.';
try {
  for (const model of models) {
    const info = (await api.providers()).flatMap((p) => p.models).find((m) => m.id === model);
    console.log(`\n${model}: Ollama accepts ${JSON.stringify(info?.efforts)}`);
    for (const depth of toolsOnly ? [] : DEPTHS.filter((d) => fitDepth(d, info.efforts) === d)) {
      seen.length = 0;
      const started = Date.now();
      const done = new Promise((r) => { over = r; });
      const { conversationId } = await api.send({ text: question, provider: 'ollama', model, depth });
      await Promise.race([done, new Promise((_, no) => setTimeout(no, 280_000, new Error(`${depth} took too long`)))]);
      const [, reply] = (await new Promise((r) => setTimeout(r, 100)), await api.messages({ conversationId }));
      const text = `${reply.intro ?? ''} ${reply.content}`.replace(/\s+/g, ' ').trim();
      console.log(`  ${depth.padEnd(7)} ${((Date.now() - started) / 1000).toFixed(0).padStart(3)} s, ${seen.length} request(s), think: ${seen.map((s) => s.think).join(', ')}, thought: ${seen.map((s) => s.thought).join(' + ')} characters\n          ${reply.task.state}: ${text.slice(0, 160)}`);
      assert.equal(reply.task.state, 'COMPLETED');
      assert.equal(seen[0].think, depth !== 'none');
      if (depth === 'none') assert.equal(seen[0].thought, 0, 'no thinking at all');
      if (!/12/.test(text)) console.log('          (the answer is wrong, which is up to the model)');
      assert.doesNotMatch(text, /—/);
    }
    // Work with tools in the highest mode.
    seen.length = 0;
    const top = fitDepth('ultra', info.efforts);
    const done = new Promise((r) => { over = r; });
    const { conversationId } = await api.send({ text: 'Run a PowerShell script that counts the running processes. When you have that number, run a second script that shows the time zone of this PC. Then tell me both in one sentence.', provider: 'ollama', model, depth: top });
    await Promise.race([done, new Promise((_, no) => setTimeout(no, 280_000, new Error('the tool task took too long')))]);
    await new Promise((r) => setTimeout(r, 100));
    const reply = (await api.messages({ conversationId }))[1];
    const steps = reply.task.steps.map((x) => x.title);
    for (const x of reply.task.steps.filter((x) => x.callId)) console.log(`          ${x.status}: ${x.input?.replace(/\s+/g, ' ').slice(0, 150)} => ${x.output?.replace(/\s+/g, ' ').slice(0, 150)}`);
    console.log(`  ${top} with tools: ${seen.length} requests, steps: ${steps.join(' > ')}\n          ${reply.task.state}: ${reply.task.error ?? ''} ${reply.content.replace(/\s+/g, ' ').slice(0, 200)}`);
    assert.equal(reply.task.state, 'COMPLETED');
    if (top === 'ultra' && reply.task.steps.filter((x) => x.callId).length >= 2) assert.equal(steps.filter((x) => x === 'Checking the answer').length, 1);
  }
} catch (e) { console.error('FAILED', e); process.exitCode = 1; } finally { proxy.close(); proxy.closeAllConnections(); setTimeout(() => process.exit(), 300); }
