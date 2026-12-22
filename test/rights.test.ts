// The Roblox Studio permissions: what the settings page says is what the guard does, choices from
// before a permission was split still hold, and nothing risky is allowed without its warning.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCore } from './agreed.ts';
import { Guard } from '../src/core/guard/guard.ts';
import { McpConnection } from '../src/core/mcp/connection.ts';
import { RobloxStudio } from '../src/core/mcp/roblox.ts';
import { DEFAULT_PERMISSIONS, infoOf, OPS, ruleOf, standing, type Mode, type Op, type Permissions, type Rule } from '../src/shared/permissions.ts';
import { fakeHost, tempDir } from './helpers.ts';

const guardOf = (p: Partial<Permissions>) => new Guard(() => ({ ...DEFAULT_PERMISSIONS, ...p }), { dataDir: 'C:\\cinderpanda-data', appDir: 'C:\\cinderpanda-app' });
const ROBLOX = (Object.keys(OPS) as Op[]).filter((op) => op.startsWith('roblox.'));

async function studio() {
  const s = new RobloxStudio({ enabled: () => true, installed: () => true, running: async () => true, joinMs: 0, connection: new McpConnection(process.execPath, ['test/fixtures/fake-studio.mjs', '1']) });
  const status = await s.status();
  const tools = s.tools(status);
  const plan = async (n: string, a = {}) => tools.find((t) => t.name === `roblox_${n}`)!.plan(a);
  return { s, status, plan, ops: async (n: string, a = {}) => (await plan(n, a)).ops };
}

test('the page shows for every permission what the guard really does', async () => {
  const { s, status, plan, ops } = await studio();
  await (await plan('search_asset', { query: 'orange' })).run(new AbortController().signal, () => {}); // so the number below is a known one
  // One ordinary request for each permission. Deleting comes with building, which has its own rule.
  const plans: Record<string, Awaited<ReturnType<typeof ops>>> = {
    'roblox.read': await ops('screen_capture'), 'roblox.edit': await ops('write_script', { path: 'ServerScriptService.A', source: 'print(1)' }), 'roblox.play': await ops('start_stop_play', { is_start: true }),
    'roblox.build': await ops('execute_luau', { code: 'print(1)' }), 'roblox.delete': (await ops('execute_luau', { code: 'workspace.Door:Destroy()' })).filter((o) => o.op === 'roblox.delete'),
    'roblox.insert': await ops('insert_asset', { assetId: '22' }), 'roblox.generate': await ops('generate_mesh', { textPrompt: 'x' }), 'roblox.save': await ops('save_place'),
    'roblox.upload': await ops('upload_image'), 'roblox.place': await ops('close_place'), 'roblox.run': await ops('brand_new_tool'),
  };
  assert.deepEqual(Object.keys(plans).sort(), [...ROBLOX].sort(), 'every permission is tried');
  for (const op of ROBLOX) {
    assert.deepEqual([...new Set(plans[op]!.map((o) => o.op))], [op]);
    for (const mode of ['ask', 'auto', 'restricted'] as Mode[]) for (const rule of ['mode', 'allow', 'ask', 'off'] as Rule[]) {
      if (rule === 'allow' && infoOf(op).always) continue;
      const p = { mode, rules: { [op]: rule } };
      const shown = standing(p, op);
      const done = guardOf(p).check(plans[op]!).decision;
      assert.equal(done, shown === 'never' ? 'block' : shown === 'asks' ? 'ask' : 'allow', `${op}, ${mode}, ${rule}`);
    }
  }
  const tool = (n: string) => status.tools.find((t) => t.name === n)!;
  assert.deepEqual([tool('upload_image').op, tool('upload_image').asks, tool('save_place').op, tool('execute_luau').op, tool('brand_new_tool').op], ['roblox.upload', true, 'roblox.save', 'roblox.build', 'roblox.run']);
  await s.close();
});

test('code counts for everything it does', async () => {
  const { s, ops } = await studio();
  const both = await ops('execute_luau', { code: 'workspace.Main.Source = "x"\nworkspace.Door:Destroy()' });
  assert.equal(guardOf({ rules: { 'roblox.delete': 'off' } }).check(both).decision, 'block', 'rewriting a script does not hide the deleting');
  assert.equal(guardOf({ rules: { 'roblox.edit': 'off' } }).check(both).decision, 'block');
  assert.equal(guardOf({ rules: { 'roblox.edit': 'allow' } }).check(both).decision, 'ask', 'allowing one part does not allow the other');
  assert.equal(guardOf({ rules: { 'roblox.edit': 'allow', 'roblox.delete': 'allow' } }).check(both).decision, 'allow');
  const hidden = await ops('execute_luau', { code: 'loadstring(x)()\nworkspace.Door:Destroy()' });
  assert.equal(guardOf({ rules: { 'roblox.delete': 'allow', 'roblox.build': 'allow' } }).check(hidden).decision, 'ask', 'what can\'t be checked always asks');
  assert.equal(guardOf({ rules: { 'roblox.delete': 'off' } }).check(hidden).decision, 'block');
  assert.equal(guardOf({ rules: { 'roblox.build': 'off' } }).check(hidden).decision, 'block');
  await s.close();
});

test('choices from before the split: "never" and "ask" still count, "allow" is not passed on', () => {
  const parts: Op[] = ['roblox.build', 'roblox.delete', 'roblox.insert', 'roblox.generate', 'roblox.save', 'roblox.upload', 'roblox.place'];
  assert.deepEqual(parts.map((op) => ruleOf({ 'roblox.run': 'off' }, op)), parts.map(() => 'off'));
  assert.deepEqual(parts.map((op) => ruleOf({ 'roblox.build': 'ask' }, op)), ['ask', 'ask', 'ask', 'ask', 'ask', 'mode', 'mode']);
  assert.deepEqual(parts.map((op) => ruleOf({ 'roblox.build': 'allow' }, op)), ['allow', ...parts.slice(1).map(() => 'mode')]);
  assert.equal(ruleOf({ 'roblox.build': 'off', 'roblox.save': 'ask' }, 'roblox.save'), 'ask', 'the user\'s newer choice wins');
});

test('the core refuses a risky permission without its warning, and one change never moves another', async () => {
  const core = createCore({ dataDir: tempDir(), promptsDir: 'prompts', skillsDir: 'skills', appDir: join(tempDir(), 'app'), host: fakeHost(), emit: () => {} });
  const rules = async () => (await core.api.bootstrap()).permissions.rules;
  const risky = ROBLOX.filter((op) => infoOf(op).danger);
  assert.deepEqual(risky, ['roblox.edit', 'roblox.build', 'roblox.delete', 'roblox.insert', 'roblox.generate', 'roblox.save']);
  for (const op of risky) await assert.rejects(async () => core.api.savePermissions({ rules: { [op]: 'allow' } }), /Read and accept the warning first/, op);
  await assert.rejects(async () => core.api.savePermissions({ rules: { 'roblox.delete': 'allow', 'roblox.save': 'allow' }, accepted: ['roblox.save'] }), /Delete things in the place/, 'each one needs its own yes');
  assert.ok(!Object.values(await rules()).includes('allow'), 'nothing was saved');
  await core.api.savePermissions({ rules: { 'roblox.save': 'allow' }, accepted: ['roblox.save'] });
  await core.api.savePermissions({ rules: { ...await rules(), 'roblox.play': 'ask' } });
  assert.equal((await rules())['roblox.save'], 'allow', 'what was accepted stays');
  await core.api.savePermissions({ rules: { ...await rules(), 'roblox.save': 'ask' } });
  await assert.rejects(async () => core.api.savePermissions({ rules: { ...await rules(), 'roblox.save': 'allow' } }), /warning/, 'switched on again, it is asked again');

  await core.api.savePermissions({ rules: { ...await rules(), 'roblox.run': 'off' } });
  assert.equal(ruleOf(await rules(), 'roblox.build'), 'mode', 'switching off one does not switch off others');
  for (const op of ['roblox.run', 'roblox.upload', 'roblox.place'] as Op[]) { await core.api.savePermissions({ rules: { ...await rules(), [op]: 'allow' } }); assert.notEqual((await rules())[op], 'allow', `${op} can never be allowed in general`); }
  await core.close();
});
