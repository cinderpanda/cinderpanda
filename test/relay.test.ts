import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCore } from './agreed.ts';
import { parseReply } from '../src/core/providers/relay.ts';
import type { CoreEvent, RelayRequest } from '../src/shared/types.ts';
import { McpConnection } from '../src/core/mcp/connection.ts';
import { RobloxStudio } from '../src/core/mcp/roblox.ts';
import { tempDir, fakeHost } from './helpers.ts';

const tools = [{ name: 'run_powershell', description: '', params: {} }];
const parse = (t: string, manual = false) => parseReply(t, 'ab2cd', tools, manual) as any;

test('tool blocks keep scripts exactly as written', () => {
  const script = `$a = "C:\\new\\t"\n@{n='x'} | % { $_ }\n\n@"\nhere\n"@`;
  const r = parse(`Checking that.\n\n\`\`\`\`text\n@tool run_powershell\n@arg reason\nLook\n@arg script\n${script}\n@end\n\`\`\`\`\n\n[cinderpanda:ab2cd:continue]`);
  assert.equal(r.toolCalls[0].args.script, script);
  assert.equal(r.text, 'Checking that.');
});

test('only a reply with the current code is accepted', () => {
  assert.match(parse('my password').reason, /No reply code/);
  assert.match(parse('old [cinderpanda:zzzzz:done]').reason, /older reply/);
  assert.equal(parse('Hi\n\\[cinderpanda:ab2cd:done\\]').text, 'Hi');
  assert.equal(parse('no code but pasted on purpose', true).text, 'no code but pasted on purpose');
});

test('contradictory or broken requests are never run', () => {
  const block = '@tool run_powershell\n@arg script\nGet-Date\n';
  for (const t of [`${block}[cinderpanda:ab2cd:continue]`, `${block}@end\n[cinderpanda:ab2cd:done]`, 'x [cinderpanda:ab2cd:continue]', '@tool format_disk\n@end\n[cinderpanda:ab2cd:continue]']) {
    const r = parse(t);
    assert.ok(r.malformed, t);
    assert.equal(r.toolCalls.length, 0);
  }
});

test('a relay task over several rounds is one message, and later rounds send only what is new', async () => {
  const events: CoreEvent[] = [];
  const core = createCore({ dataDir: tempDir(), promptsDir: 'prompts', appDir: tempDir(), host: fakeHost(), skillsDir: 'skills', emit: (e) => events.push(structuredClone(e)),
    roblox: new RobloxStudio({ enabled: () => true, installed: () => true, running: async () => true, joinMs: 0, connection: new McpConnection(process.execPath, ['test/fixtures/fake-studio.mjs', '1']) }) });
  const relay = async (n: number): Promise<RelayRequest> => {
    for (;;) {
      const all = events.filter((e) => e.type === 'relay');
      if (all.length >= n) return (all[n - 1] as any).relay;
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const { conversationId } = await core.api.send({ text: 'What PC is this?', provider: 'relay', model: 'deepseek' });
  const one = await relay(1);
  const first = (await core.api.relayPrompt({ taskId: one.taskId })).text;
  assert.ok(one.fresh && first.includes('You are Cinderpanda') && first.includes('@tool') && first.includes('What PC is this?') && first.includes(one.code));
  assert.equal((await core.api.relayReply({ taskId: one.taskId, text: first, manual: false })).accepted, false, 'our own message is not a reply');

  const reply = `@tool get_system_info\n@end\n[cinderpanda:${one.code}:continue]`;
  assert.ok((await core.api.relayReply({ taskId: one.taskId, text: reply, manual: false })).accepted);
  assert.equal((await core.api.relayReply({ taskId: one.taskId, text: reply, manual: false })).accepted, false, 'the same reply cannot run twice');

  const two = await relay(2);
  const second = (await core.api.relayPrompt({ taskId: two.taskId })).text;
  assert.ok(!two.fresh && second.includes('Result of get_system_info') && second.includes('CPU') && !second.includes('You are Cinderpanda') && two.code !== one.code);
  assert.ok((await core.api.relayPrompt({ taskId: two.taskId, fresh: true })).text.includes('You are Cinderpanda'));
  await core.api.relayReply({ taskId: two.taskId, text: `A nice one.\n\n[cinderpanda:${two.code}:done]`, manual: false });
  await new Promise((r) => setTimeout(r, 50));
  const messages = await core.api.messages({ conversationId });
  assert.equal(messages.length, 2);
  assert.equal(messages[1].content, 'A nice one.');
  assert.equal(messages[1].task!.state, 'COMPLETED');
  assert.equal((await core.api.conversations({ query: 'nice one' })).length, 1);
  assert.equal((await core.api.conversations({ query: '100%' })).length, 0);
  const file = await core.api.exportMarkdown({ conversationId });
  assert.ok(file.text.includes('A nice one.') && file.text.includes('Checking system information') && !/[?:"]/.test(file.name));
  await core.api.rename({ conversationId, title: 'My PC' });
  assert.equal((await core.api.conversations({}))[0].title, 'My PC');
  await core.api.remove({ conversationId });
  assert.equal((await core.api.messages({ conversationId })).length, 0);

  // Roblox comes up in the second message: the website gets the skill and the new tools, not everything again
  const before = events.filter((e) => e.type === 'relay').length;
  const chat = await core.api.send({ text: 'Hello', provider: 'relay', model: 'deepseek' });
  const a = await relay(before + 1);
  assert.ok(!(await core.api.relayPrompt({ taskId: a.taskId })).text.includes('roblox_script_read'));
  await core.api.relayReply({ taskId: a.taskId, text: `Hi.\n[cinderpanda:${a.code}:done]`, manual: false });
  await new Promise((r) => setTimeout(r, 50));
  await core.api.send({ conversationId: chat.conversationId, text: 'Read my Roblox script', provider: 'relay', model: 'deepseek' });
  const b = await relay(before + 2);
  const added = (await core.api.relayPrompt({ taskId: b.taskId })).text;
  assert.ok(added.includes('roblox_script_read') && added.includes('# Skill: roblox-studio') && !added.includes('You are Cinderpanda') && !added.includes('run_powershell('));
  await core.api.relayReply({ taskId: b.taskId, text: `@tool roblox_script_read\n@arg target_file\ngame.Main\n@end\n[cinderpanda:${b.code}:continue]`, manual: false });
  const c = await relay(before + 3);
  assert.match((await core.api.relayPrompt({ taskId: c.taskId })).text, /script_read .*game\.Main/);
  await core.close();
});
