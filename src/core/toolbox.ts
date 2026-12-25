// Decides which tools and skills a model gets in each round of a task.
//
// A model gets Cinderpanda's own tools, plus the tools of a connection once a skill for it is active.
// Large connections start with a small core set; find_tools adds the rest on request, because long
// tool lists make small models worse at choosing.
import type { ConnectionStatus, ImageRef } from '../shared/types.ts';
import { atLeast, type Depth } from '../shared/thinking.ts';
import { ownWords } from './attached.ts';
import type { BrowserContext } from './tools/browser.ts';
import { browserTools } from './tools/browser.ts';
import type { RobloxStudio } from './mcp/roblox.ts';
import type { ModelMessage } from './providers/types.ts';
import type { Skill, Skills } from './skills.ts';
import { ToolError, type Tool, type ToolSpec } from './tools/types.ts';

// What a small model gets to read about a tool: the first sentences are the ones that matter.
const brief = (t: string, max: number) => { if (t.length <= max) return t; const cut = t.slice(0, max); const at = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n')); return at > max * 0.4 ? cut.slice(0, at + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`; };
export function slim(t: ToolSpec, lean: boolean): ToolSpec {
  const short = (x: unknown): unknown => (Array.isArray(x) ? x.map(short) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'description' && typeof v === 'string' ? brief(v, 110) : short(v)])) : x);
  return { name: t.name, description: lean ? brief(t.description, 260) : t.description, params: lean ? short(t.params) as ToolSpec['params'] : t.params };
}

const INSIDE = /^(game\.)?(Workspace|ReplicatedFirst|ReplicatedStorage|ServerScriptService|ServerStorage|StarterGui|StarterPack|StarterPlayer)([.\\/]|$)/i;
const PC = new Set(['search_files', 'list_directory', 'read_file', 'edit_file', 'write_file', 'run_powershell', 'change_document', 'summarize_document']);
const FILES = /\b(files?|folders?|desktop|downloads?|documents?|powershell|pc|computer|disk|datei|ordner|rechner|fichiers?|dossier|bureau|ordinateur|archivos?|carpeta|escritorio|ordenador|arquivos?|pasta|computador|cartella|bestand|bureaublad)\b|plik|pulpit|komputer|dokument|[a-z]:\\|ファイル|フォルダ|デスクトップ|파일|폴더|바탕|文件|桌面|电脑|\.(luau?|txt|rbxlx?|json|md|csv|pdf|docx|xlsx)\b/iu;
const SIDE = new Set(['get_system_info', 'list_installed_apps', 'list_processes', 'copy_to_clipboard', 'read_clipboard']);
const INTERNAL = { ops: [], show: { note: '', preview: '', previewKind: 'text' as const } };

export interface Toolset { tools: Tool[]; skills: Skill[]; notes: string[]; hint?: string } // hint: stands right after the user's message, where small models notice it

export class Toolbox {
  private found = new Map<string, Set<string>>(); // conversation id -> tools added with find_tools
  private base: Tool[] | ((conversationId: string) => Tool[]); // a function where tools belong to one chat
  private skills: Skills;
  private roblox: RobloxStudio;
  private browser?: Omit<BrowserContext, 'conversationId' | 'said' | 'seen' | 'sight' | 'maySend' | 'describe'> & { maySend(): BrowserContext['maySend']; describer(): Promise<BrowserContext['describe']> };
  private pictures?: (list: ImageRef[]) => Tool[];
  private sets: Record<string, (conversationId: string) => Tool[]>; // connection of a skill -> its tools
  private extension: (name: string) => Tool[];
  private seen = new Map<string, Set<string>>(); // conversation id -> addresses found on pages
  constructor(base: Toolbox['base'], skills: Skills, roblox: RobloxStudio, browser?: Toolbox['browser'], pictures?: (list: ImageRef[]) => Tool[], sets: Toolbox['sets'] = {}, extension?: (name: string) => Tool[]) { this.extension = extension ?? (() => []); this.pictures = pictures; this.sets = sets; this.base = base; this.skills = skills; this.roblox = roblox; this.browser = browser; }

  async for(conversationId: string, messages: ModelMessage[], depth: Depth = 'medium', sight: BrowserContext['sight'] = 'text', lean = false, bare = false): Promise<Toolset> {
    // bare: the user wants no skills. What comes with a skill, like the browser, is then left out too.
    const all = bare ? [] : this.skills.usable();
    const active = bare ? [] : this.skills.active(messages);
    // The two highest modes can look things up without having to ask for the browser first.
    const web = all.find((s) => s.connection === 'browser');
    if (web && this.browser && atLeast(depth, 'ultra') && !active.some((s) => s.name === web.name)) active.push(web);
    // Several pictures in a chat are reason enough for the skill about them. Only a model that sees has use for it.
    const shots = all.find((s) => s.connection === 'pictures');
    const pictures = messages.flatMap((m) => (m.role === 'assistant' ? [] : m.images ?? []));
    if (shots && sight !== 'text' && !active.some((s) => s.name === shots.name) && pictures.length > 1) active.push(shots);
    const tools = typeof this.base === 'function' ? this.base(conversationId) : [...this.base];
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
      // A path inside Studio is not a file on this PC.
      if (remote.length) for (const [i, t] of tools.entries()) if (['read_file', 'edit_file', 'write_file'].includes(t.name)) tools[i] = { ...t, plan: (args, signal) => {
        if (INSIDE.test(String(args.path ?? ''))) throw new ToolError(`${args.path} is in Roblox Studio, not a file on this PC. Use ${t.name === 'read_file' ? 'roblox_script_read' : t.name === 'edit_file' ? 'roblox_edit_script' : 'roblox_write_script'}.`);
        return t.plan(args, signal);
      } };
      const added = this.found.get(conversationId);
      tools.push(...remote.filter((t) => t.core || added?.has(t.name)));
      const hidden: Tool[] = remote.filter((t) => !t.core && !added?.has(t.name));
      // Next to Studio's tools, a small model reaches for files on the PC by mistake. Unless the user
      // spoke of files, those wait behind find_tools, where they can still be had.
      const said = messages.filter((m) => m.role === 'user' && !m.content.startsWith('[Automatic note')).map((m) => m.content).join('\n');
      if (lean && remote.length && !FILES.test(said) && !active.some((s) => s.connection && s.connection !== 'roblox-studio')) {
        const aside = tools.filter((t) => PC.has(t.name) && !added?.has(t.name));
        for (const t of aside) tools.splice(tools.indexOf(t), 1);
        hidden.push(...aside);
      }
      if (hidden.length) tools.push(this.findTools(conversationId, hidden));
    }
    if (this.pictures && sight !== 'text' && active.some((s) => s.connection === 'pictures')) {
      const left = [...new Map(pictures.map((i) => [i.id, i])).values()].filter((i) => i.name !== 'Combined screenshots');
      tools.push(...this.pictures(left));
    }
    for (const [name, make] of Object.entries(this.sets)) if (active.some((s) => s.connection === name)) tools.push(...make(conversationId).filter((t) => !tools.some((x) => x.name === t.name)));
    for (const s of active) if (s.connection?.startsWith('extension:')) tools.push(...this.extension(s.connection.slice(10)));
    if (this.browser && active.some((s) => s.connection === 'browser')) {
      const seen = this.seen.get(conversationId) ?? new Set<string>();
      this.seen.set(conversationId, seen);
      const said = messages.filter((m) => m.role === 'user' && !m.content.startsWith('[Automatic note')).map((m) => ownWords(m.content)).join('\n');
      tools.push(...browserTools({ ...this.browser, conversationId, said, seen, sight, maySend: this.browser.maySend(), describe: sight === 'here' ? undefined : await this.browser.describer() }));
    }
    // Next to the tools of a connection, a small model does better without the ones it hardly needs there.
    return { tools: lean && active.some((s) => s.connection && s.connection !== 'pictures') && !active.some((s) => s.connection === 'pc') ? tools.filter((t) => !SIDE.has(t.name)) : tools, skills: active, notes };
  }

  private findTools(conversationId: string, hidden: Tool[]): Tool {
    return {
      name: 'find_tools', kind: 'skill', doing: 'searching', internal: true,
      description: `Find and add more Roblox Studio tools. There are ${hidden.length} more, for meshes, textures, materials, avatars, the Creator Store, player input, web pages, and files and PowerShell on this PC. They can be used from your next message on.`,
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
