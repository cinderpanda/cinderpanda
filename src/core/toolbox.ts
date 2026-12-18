// Decides which tools and skills a model gets in each round of a task.
//
// A model gets Ember's own tools, plus the tools of a connection once a skill for it is active.
// Large connections start with a small core set; find_tools adds the rest on request, because long
// tool lists make small models worse at choosing.
import type { ConnectionStatus } from '../shared/types.ts';
import { atLeast, type Depth } from '../shared/thinking.ts';
import type { BrowserContext } from './tools/browser.ts';
import { browserTools } from './tools/browser.ts';
import type { RobloxStudio } from './mcp/roblox.ts';
import type { ModelMessage } from './providers/types.ts';
import type { Skill, Skills } from './skills.ts';
import { ToolError, type Tool } from './tools/types.ts';

const INTERNAL = { ops: [], show: { note: '', preview: '', previewKind: 'text' as const } };

export interface Toolset { tools: Tool[]; skills: Skill[]; notes: string[] }

export class Toolbox {
  private found = new Map<string, Set<string>>(); // conversation id -> tools added with find_tools
  private base: Tool[];
  private skills: Skills;
  private roblox: RobloxStudio;
  private browser?: Omit<BrowserContext, 'conversationId' | 'said' | 'seen' | 'sight' | 'maySend' | 'describe'> & { maySend(): BrowserContext['maySend']; describer(): Promise<BrowserContext['describe']> };
  private seen = new Map<string, Set<string>>(); // conversation id -> addresses found on pages
  constructor(base: Tool[], skills: Skills, roblox: RobloxStudio, browser?: Toolbox['browser']) { this.base = base; this.skills = skills; this.roblox = roblox; this.browser = browser; }

  async for(conversationId: string, messages: ModelMessage[], depth: Depth = 'medium', sight: BrowserContext['sight'] = 'text'): Promise<Toolset> {
    const all = this.skills.usable();
    const active = this.skills.active(messages);
    // The two highest modes can look things up without having to ask for the browser first.
    const web = all.find((s) => s.connection === 'browser');
    if (web && this.browser && atLeast(depth, 'ultra') && !active.some((s) => s.name === web.name)) active.push(web);
    const tools = [...this.base];
    const notes: string[] = [];
    const rest = all.filter((s) => !active.some((a) => a.name === s.name));
    if (rest.length) {
      notes.push(`Skills you can load with use_skill: ${rest.map((s) => `${s.name} (${s.description})`).join('; ')}`);
      tools.push(useSkill(all));
    }
    if (active.some((s) => s.connection === 'roblox-studio')) {
      const status = await this.roblox.status();
      notes.push(`Connections: ${describe(status)}`);
      const remote = this.roblox.tools(status);
      const added = this.found.get(conversationId);
      tools.push(...remote.filter((t) => t.core || added?.has(t.name)));
      const hidden = remote.filter((t) => !t.core && !added?.has(t.name));
      if (hidden.length) tools.push(this.findTools(conversationId, hidden));
    }
    if (this.browser && active.some((s) => s.connection === 'browser')) {
      const seen = this.seen.get(conversationId) ?? new Set<string>();
      this.seen.set(conversationId, seen);
      const said = messages.filter((m) => m.role === 'user' && !m.content.startsWith('[Automatic note')).map((m) => m.content).join('\n');
      tools.push(...browserTools({ ...this.browser, conversationId, said, seen, sight, maySend: this.browser.maySend(), describe: sight === 'here' ? undefined : await this.browser.describer() }));
    }
    return { tools, skills: active, notes };
  }

  private findTools(conversationId: string, hidden: Tool[]): Tool {
    return {
      name: 'find_tools', kind: 'skill', doing: 'searching', internal: true,
      description: `Find and add more Roblox Studio tools. There are ${hidden.length} more, for meshes, textures, materials, avatars, the Creator Store, player input and web pages. They can be used from your next message on.`,
      params: { query: { type: 'string', required: true, description: 'What you want to do, in a few words' } },
      plan: ({ query }) => ({
        title: `Looking for tools: ${query}`.slice(0, 120), ...INTERNAL,
        run: async () => {
          const words = String(query).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
          const hits = hidden.map((t) => ({ t, score: words.filter((w) => `${t.name} ${t.description}`.toLowerCase().includes(w)).length + words.filter((w) => t.name.includes(w)).length }))
            .filter((h) => h.score).sort((a, b) => b.score - a.score).slice(0, 5).map((h) => h.t);
          if (!hits.length) return `Nothing matches. All of them: ${hidden.map((t) => t.name).join(', ')}`;
          const set = this.found.get(conversationId) ?? new Set<string>();
          for (const t of hits) set.add(t.name);
          this.found.set(conversationId, set);
          return `Added:\n${hits.map((t) => `${t.name}: ${t.description.split('\n')[0].slice(0, 160)}`).join('\n')}`;
        },
      }),
    };
  }
}

function describe(s: ConnectionStatus): string {
  const missing = s.checks.find((c) => !c.ok);
  const places = s.places.length > 1 ? ` Windows: ${s.places.map((p) => p.name).join(', ')}.` : '';
  return `Roblox Studio is ${s.state === 'connected' ? 'connected' : 'NOT connected'}. ${s.detail}${places}${missing?.help ? ` To fix it: ${missing.help}` : ''}`;
}

function useSkill(all: Skill[]): Tool {
  return {
    name: 'use_skill', kind: 'skill', doing: 'reading', internal: true, description: 'Load the instructions of a skill, and the tools of its connection if it has one.',
    params: { name: { type: 'string', required: true, description: `One of: ${all.map((s) => s.name).join(', ')}` } },
    plan({ name }) {
      const skill = all.find((s) => s.name === name);
      if (!skill) throw new ToolError(`There is no skill called "${name}". Available: ${all.map((s) => s.name).join(', ')}.`);
      return { title: `Using the ${skill.name} skill`, ...INTERNAL, run: async () => `Loaded ${skill.name}. Its instructions and tools are available from your next message on.` };
    },
  };
}
