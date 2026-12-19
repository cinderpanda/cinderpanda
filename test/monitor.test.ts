// What a local model uses: measured, added up per chat, and empty where a PC doesn't say.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Monitor, readNvidia, readPrograms, sumUse, type Eyes, type GpuSample, type ProcSample } from '../src/core/models/monitor.ts';
import type { Load, Task } from '../src/shared/types.ts';

const task = (): Task => ({ id: 't', conversationId: 'c', messageId: 'm', provider: 'ollama', model: 'q', state: 'THINKING', startedAt: 0, steps: [] }) as unknown as Task;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
function fakeEyes() {
  const out = { gpu: (_: GpuSample) => {}, proc: (_: ProcSample) => {}, open: 0, stopped: 0 };
  const eyes: Eyes = {
    gpu(on) { out.gpu = on; out.open++; return { stop() { out.stopped++; } }; },
    programs(_, on) { out.proc = on; return { stop() {} }; },
  };
  return { out, eyes };
}

test('the helpers\' lines are read, with gaps where a card says nothing', () => {
  assert.deepEqual(readNvidia('62, 30, 1000, 8188, 45.5, 60', 5), { at: 5, gpu: 62, memoryBusy: 30, usedGb: 1.048576, ofGb: 8.585740288, watts: 45.5, celsius: 60 });
  const old = readNvidia('[N/A], [N/A], 1000, 8188, [N/A], 60')!;
  assert.deepEqual([old.gpu, old.watts, old.celsius], [undefined, undefined, 60]);
  assert.equal(readNvidia('No devices were found'), undefined);
  const p = readPrograms('12|1000|2000000000;13|500|1000000000');
  assert.deepEqual([[...p.cpuMs], p.ramGb], [[[12, 1000], [13, 500]], 3]);
});

test('live values and totals come from the same measurements', async () => {
  const { out, eyes } = fakeEyes();
  const loads: (Load | null)[] = [];
  const m = new Monitor((l) => loads.push(l), () => true, eyes);
  const t = task();
  const run = m.start(t, 'Ollama');
  const now = Date.now();
  out.proc({ at: now, cpuMs: new Map([[1, 1000]]), ramGb: 5 });
  run.tokens(1);
  out.gpu({ at: now + 1000, gpu: 50, usedGb: 6, ofGb: 8, watts: 36 });
  await wait(1100);
  run.tokens(23);
  out.proc({ at: now + 2000, cpuMs: new Map([[1, 3000]]), ramGb: 5.5 });
  await wait(1000);
  const live = loads.at(-1)!;
  assert.deepEqual([live.gpu, live.vramGb, live.engineRamGb, live.tokens], [50, 6, 5.5, 23]);
  assert.ok(live.perSecond! > 15 && live.perSecond! < 25, `${live.perSecond}`);
  assert.ok(live.engineCpu! > 0 && live.ramOfGb! > 1);
  run.stop({ input: 100, output: 22, writeMs: 1000 });
  run.stop();
  assert.equal(loads.at(-1), null);
  const u = t.use!;
  assert.deepEqual([u.replies, u.input, u.output, u.cpuMs, u.ramPeakGb, u.vramPeakGb], [1, 100, 22, 2000, 5.5, 6]);
  // Half busy at 36 watts, for as long as it was seen. How long that is depends on how busy the PC is.
  assert.ok(u.gpuSeenMs! > 500 && Math.abs(u.gpuMs! - u.gpuSeenMs! / 2) < 1 && Math.abs(u.wattHours! - (36 * u.gpuSeenMs!) / 3_600_000) < 1e-6, JSON.stringify(u));
  m.close();
  assert.deepEqual([out.open, out.stopped], [1, 1]);
});

test('what can\'t be measured stays empty, and switched off means no helpers', async () => {
  const { out, eyes } = fakeEyes();
  const loads: (Load | null)[] = [];
  let on = true;
  const m = new Monitor((l) => loads.push(l), () => on, eyes);
  const t = task();
  const run = m.start(t, 'Ollama');
  await wait(1100);
  run.stop();
  const live = loads[0]!;
  assert.deepEqual([live.gpu, live.vramGb, live.engineCpu, live.perSecond], [undefined, undefined, undefined, undefined]);
  assert.deepEqual([t.use!.gpuMs, t.use!.cpuMs, t.use!.vramPeakGb], [undefined, undefined, undefined]);
  m.close();
  on = false;
  m.start(t, 'Ollama').stop({ input: 1, output: 2 });
  assert.equal(out.open, 1);
  assert.equal(t.use!.replies, 2, 'the program\'s own counts still add up');
  assert.equal(sumUse(t.use, t.use!).replies, 4);
  m.close();
});
