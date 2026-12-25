import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Step, Task } from '../src/shared/types.ts';
import { poseFor } from '../src/ui/companion-state.ts';
import { DEFAULT_LOOK, THEMES, contrast, themeVars } from '../src/ui/theme.ts';

const PAIRS: [string, string, number][] = [
  ...['--bg', '--chat', '--raised', '--sunken'].flatMap((s) => [['--text', s, 7], ['--soft', s, 4.5], ['--faint', s, 4.5], ['--cinder-text', s, 4.5], ['--bad', s, 4.5]] as [string, string, number][]),
  ['--on-side', '--side', 7], ['--side-soft', '--side', 4.5], ['--side-soft', '--side-hover', 4.5], ['--on-bubble', '--bubble', 7], ['--on-cinder', '--cinder', 4.5], ['--on-wash', '--cinder-wash', 4.5], ['--on-bad-wash', '--bad-wash', 4.5],
  ['--text', '--hover', 7], ['--soft', '--hover', 4.5], ['--cinder-text', '--hover', 4.5], ['--good', '--hover', 4.5], ['--bad', '--hover', 4.5], // the chosen one in a list
  ['--code-a', '--sunken', 4.5], ['--code-b', '--sunken', 4.5], ['--code-c', '--sunken', 4.5], ['--code-d', '--sunken', 4.5],
];

test('text is readable in every theme, at every contrast setting', () => {
  for (const t of THEMES) {
    for (const c of [0, 50, 100]) {
      const v = themeVars(t, { ...DEFAULT_LOOK, contrast: c });
      for (const [fg, bg, min] of PAIRS) assert.ok(contrast(v[fg], v[bg]) >= min - 0.01, `${t.name} ${c}: ${fg} on ${bg} is ${contrast(v[fg], v[bg]).toFixed(2)}`);
    }
  }
});

test('even a careless theme of the user\'s own stays readable', () => {
  const colors = { bg: '#777777', side: '#ff0000', chat: '#777777', bubble: '#777777', reply: '#777777', line: '#777777', text: '#808080', accent: '#777777', accent2: '#777777' };
  const v = themeVars({ id: 'x', name: 'x', group: 'Yours', dark: false, colors }, DEFAULT_LOOK);
  assert.ok(contrast(v['--text'], v['--bg']) >= 4.5);
  assert.ok(contrast(v['--on-cinder'], v['--cinder']) >= 4.5);
});

test('the companion shows what the task is really doing', () => {
  const task = (state: Task['state'], doing?: Step['doing']) => ({ state, steps: doing ? [{ status: 'running', doing }] : [] } as unknown as Task);
  assert.equal(poseFor(undefined), 'idle');
  assert.equal(poseFor(task('THINKING')), 'thinking');
  assert.equal(poseFor(task('THINKING'), 'Here is'), 'writing');
  assert.equal(poseFor(task('THINKING'), 'Here:\n```lua\nprint('), 'coding');
  assert.equal(poseFor(task('THINKING'), 'Here:\n```lua\nprint()\n```\nDone'), 'writing');
  for (const d of ['searching', 'reading', 'coding', 'executing'] as const) assert.equal(poseFor(task('EXECUTING_TOOL', d)), d);
  assert.equal(poseFor(task('WAITING_RELAY')), 'waiting');
  assert.equal(poseFor(task('AWAITING_APPROVAL')), 'waiting');
  assert.equal(poseFor(task('COMPLETED')), 'idle');
});
