// Roblox Studio, through the MCP server that Roblox ships with Studio.
//
// Three separate things have to work: the server has to be installed, it has to start, and Studio
// has to be open with a place and have its MCP switch on. Each is checked on its own, so Cinderpanda can
// say exactly which one is missing.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Op, Risk } from '../../shared/permissions.ts';
import type { ConnectionStatus, Doing, ImageRef } from '../../shared/types.ts';
import type { Operation } from '../guard/guard.ts';
import { CMD, TASKLIST } from '../windows.ts';
import { ToolError, type Args, type Plan, type Tool, type ToolParam } from '../tools/types.ts';
import { McpConnection, type RemoteTool } from './connection.ts';
import { editScript, EXTRAS, findAssets, insertAsset, plain, readOutput, runCode, type Asset, type Bench, type Work } from './workshop.ts';

export const ROBLOX = 'roblox-studio';
const PREFIX = 'roblox_';
const FRESH_MS = 4000;

// `op`: what kind of action the guard should treat it as. Decided here, not by what the server says
// about itself; a tool that is missing here counts as running anything. `core`: offered as soon as
// Roblox comes up; the rest is found with find_tools. `hidden`: never offered.
interface Policy { op?: Op; risk?: Risk; why?: string; undo?: Operation['undo']; core?: boolean; hidden?: boolean; grant?: string; doing?: Doing; title?(a: Args): string; caution?: string; about?: string }
const last = (path: unknown) => String(path ?? '').split('.').at(-1) || 'something';
const look = (title: Policy['title'], more: Policy = {}): Policy => ({ op: 'roblox.read', doing: 'reading', title, ...more });
const make = (): Policy => ({ op: 'roblox.generate', risk: 'moderate', undo: 'partly', why: 'Roblox\'s AI makes this and may keep it in your Roblox account.', grant: 'Allow Roblox\'s AI to make things in this chat', title: () => 'Making something with Roblox\'s AI' });
const play = (title: string): Policy => ({ op: 'roblox.play', risk: 'low', undo: 'yes', why: 'Plays the game in Studio, only on this PC.', title: () => title });
const upload = (why: string): Policy => ({ op: 'roblox.upload', risk: 'high', undo: 'no', why });
const POLICY: Record<string, Policy> = {
  get_studio_state: look(() => 'Checking what Studio is doing', { core: true }),
  search_game_tree: look((a) => `Looking through ${a.path ? last(a.path) : 'the game'}`, { core: true, doing: 'searching' }),
  inspect_instance: look((a) => `Inspecting ${last(a.path)}`, { core: true }),
  script_search: look((a) => `Finding scripts named "${a.keywords}"`, { doing: 'searching' }),
  script_grep: look((a) => `Searching scripts for "${a.query}"`, { core: true, doing: 'searching' }),
  script_read: look((a) => `Reading ${last(a.target_file)}`, { core: true }),
  get_console_output: look(() => 'Reading the Output window', { core: true, about: 'Read the Output window: prints, warnings and errors. Shows each error together with the lines of the script it points to.' }),
  list_roblox_studios: look(() => 'Looking for open Studio windows'),
  wait_job_finished: look(() => 'Waiting for Studio to finish a job', { doing: 'executing' }),
  list_roblox_skills: look(() => 'Reading Roblox\'s guides'),
  get_roblox_skill: look((a) => `Reading Roblox's guide: ${a.name ?? a.skill_name ?? ''}`),
  get_best_practices: look(() => 'Reading Roblox\'s guides'),
  get_permissions: look(() => 'Checking what Studio is doing'),
  list_place: look(() => 'Looking at your places'),
  list_plugin_actions: look(() => 'Looking at Studio\'s plugins'),
  list_plugin_guis: look(() => 'Looking at Studio\'s plugins'),
  capture_plugin_gui: look(() => 'Looking at Studio\'s plugins'),
  screen_capture: look(() => 'Taking a picture of Studio', { core: true }),
  video_capture: look(() => 'Recording Studio'),
  search_asset: look((a) => `Searching the Creator Store${a.query ? ` for "${a.query}"` : ''}`, { core: true, doing: 'searching', about: 'Search the Creator Store and the user\'s inventory for models, meshes, images, decals, audio and video. Use a few plain English words, such as "orange fruit". Returns name, assetId, maker, kind, last update and price, best match first.' }),
  insert_asset: { op: 'roblox.insert', core: true, doing: 'coding', about: 'Insert something found with roblox_search_asset, by its assetId. Never guess a number. Cinderpanda checks that it arrived and looks through its scripts.' },
  multi_edit: { op: 'roblox.edit', grant: 'Allow script edits in this chat', doing: 'coding', title: (a) => `${a.className ? 'Creating' : 'Editing'} ${last(a.file_path)}` },
  execute_luau: { core: true, doing: 'coding', title: () => 'Running Luau in Studio' },
  start_stop_play: { ...play(''), core: true, grant: 'Allow playtests in this chat', doing: 'executing', title: (a) => (a.is_start ? 'Starting a playtest' : 'Stopping the playtest') },
  user_keyboard_input: play('Pressing keys in the playtest'),
  user_mouse_input: play('Using the mouse in the playtest'),
  character_navigation: play('Walking in the playtest'),
  generate_mesh: make(), generate_material: make(), generate_texture: make(), generate_procedural_model: make(),
  generate_animation: make(), generate_scene: make(), generate_avatar: make(), segment_mesh: make(), auto_setup_avatar: make(),
  save_place: { op: 'roblox.save', risk: 'moderate', undo: 'partly', why: 'Saves the place over the last saved version. It does not publish it.', title: () => 'Saving the place' },
  open_place: { op: 'roblox.place', risk: 'high', undo: 'partly', why: 'This opens another place. Changes that were not saved could be lost.', title: () => 'Opening a place' },
  close_place: { op: 'roblox.place', risk: 'high', why: 'This closes the place. Changes that were not saved could be lost.', undo: 'no', title: () => 'Closing the place' },
  upload_image: upload('This uploads the pictures to Roblox under your account.'),
  store_image: upload('This hands a picture from this PC to Studio.'),
  generate_animation_from_video: upload('This sends something to Roblox.'),
  open_cloud_invoke: upload('This can change your live games and your Roblox account.'),
  submit_feedback: upload('This sends something to Roblox.'),
  open_plugin: { why: 'A plugin can change anything in the open place.' },
  create_skill: { why: 'This changes what Roblox\'s own assistant is told to do.' },
  edit_skill: { why: 'This changes what Roblox\'s own assistant is told to do.' },
  http_get: { op: 'network', risk: 'high', why: 'Opens a web address. The address itself can carry information out.' },
  subagent: { undo: 'no', why: 'This starts Roblox\'s own assistant, which can act in Studio without asking Cinderpanda.' },
  // A model never asks for more rights by itself. Only the user gives them, in Studio.
  request_permission_change: { hidden: true },
};
const LOCAL = process.env.LOCALAPPDATA ?? '';
const batch = () => join(LOCAL, 'Roblox', 'mcp.bat');

const studioRunning = () => new Promise<boolean>((resolve) => {
  execFile(TASKLIST, ['/FI', 'IMAGENAME eq RobloxStudioBeta.exe', '/NH'], { windowsHide: true, timeout: 5000 }, (_e, out) => resolve(/RobloxStudioBeta/i.test(String(out))));
});

interface Options { enabled(): boolean; keep?(name: string, data: Uint8Array): Promise<ImageRef>; backup?(name: string, text: string): Promise<string>; connection?: McpConnection; installed?(): boolean; running?(): Promise<boolean>; joinMs?: number }

export class RobloxStudio {
  private link: McpConnection;
  private enabled: () => boolean;
  private installed: () => boolean;
  private running: () => Promise<boolean>;
  private keep: Options['keep'];
  private backup: Options['backup'];
  private assets = new Map<string, Asset>(); // what searches returned since Cinderpanda started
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
    this.backup = o.backup;
  }

  status(force = false): Promise<ConnectionStatus> {
    if (!force && this.cached && Date.now() - this.cached.at < FRESH_MS) return Promise.resolve(this.cached.status);
    return this.checking ??= this.check(force).then((status) => { this.cached = { at: Date.now(), status }; return status; }).finally(() => { this.checking = undefined; });
  }

  private async check(force: boolean): Promise<ConnectionStatus> {
    const checks: ConnectionStatus['checks'] = [];
    const result = (state: ConnectionStatus['state'], detail: string, places: ConnectionStatus['places'] = []): ConnectionStatus =>
      ({ id: ROBLOX, name: 'Roblox Studio', state, detail, checks, places, tools: this.describeTools() });

    if (!this.enabled()) { await this.link.close(); return result('off', 'Switched off in Cinderpanda.'); }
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
    return [...this.extras().map((x) => ({ name: x.name, title: x.title, op: x.op, asks: false, core: true })),
      ...this.link.tools.filter((t) => !POLICY[t.name]?.hidden).map((t) => ({ name: t.name, title: t.title ?? t.name, op: t.name === 'execute_luau' ? 'roblox.build' as const : POLICY[t.name]?.op ?? 'roblox.run' as const, asks: POLICY[t.name]?.risk === 'high', core: !!POLICY[t.name]?.core }))];
  }

  // Cinderpanda's own versions of the server's tools. Every call still goes through Gloss 1's checks.
  tools(status: ConnectionStatus): (Tool & { core: boolean })[] {
    if (status.state !== 'connected') return [];
    return [...this.extras().map((x) => this.own(x, status.places)), ...this.link.tools.filter((t) => !POLICY[t.name]?.hidden).map((t) => this.wrap(t, status.places))];
  }

  // Cinderpanda's own tools are made of Luau, so they need the tool that runs it.
  private extras() { return this.link.tools.some((t) => t.name === 'execute_luau') ? EXTRAS.filter((x) => !this.link.tools.some((t) => t.name === x.name)) : []; }

  private inserted = new Map<string, Set<string>>();
  private mine(studio: string) { const s = this.inserted.get(studio) ?? new Set<string>(); this.inserted.set(studio, s); return s; }

  private bench(studio: string | undefined, places: ConnectionStatus['places']): Bench {
    return {
      target: places.length > 1 ? places.find((p) => p.id === studio)?.name ?? 'Roblox Studio' : 'Roblox Studio',
      assets: this.assets, mine: this.mine(studio ?? ''), keep: this.backup, call: (tool, args, signal) => this.call(tool, studio ? { studio_id: studio, ...args } : args, signal),
    };
  }

  private async call(tool: string, args: Args, signal?: AbortSignal) {
    return this.link.call(tool, args, signal).catch((err) => {
      this.cached = undefined;
      throw signal?.aborted ? err : new ToolError(`Roblox Studio did not finish this: ${err instanceof Error ? err.message : err}. Check with roblox_get_studio_state what was done before you try again.`);
    });
  }

  private own(x: typeof EXTRAS[number], places: ConnectionStatus['places']): Tool & { core: boolean } {
    const which: Record<string, ToolParam> = places.length > 1 ? { studio_id: { type: 'string', required: true, description: windows(places) } } : {};
    return {
      name: PREFIX + x.name, kind: 'roblox', doing: x.doing, core: true, description: x.description, params: { ...x.params, ...which },
      plan: (args) => {
        const studio = args.studio_id ?? places[0]?.id;
        if (!places.some((p) => p.id === studio)) throw new ToolError('That Studio window is not connected.');
        const { studio_id: _, ...rest } = args;
        const w = x.work(this.bench(studio, places), rest);
        const edits = w.ops?.[0]?.op === 'roblox.edit' ? { key: 'roblox:multi_edit', label: 'Allow script edits in this chat', covers: (keys: Set<string>) => keys.has('roblox:multi_edit') } : undefined;
        return this.finish({ ...w, grant: w.grant ?? edits }, x.heading(rest), show(x.name, rest), places, studio);
      },
    };
  }

  private finish(w: Work, title: string, shown: ReturnType<typeof show>, places: ConnectionStatus['places'], studio: string, policy: Policy = {}): Plan {
    const where = places.length > 1 ? ` in ${places.find((p) => p.id === studio)?.name}` : ' in Roblox Studio';
    const preview = w.preview ?? shown.preview;
    return {
      title: (w.title ?? title).replace(/\s+/g, ' ').slice(0, 120), input: preview, ops: w.ops ?? [],
      show: { note: shown.previewKind === 'script' && !w.kind ? `Cinderpanda wants to run this Luau code${where}.` : `Cinderpanda wants to do this${where}.`, preview, previewKind: w.kind ?? shown.previewKind, caution: w.caution ?? policy.caution },
      grant: w.grant, run: (signal) => w.run(signal),
    };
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
        description: name === 'studio_id' ? windows(places)
          : name === 'datamodel_type' ? `${p.enum?.join(', ')}. Default Edit. Use Client or Server only during a playtest` : shorten(p.description ?? '', 220),
        required: required.has(name) && name !== 'datamodel_type',
        ...(nested ? { schema: { ...p, description: shorten(p.description ?? '', 220) } } : {}),
      };
    }
    return {
      name: PREFIX + remote.name, kind: 'roblox', doing: policy.doing ?? 'executing', core: !!policy.core,
      description: policy.about ?? shorten(remote.description, 700), params,
      plan: (args) => this.plan(remote, policy, args, places),
    };
  }

  private plan(remote: RemoteTool, policy: Policy, args: Args, places: ConnectionStatus['places']): Plan | Promise<Plan> {
    const full: Args = { ...args };
    for (const [name, p] of Object.entries(remote.schema.properties ?? {})) {
      if (full[name] !== undefined) continue;
      if (name === 'studio_id') full[name] = places[0]?.id;
      else if (p.enum?.length === 1) full[name] = p.enum[0];
      else if (name === 'datamodel_type') full[name] = 'Edit';
    }
    if (remote.schema.properties?.studio_id && !places.some((p) => p.id === full.studio_id)) throw new ToolError('That Studio window is not connected.');
    const title = (policy.title?.(args) ?? remote.title ?? remote.name).replace(/\s+/g, ' ').slice(0, 120);
    const shown = show(remote.name, args);
    const bench = this.bench(full.studio_id, places);
    const grant: Plan['grant'] = policy.grant ? { key: `roblox:${remote.name}`, label: policy.grant, covers: (keys) => keys.has(`roblox:${remote.name}`) } : undefined;
    const done = (w: Work) => this.finish({ ...w, grant: w.grant ?? grant }, title, shown, places, full.studio_id, policy);
    const ops = [operation(remote.name, policy, bench.target)];
    const { studio_id: _, ...rest } = full;
    switch (remote.name) {
      case 'execute_luau': return done(runCode(bench, args, rest));
      case 'multi_edit': return done(editScript(bench, args, rest));
      case 'insert_asset': return insertAsset(bench, args, rest).then(done);
      case 'search_asset': return done({ ops, run: (signal) => findAssets(bench, rest, signal) });
      case 'get_console_output': return done({ ops, run: (signal) => readOutput(bench, rest, signal) });
    }
    return done({
      ops,
      run: async (signal) => {
        const { text, images, failed } = await this.call(remote.name, full, signal);
        if (failed) throw new ToolError(plain(text) || 'Roblox Studio reported an error without details.');
        if (!images.length || !this.keep) return text;
        const kept = await Promise.all(images.map((data) => this.keep!('Roblox Studio', data)));
        return { text: text || 'The picture is attached.', images: kept };
      },
    });
  }

  close() { return this.link.close(true); }
}

const windows = (places: ConnectionStatus['places']) => `Which window: ${places.map((s) => `${s.id} is ${s.name}`).join('; ')}`;

function operation(name: string, policy: Policy, target: string): Operation {
  if (policy.op === 'roblox.read') return { op: 'roblox.read', target };
  if (policy.op) return { op: policy.op, risk: policy.risk ?? 'low', target, undo: policy.undo, why: policy.why };
  return { op: 'roblox.run', risk: 'high', target, undo: policy.undo ?? 'partly', unclear: !POLICY[name], why: POLICY[name] ? policy.why ?? 'This can change anything in the open place.' : 'Cinderpanda has no safety rule for this tool.' };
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
