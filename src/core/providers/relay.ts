// Relay mode: the user carries messages between Cinderpanda and an AI website by hand.
//
// Cinderpanda never touches the site. It prepares a message, the user pastes and sends it, then uses
// the site's own copy button. Each message has a one-time code that the reply must repeat, so
// other things the user copies are never mistaken for a reply.
import { randomInt } from 'node:crypto';
import type { ImageRef, ProviderStatus, RelayRequest } from '../../shared/types.ts';
import { clip } from '../context.ts';
import type { ToolSpec } from '../tools/types.ts';
import { skillText, type ModelMessage, type Provider, type ToolCall, type TurnHooks, type TurnRequest, type TurnResult } from './types.ts';

export interface RelaySite { id: string; name: string; url: string }

export const RELAY_SITES: RelaySite[] = [
  { id: 'deepseek', name: 'DeepSeek', url: 'https://chat.deepseek.com/' },
  { id: 'qwen', name: 'Qwen', url: 'https://chat.qwen.ai/' },
  { id: 'kimi', name: 'Kimi', url: 'https://www.kimi.com/' },
  { id: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/app' },
  { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/' },
  { id: 'claude', name: 'Claude', url: 'https://claude.ai/new' },
];

const END = '=== end of message from Cinderpanda ===';
const RESULT_CHARS = 8_000;

interface Pending { code: string; req: TurnRequest; fresh: boolean; site: RelaySite; resolve(r: TurnResult): void; hooks: TurnHooks }
interface Test { code: string; site: RelaySite; done(reply: string): void }

export class RelayProvider implements Provider {
  id = 'relay';
  kind = 'relay' as const;
  picturesByHand = true;
  private protocol: string;
  private pending = new Map<string, Pending>(); // task id -> message waiting for a reply
  private tests = new Map<string, Test>();
  // What each site chat has already been sent, so later rounds only carry what is new.
  private threads = new Map<string, Thread>();

  constructor(protocol: string) { this.protocol = protocol; }

  // The website's chat went another way than this one now does, so the next message needs a new chat there.
  forget(conversationId: string) { for (const key of this.threads.keys()) if (key.startsWith(`${conversationId}:`)) this.threads.delete(key); }

  contextChars() { return 60_000; }
  // Tools are requested as text, so any site's model can use them.
  capsOf() { return { tools: true, thinking: false, vision: false }; }

  async status(): Promise<ProviderStatus> {
    return {
      id: this.id, label: 'Websites', kind: this.kind, ready: true, installed: true, detail: 'You paste and copy each round. Uses your own accounts.',
      models: RELAY_SITES.map((s) => ({ id: s.id, label: s.name, caps: this.capsOf() })),
    };
  }

  turn(req: TurnRequest, hooks: TurnHooks): Promise<TurnResult> {
    const site = RELAY_SITES.find((s) => s.id === req.model);
    if (!site) throw new Error(`Unknown site: ${req.model}`);
    const key = `${req.conversationId}:${site.id}`;
    const code = newCode();
    return new Promise<TurnResult>((resolve, reject) => {
      const onAbort = () => { this.pending.delete(req.taskId); reject(new Error('Cancelled')); };
      hooks.signal.addEventListener('abort', onAbort, { once: true });
      const p: Pending = {
        code, req, hooks, site, fresh: !this.threads.has(key),
        resolve: (r) => {
          hooks.signal.removeEventListener('abort', onAbort);
          this.pending.delete(req.taskId);
          const t = this.threads.get(key);
          this.threads.set(key, {
            seq: req.messages.at(-1)?.seq ?? 0,
            tools: new Set([...(t?.tools ?? []), ...req.tools.map((x) => x.name)]), skills: new Set([...(t?.skills ?? []), ...req.skills.map((x) => x.name)]),
          });
          resolve(r);
        },
      };
      this.pending.set(req.taskId, p);
      this.announce(p);
    });
  }

  private announce(p: Pending) {
    p.hooks.onRelay({
      taskId: p.req.taskId, conversationId: p.req.conversationId, code: p.code, siteId: p.site.id, siteName: p.site.name,
      url: p.site.url, fresh: p.fresh, round: p.req.round, size: this.compose(p).length, images: this.images(p),
    });
  }

  // The text to paste. `fresh` forces the full version, for when the site's chat was lost.
  prompt(taskId: string, fresh?: boolean): { text: string; url: string } {
    const test = this.tests.get(taskId);
    if (test) return { text: testMessage(test), url: test.site.url };
    const p = this.pending.get(taskId);
    if (!p) throw new Error('This message is no longer needed.');
    if (fresh) p.fresh = true;
    return { text: this.compose(p), url: p.site.url };
  }

  // Tries a website out for the setup guide: one short message there and back, like in a real chat.
  test(siteId: string, taskId: string, done: (reply: string) => void): Omit<RelayRequest, 'stepId'> {
    const site = RELAY_SITES.find((s) => s.id === siteId);
    if (!site) throw new Error(`Unknown site: ${siteId}`);
    const test = { code: newCode(), site, done };
    this.tests.set(taskId, test);
    return { taskId, conversationId: '', code: test.code, siteId, siteName: site.name, url: site.url, fresh: true, round: 1, size: testMessage(test).length, images: [] };
  }
  stopTest(taskId: string) { return this.tests.delete(taskId); }

  // What this message has to carry: everything in a new chat, otherwise only what is new.
  private part({ req, fresh, site }: Pending) {
    if (fresh) return req.messages;
    const since = this.threads.get(`${req.conversationId}:${site.id}`)?.seq ?? 0;
    const list = req.messages.filter((m) => m.seq > since);
    // The first assistant entry after the last round is this chat's own reply.
    return list[0]?.entry.role === 'assistant' ? list.slice(1) : list;
  }
  private images(p: Pending): ImageRef[] { return this.part(p).flatMap((m) => (m.entry.role === 'assistant' ? [] : m.entry.images ?? [])).slice(-3); }

  private compose(p: Pending): string { return composeRelay(p.req, this.part(p), p.code, this.protocol, p.fresh ? undefined : this.threads.get(`${p.req.conversationId}:${p.site.id}`) ?? { tools: new Set(), skills: new Set() }); }

  reply(taskId: string, raw: string, manual: boolean): { accepted: boolean; reason?: string } {
    const test = this.tests.get(taskId);
    if (test) {
      const got = parseReply(raw, test.code, [], false);
      if ('reason' in got) return { accepted: false, reason: got.reason };
      this.tests.delete(taskId);
      test.done(got.text);
      return { accepted: true };
    }
    const p = this.pending.get(taskId);
    if (!p) return { accepted: false, reason: 'Cinderpanda is not waiting for a reply here.' };
    const result = parseReply(raw, p.code, p.req.tools, manual);
    if ('reason' in result) return { accepted: false, reason: result.reason };
    p.resolve(result);
    return { accepted: true };
  }
}

// One message with everything a website's AI needs to work with Cinderpanda's tools. known: what it was
// told about before. Without it, it is told everything.
export function composeRelay(req: TurnRequest, part: TurnRequest['messages'], code: string, protocol: string, known?: { tools: Set<string>; skills: Set<string> }): string {
  const body = part.map((m) => write(m.entry)).join('\n\n');
  const reminder = `Reply code: ${code}. Finish your reply with a line that says [cinderpanda:CODE:done] or [cinderpanda:CODE:continue], with CODE replaced by the reply code.`;
  if (!known) {
    return [req.system, ...req.skills.map(skillText), protocol.replace('{{tools}}', () => req.tools.map(describe).join('\n\n')), '# Conversation', body, reminder, END].filter(Boolean).join('\n\n');
  }
  // Skills and tools that joined since the last round.
  const skills = req.skills.filter((s) => !known.skills.has(s.name)).map(skillText);
  const tools = req.tools.filter((t) => !known.tools.has(t.name)).map(describe);
  return [body, ...skills, ...(tools.length ? ['# New tools you can use from now on', ...tools] : []), reminder, END].join('\n\n');
}

export const newCode = () => Array.from({ length: 5 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[randomInt(31)]).join('');
const testMessage = (t: Test) => `This is a connection test from Cinderpanda, an app on my PC. Please reply with two lines and nothing else.\n\nLine 1: Hello from ${t.site.name}\nLine 2: [cinderpanda:CODE:done], with CODE replaced by ${t.code}\n\n${END}`;

interface Thread { seq: number; tools: Set<string>; skills: Set<string> }

function write(m: ModelMessage): string {
  if (m.role === 'user') return `## User\n${m.content}`;
  if (m.role === 'tool') return `## Result of ${m.name}\n${clip(m.content, RESULT_CHARS)}`;
  const calls = (m.toolCalls ?? []).map((c) => `(used ${c.name}: ${clip(JSON.stringify(c.args), 600)})`).join('\n');
  return `## Cinderpanda (earlier reply)\n${[m.content, calls].filter(Boolean).join('\n')}`;
}

function describe(t: ToolSpec): string {
  const args = Object.entries(t.params).map(([n, p]) => `  ${n} (${p.type}${p.required ? ', required' : ''}${p.schema ? ', written as JSON' : ''}): ${p.description}${p.schema ? `\n    Shape: ${clip(JSON.stringify({ ...p.schema, description: undefined }), 1200)}` : ''}`);
  return [`${t.name}: ${t.description}`, ...args].join('\n');
}

const MARKER = /\\?\[\s*cinderpanda:([a-z0-9]{5}):(done|continue)\s*\\?\]/gi;

export function parseReply(raw: string, code: string, tools: ToolSpec[], manual: boolean): TurnResult | { reason: string } {
  let text = raw.replace(/\r\n?/g, '\n');
  // Someone may copy the whole page, including the message Cinderpanda wrote.
  const echo = text.lastIndexOf(END);
  if (echo >= 0) text = text.slice(echo + END.length);

  const markers = [...text.matchAll(MARKER)];
  const mark = markers.filter((m) => m[1].toLowerCase() === code).at(-1);
  if (!mark) {
    if (markers.length) return { reason: 'That is an older reply. Copy the newest one.' };
    if (!manual) return { reason: 'No reply code found.' };
    if (!text.trim()) return { reason: 'There is no reply in that text.' };
  } else text = text.slice(0, mark.index);

  const { calls, rest, problem } = parseCalls(text, tools);
  const wantsMore = mark ? mark[2].toLowerCase() === 'continue' : calls.length > 0 || !!problem;
  const clean = rest.replace(/\n{3,}/g, '\n\n').trim();
  if (problem) return { text: clean, toolCalls: [], finish: 'stop', malformed: problem };
  if (wantsMore && !calls.length) return { text: clean, toolCalls: [], finish: 'stop', malformed: 'It ended with "continue" but had no complete @tool block.' };
  if (!wantsMore && calls.length) return { text: clean, toolCalls: [], finish: 'stop', malformed: 'It ended with "done" but also had a @tool block. Use "continue" to run tools.' };
  return { text: clean, toolCalls: calls, finish: 'stop' };
}

// Reads blocks of this form. Values are raw text, so scripts need no escaping:
//   @tool run_powershell
//   @arg script
//   Get-Date
//   @end
function parseCalls(text: string, tools: ToolSpec[]): { calls: ToolCall[]; rest: string; problem?: string } {
  const known = new Set(tools.map((t) => t.name));
  const calls: ToolCall[] = [];
  const rest: string[] = [];
  let call: ToolCall | undefined;
  let arg: string | undefined;
  let value: string[] = [];
  const closeArg = () => { if (call && arg) call.args[arg] = value.join('\n').replace(/^\n+|\s+$/g, ''); arg = undefined; value = []; };

  for (const line of text.split('\n')) {
    const start = /^\s*@tool\s+([\w-]+)\s*$/.exec(line);
    if (!call) {
      if (start && known.has(start[1])) call = { id: '', name: start[1], args: {} };
      else if (start) return { calls, rest: rest.join('\n'), problem: `There is no tool called "${start[1]}".` };
      else rest.push(line);
      continue;
    }
    const a = /^\s*@arg\s+(\w+)\s*(?::\s*(.*))?$/.exec(line);
    if (/^\s*@end\s*$/.test(line)) { closeArg(); calls.push(call); call = undefined; }
    else if (a) { closeArg(); arg = a[1]; if (a[2]) value.push(a[2]); }
    else if (arg) value.push(line);
    else if (line.trim()) return { calls, rest: rest.join('\n'), problem: `Expected "@arg name" or "@end" but found "${line.trim().slice(0, 60)}".` };
  }
  if (call) return { calls, rest: rest.join('\n'), problem: `The ${call.name} block has no "@end" line.` };
  // Remove the code fences that were wrapped around the blocks.
  const cleaned = calls.length ? rest.join('\n').replace(/^[ \t]*(`{3,}|~{3,})[^\n`]*\n(?:\s*\n)*[ \t]*\1[ \t]*$/gm, '') : rest.join('\n');
  return { calls, rest: cleaned };
}
