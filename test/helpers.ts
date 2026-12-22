import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gloss } from '../src/core/gloss.ts';
import type { Host } from '../src/core/host.ts';
import { Guard } from '../src/core/guard/guard.ts';
import type { Operation } from '../src/core/guard/guard.ts';
import { Store } from '../src/core/store.ts';
import type { Provider, TurnHooks, TurnRequest, TurnResult } from '../src/core/providers/types.ts';
import type { Tool } from '../src/core/tools/types.ts';
import type { Depth } from '../src/shared/thinking.ts';
import type { Permissions } from '../src/shared/permissions.ts';
import type { Approval, CoreEvent } from '../src/shared/types.ts';

export const tempDir = () => mkdtempSync(join(tmpdir(), 'cinderpanda-test-'));
type Reply = Partial<TurnResult> | ((req: TurnRequest, hooks: TurnHooks) => Promise<Partial<TurnResult>> | Partial<TurnResult>);
export const call = (name: string, args: Record<string, unknown> = {}) => ({ id: 'same-id-every-time', name, args });

// A model that follows a script, so every path through the loop can be tested exactly.
export function setup(replies: Reply[], tools: Tool[] = [], onApproval?: (a: Approval, g: Gloss) => void, store = new Store(':memory:'), extra: Provider[] = [], permissions: Partial<Permissions> = {}, over?: Partial<Provider>) {
  store.savePermissions(permissions);
  const guard = new Guard(() => store.getPermissions(), { dataDir: 'C:\\cinderpanda-data', appDir: 'C:\\cinderpanda-app' });
  const events: CoreEvent[] = [];
  const requests: TurnRequest[] = [];
  const provider: Provider = {
    id: 'fake', kind: 'local', capsOf: () => ({ tools: true, thinking: false, vision: false }), contextChars: () => 30_000,
    status: async () => ({ id: 'fake', label: 'Fake', kind: 'local', ready: true, installed: true, detail: '', models: [] }),
    async turn(req, hooks) {
      requests.push(structuredClone(req.messages) && { ...req, tools: [], messages: structuredClone(req.messages) });
      const next = replies.shift();
      if (!next) throw new Error('script ran out of replies');
      const r = typeof next === 'function' ? await next(req, hooks) : next;
      return { text: '', toolCalls: [], finish: 'stop', ...r };
    },
  };
  if (over) Object.assign(provider, over);
  const gloss: Gloss = new Gloss({
    store, guard, trust: (script, reason) => { store.savePermissions({ trusted: [...store.getPermissions().trusted, { script, reason, at: 1 }] }); },
    forget() {}, pictures: async (entries) => ({ entries, seen: [], read: [] }),
    providers: new Map([['fake', provider], ...extra.map((p) => [p.id, p] as const)]), toolset: async () => ({ tools, skills: [], notes: [] }), systemPrompt: (_p, _m, notes) => ['system', ...notes].join('\n'), modelName: (t) => t.model, limits: () => store.getSettings().limits,
    emit(e) { events.push(structuredClone(e)); if (e.type === 'approval') setImmediate(() => onApproval?.(e.approval, gloss)); },
  });
  if (!store.getConversation('c')) store.createConversation({ id: 'c', title: 't', provider: 'fake', model: 'm', updatedAt: 1 });
  return {
    gloss, store, guard, events, requests,
    ask: (text = 'hello', depth?: Depth) => gloss.start('c', { text, depth }, 'fake', 'm'),
    last: () => store.getMessages('c').at(-1)!,
  };
}

export const show = { note: '', preview: 'preview', previewKind: 'text' as const };
// A tool with any operations, to see what the guard makes of them.
export function tool(name: string, run: (signal: AbortSignal) => Promise<string> | string, ask: boolean | Operation[] = false): Tool {
  const ops: Operation[] = Array.isArray(ask) ? ask : ask ? [{ op: 'roblox.edit', risk: 'moderate' }] : [{ op: 'system.read' }];
  return {
    name, kind: 'system', doing: 'reading', description: name, params: { n: { type: 'integer', description: 'n' } },
    plan: () => ({ title: name, ops, show, grant: { key: name, label: 'allow', covers: (s: Set<string>) => s.has(name) }, run: async (signal) => run(signal) }),
  };
}
export const textOf = (r: string | { text: string }) => (typeof r === 'string' ? r : r.text);
// Stands in for the app's main process.
export const fakeHost = (over: Partial<Host> = {}): Host => ({ browser: async () => { throw new Error('No browser here'); }, readClipboard: async () => '', writeClipboard: async () => {}, key: async () => { throw new Error('No keys here'); }, ...over });
