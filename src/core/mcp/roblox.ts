// Roblox Studio, through the MCP server that Roblox ships with Studio.
//
// Three separate things have to work: the server has to be installed, it has to start, and Studio
// has to be open with a place and have its MCP switch on. Each is checked on its own, so Ember can
// say exactly which one is missing.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Op } from '../../shared/permissions.ts';
import type { ConnectionStatus, Doing, ImageRef } from '../../shared/types.ts';
import type { Operation } from '../guard/guard.ts';
import { CMD, TASKLIST } from '../windows.ts';
import { ToolError, type Args, type Plan, type Tool, type ToolParam } from '../tools/types.ts';
import { McpConnection, type RemoteTool } from './connection.ts';

export const ROBLOX = 'roblox-studio';
const PREFIX = 'roblox_';
const FRESH_MS = 4000;

// `op`: what kind of action the guard should treat it as. Decided here, not by what the server says
// about itself; a tool that is missing here counts as running anything. `core`: offered as soon as
// Roblox comes up; the rest is found with find_tools.
interface Policy { op?: Op; core?: boolean; grant?: string; doing?: Doing; title?(a: Args): string; caution?: string }
const last = (path: unknown) => String(path ?? '').split('.').at(-1) || 'something';
const POLICY: Record<string, Policy> = {
  get_studio_state: { op: 'roblox.read', core: true, doing: 'reading', title: () => 'Checking what Studio is doing' },
  search_game_tree: { op: 'roblox.read', core: true, doing: 'searching', title: (a) => `Looking through ${a.path ? last(a.path) : 'the game'}` },
  inspect_instance: { op: 'roblox.read', core: true, doing: 'reading', title: (a) => `Inspecting ${last(a.path)}` },
  script_search: { op: 'roblox.read', core: true, doing: 'searching', title: (a) => `Finding scripts named "${a.keywords}"` },
  script_grep: { op: 'roblox.read', core: true, doing: 'searching', title: (a) => `Searching scripts for "${a.query}"` },
  script_read: { op: 'roblox.read', core: true, doing: 'reading', title: (a) => `Reading ${last(a.target_file)}` },
  get_console_output: { op: 'roblox.read', core: true, doing: 'reading', title: () => 'Reading the Output window' },
  list_roblox_studios: { op: 'roblox.read', doing: 'reading', title: () => 'Looking for open Studio windows' },
  wait_job_finished: { op: 'roblox.read', doing: 'executing', title: () => 'Waiting for Studio to finish a job' },
  skill: { op: 'roblox.read', doing: 'reading', title: (a) => `Reading Roblox's guide: ${a.skill_name}` },
  search_asset: { op: 'roblox.read', doing: 'searching', title: (a) => `Searching the Creator Store${a.query ? ` for "${a.query}"` : ''}` },
  screen_capture: { op: 'roblox.read', core: true, doing: 'reading', title: () => 'Taking a picture of Studio' },
  multi_edit: { op: 'roblox.edit', core: true, grant: 'Allow script edits in this chat', doing: 'coding', title: (a) => `${a.className ? 'Creating' : 'Editing'} ${last(a.file_path)}` },
  start_stop_play: { op: 'roblox.play', core: true, grant: 'Allow playtests in this chat', doing: 'executing', title: (a) => (a.is_start ? 'Starting a playtest' : 'Stopping the playtest') },
  execute_luau: { core: true, doing: 'coding', title: () => 'Running Luau in Studio', caution: 'This code can change or delete anything in the open place. Save the place first if you are unsure.' },
  insert_asset: { caution: 'Models from the Creator Store can contain scripts written by strangers.' },
  upload_image: { caution: 'This uploads the pictures to Roblox under your account.' },
  http_get: { op: 'network', caution: 'This opens a web address. The address itself can carry information out.' },
  subagent: { caution: 'This starts Roblox\'s own assistant, which can act in Studio without asking Ember.' },
};
const LOCAL = process.env.LOCALAPPDATA ?? '';
const batch = () => join(LOCAL, 'Roblox', 'mcp.bat');

const studioRunning = () => new Promise<boolean>((resolve) => {
  execFile(TASKLIST, ['/FI', 'IMAGENAME eq RobloxStudioBeta.exe', '/NH'], { windowsHide: true, timeout: 5000 }, (_e, out) => resolve(/RobloxStudioBeta/i.test(String(out))));
});

interface Options { enabled(): boolean; keep?(name: string, data: Uint8Array): Promise<ImageRef>; connection?: McpConnection; installed?(): boolean; running?(): Promise<boolean>; joinMs?: number }

export class RobloxStudio {
  private link: McpConnection;
  private enabled: () => boolean;
  private installed: () => boolean;
  private running: () => Promise<boolean>;
  private keep: Options['keep'];
  private joinMs: number; // an open Studio needs up to 4 seconds to join a server that just started
  private startedAt = 0;
  private seen = ''; // the windows the current tool list belongs to
  private cached?: { at: number; status: ConnectionStatus };
  private checking?: Promise<ConnectionStatus>;

  constructor(o: Options) {
    this.enabled = o.enabled;
    this.link = o.connection ?? new McpConnection(CMD, ['/c', batch()]);
    this.installed = o.installed ?? (() => existsSync(batch()));
    this.running = o.running ?? studioRunning;
    this.joinMs = o.joinMs ?? 7000;
    this.keep = o.keep;
  }

  status(force = false): Promise<ConnectionStatus> {
    if (!force && this.cached && Date.now() - this.cached.at < FRESH_MS) return Promise.resolve(this.cached.status);
    return this.checking ??= this.check(force).then((status) => { this.cached = { at: Date.now(), status }; return status; }).finally(() => { this.checking = undefined; });
  }

  private async check(force: boolean): Promise<ConnectionStatus> {
    const checks: ConnectionStatus['checks'] = [];
    const result = (state: ConnectionStatus['state'], detail: string, places: ConnectionStatus['places'] = []): ConnectionStatus =>
      ({ id: ROBLOX, name: 'Roblox Studio', state, detail, checks, places, tools: this.describeTools() });

    if (!this.enabled()) { await this.link.close(); return result('off', 'Switched off in Ember.'); }
    if (!this.installed()) {
      checks.push({ label: 'Roblox\'s MCP server is installed', ok: false, help: 'Install Roblox Studio from create.roblox.com, or open it once so it can update.' });
      return result('not-installed', 'Roblox Studio\'s MCP server is not on this PC.');
    }
    checks.push({ label: 'Roblox\'s MCP server is installed', ok: true });
    let studios: { id: string; name: string }[];
    try {
      if (!this.link.open) { await this.link.connect(); this.startedAt = Date.now(); }
      const list = async () => parseStudios((await this.link.call('list_roblox_studios', {}, undefined, 10_000)).text);
      studios = await list();
      if (!studios.length && Date.now() - this.startedAt < this.joinMs && await this.running()) {
        while (!studios.length && Date.now() - this.startedAt < this.joinMs) { await new Promise((r) => setTimeout(r, 300)); studios = await list(); }
      }
      const now = studios.map((s) => s.id).join();
      if (force || now !== this.seen) { await this.link.refresh(); this.seen = now; }
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      checks.push({ label: 'The server starts and answers', ok: false, help: why });
      await this.link.close();
      return result('error', `Roblox's MCP server did not answer. ${why}`);
    }
    checks.push({ label: 'The server starts and answers', ok: true });
    if (studios.length) {
      checks.push({ label: 'Studio is open and connected', ok: true });
      return result('connected', studios.length === 1 ? `Connected to ${studios[0].name}.` : `Connected to ${studios.length} Studio windows.`, studios);
    }
    if (!(await this.running())) {
      checks.push({ label: 'Roblox Studio is open', ok: false, help: 'Open Roblox Studio, then open or create a place.' });
      return result('waiting', 'Roblox Studio is not open.');
    }
    checks.push({ label: 'Roblox Studio is open', ok: true });
    checks.push({ label: 'Studio has joined the MCP server', ok: false, help: 'Open a place. Then, in Studio, open Assistant, choose the … menu and Manage MCP Servers, and switch on "Enable Studio as MCP server".' });
    return result('waiting', 'Studio is open, but it has not joined the MCP server yet.');
  }

  private describeTools(): ConnectionStatus['tools'] {
    return this.link.tools.map((t) => ({ name: t.name, title: t.title ?? t.name, asks: POLICY[t.name]?.op !== 'roblox.read', core: !!POLICY[t.name]?.core }));
  }

  // Ember's own versions of the server's tools. Every call still goes through Gloss 1's checks.
  tools(status: ConnectionStatus): (Tool & { core: boolean })[] {
    if (status.state !== 'connected') return [];
    return this.link.tools.map((t) => this.wrap(t, status.places));
  }

  private wrap(remote: RemoteTool, places: ConnectionStatus['places']): Tool & { core: boolean } {
    const policy = POLICY[remote.name] ?? {};
    const required = new Set(remote.schema.required ?? []);
    const params: Record<string, ToolParam> = {};
    for (const [name, p] of Object.entries(remote.schema.properties ?? {})) {
      // With one window open there is nothing to choose, so the model is not asked to.
      if (name === 'studio_id' && places.length === 1) continue;
      if (p.enum?.length === 1) continue;
      const nested = p.type === 'array' || p.type === 'object';
      params[name] = {
        type: ['string', 'integer', 'number', 'boolean', 'array', 'object'].includes(p.type) ? p.type : 'string',
        description: name === 'studio_id' ? `Which window: ${places.map((s) => `${s.id} is ${s.name}`).join('; ')}`
          : name === 'datamodel_type' ? `${p.enum?.join(', ')}. Default Edit. Use Client or Server only during a playtest` : shorten(p.description ?? '', 220),
        required: required.has(name) && name !== 'datamodel_type',
        ...(nested ? { schema: { ...p, description: shorten(p.description ?? '', 220) } } : {}),
      };
    }
    return {
      name: PREFIX + remote.name, kind: 'roblox', doing: policy.doing ?? 'executing', core: !!policy.core,
      description: shorten(remote.description, 700), params,
      plan: (args) => this.plan(remote, policy, args, places),
    };
  }

  private plan(remote: RemoteTool, policy: Policy, args: Args, places: ConnectionStatus['places']): Plan {
    const full: Args = { ...args };
    for (const [name, p] of Object.entries(remote.schema.properties ?? {})) {
      if (full[name] !== undefined) continue;
      if (name === 'studio_id') full[name] = places[0]?.id;
      else if (p.enum?.length === 1) full[name] = p.enum[0];
      else if (name === 'datamodel_type') full[name] = 'Edit';
    }
    if (remote.schema.properties?.studio_id && !places.some((p) => p.id === full.studio_id)) throw new ToolError('That Studio window is not connected.');
    const title = (policy.title?.(args) ?? remote.title ?? remote.name).replace(/\s+/g, ' ').slice(0, 120);
    const { preview, previewKind } = show(remote.name, args);
    const where = places.length > 1 ? ` in ${places.find((p) => p.id === full.studio_id)?.name}` : ' in Roblox Studio';
    return {
      title, input: preview,
      ops: [operation(remote.name, policy, where)],
      show: { note: remote.name === 'execute_luau' ? `Ember wants to run this Luau code${where}.` : `Ember wants to do this${where}.`, preview, previewKind, caution: policy.caution },
      grant: policy.grant ? { key: `roblox:${remote.name}`, label: policy.grant, covers: (keys) => keys.has(`roblox:${remote.name}`) } : undefined,
      run: async (signal) => {
        const { text, images, failed } = await this.link.call(remote.name, full, signal).catch((err) => {
          this.cached = undefined;
          throw signal.aborted ? err : new ToolError(`Roblox Studio did not finish this: ${err instanceof Error ? err.message : err}`);
        });
        if (failed) throw new ToolError(text || 'Roblox Studio reported an error without details.');
        if (!images.length || !this.keep) return text;
        const kept = await Promise.all(images.map((data) => this.keep!('Roblox Studio', data)));
        return { text: text || 'The picture is attached.', images: kept };
      },
    };
  }

  close() { return this.link.close(true); }
}

function operation(name: string, policy: Policy, where: string): Operation {
  const target = where.replace(/^ in /, '');
  switch (policy.op) {
    case 'roblox.read': return { op: 'roblox.read', target };
    case 'roblox.edit': return { op: 'roblox.edit', risk: 'moderate', target, undo: 'yes', why: 'Changes a script in the open place. Undo in Studio takes it back.' };
    case 'roblox.play': return { op: 'roblox.play', risk: 'moderate', target, undo: 'yes', why: 'Starts or stops the game in Studio.' };
    case 'network': return { op: 'network', risk: 'high', target, why: 'Opens a web address. The address itself can carry information out.' };
    default: return { op: 'roblox.run', risk: 'high', target, undo: name === 'upload_image' || name === 'subagent' ? 'no' : 'partly', unclear: !POLICY[name], why: POLICY[name] ? 'This can change anything in the open place.' : 'Ember has no safety rule for this tool.' };
  }
}

function show(name: string, args: Args): { preview: string; previewKind: 'script' | 'diff' | 'text' } {
  if (name === 'execute_luau') return { preview: String(args.code ?? ''), previewKind: 'script' };
  if (name === 'multi_edit' && Array.isArray(args.edits)) {
    const mark = (t: unknown, sign: string) => (t ? String(t).split(/\r?\n/).map((l) => `${sign} ${l}`) : []);
    const parts = args.edits.map((e: any) => [...mark(e?.old_string, '-'), ...mark(e?.new_string, '+'), ...(e?.replace_all ? ['(everywhere in the script)'] : [])].join('\n'));
    return { preview: [`${args.file_path}${args.className ? ` (${args.className})` : ''}`, ...parts].join('\n\n'), previewKind: 'diff' };
  }
  return { preview: Object.entries(args).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v, null, 2)}`).join('\n') || '(no details)', previewKind: 'text' };
}

const shorten = (text: string, max: number) => {
  const t = text.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
  return t.length <= max ? t : `${t.slice(0, max).replace(/\s+\S*$/, '')} …`;
};

export function parseStudios(text: string): { id: string; name: string }[] {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : data.studios;
  if (!Array.isArray(list)) return [];
  return list.map((s: any) => ({ id: String(s.id ?? s.studio_id ?? ''), name: String(s.name ?? s.id ?? 'a place') })).filter((s) => s.id);
}
