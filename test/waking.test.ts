import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Provider } from '../src/core/providers/types.ts';
import { Waking, type Presence } from '../src/core/waking.ts';

test('each state of a model has its own words, and a model on the internet is never loaded', () => {
  const w = new Waking();
  const say = (kind: Provider['kind'], presence: Presence, waited = 0) => w.title({ kind, target: `${kind}/m`, name: 'M', presence, waited });
  assert.equal(say('local', 'away'), 'Starting the local model');
  assert.equal(say('local', 'ready'), undefined, 'in memory, so there is nothing to say');
  assert.equal(say('local', 'ready', 9000), 'The model is reading the request');
  assert.equal(say('local', 'off', 9000), undefined);
  w.answered('local/m');
  assert.equal(say('local', 'away'), 'Waking up the model');
  w.failed('local/m');
  assert.equal(say('local', 'away'), 'Starting the model again after it stopped');
  assert.equal(say('cloud', undefined), undefined);
  assert.equal(say('cloud', undefined, 9000), 'Connecting to M');
  w.answered('cloud/m');
  assert.equal(say('cloud', undefined, 9000), 'Waiting for M');
  w.failed('cloud/m');
  assert.equal(say('cloud', undefined), 'Reconnecting to M');
  for (const p of ['away', 'ready', 'off', undefined] as Presence[]) assert.ok(!/local|loading|waking|starting/i.test(say('cloud', p, 99_000) ?? ''));
  assert.equal(say('relay', undefined, 99_000), undefined);
});

test('the title follows the model while it wakes up, and stops with its first word', async () => {
  let there: Presence = 'away';
  const said: (string | undefined)[] = [];
  const stop = new Waking().watch({ provider: { kind: 'local', presence: async () => there } as unknown as Provider, model: 'm', target: 'l/m', name: 'M', tell: (t) => said.push(t) }, 10);
  await new Promise((r) => setTimeout(r, 60));
  there = 'ready';
  await new Promise((r) => setTimeout(r, 60));
  stop();
  there = 'away';
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(said, ['Starting the local model', undefined]);
});
