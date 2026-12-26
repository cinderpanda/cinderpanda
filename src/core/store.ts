import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_PERMISSIONS, type AuditEntry, type Permissions } from '../shared/permissions.ts';
import type { Conversation, DocRef, ImageRef, Job, Memory, Message, Settings, SetupTest, Step, Task, TaskState, WorkFile } from '../shared/types.ts';
import { FIRST_THEMES } from '../shared/first-name.ts';
import { DEFAULT_LIMITS, isDepth } from '../shared/thinking.ts';
import type { CloudConnection } from '../shared/cloud.ts';
import type { CommunityRecord } from './community.ts';
import type { ExtensionRecord } from './extensions.ts';
import type { Installed } from './market.ts';
import type { ModelMessage } from './providers/types.ts';
import type { SavedTerms } from './terms.ts';

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA secure_delete = ON; -- deleted text is overwritten in the file, not only left out
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL, intro TEXT, content TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS messages_by_conversation ON messages(conversation_id, created_at);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, model TEXT NOT NULL, state TEXT NOT NULL, error TEXT,
  started_at INTEGER NOT NULL, finished_at INTEGER);
CREATE INDEX IF NOT EXISTS tasks_by_message ON tasks(message_id);
CREATE TABLE IF NOT EXISTS steps (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL,
  call_id TEXT, input TEXT, output TEXT, started_at INTEGER NOT NULL, finished_at INTEGER,
  UNIQUE (task_id, call_id));
-- What the model sees. Kept apart from messages so any provider can pick the conversation up.
CREATE TABLE IF NOT EXISTS transcript (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL, entry TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS transcript_by_conversation ON transcript(conversation_id, seq);
-- Which question follows which, only in chats where one was edited or answered again. Questions with the
-- same previous one are versions of each other, and the chosen ones make up the chat that is shown.
CREATE TABLE IF NOT EXISTS turns (
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  previous TEXT NOT NULL, chosen INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS turns_by_conversation ON turns(conversation_id);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  state TEXT NOT NULL, started_at INTEGER NOT NULL, job TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS jobs_by_conversation ON jobs(conversation_id, started_at);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- Every decision of the guard, and what came of it. Not tied to chats, so it outlives them.
CREATE TABLE IF NOT EXISTS audit (
  id TEXT PRIMARY KEY, at INTEGER NOT NULL, conversation_id TEXT NOT NULL, task_id TEXT NOT NULL,
  tool TEXT NOT NULL, title TEXT NOT NULL, risk TEXT NOT NULL, mode TEXT NOT NULL, decision TEXT NOT NULL,
  reason TEXT NOT NULL, targets TEXT NOT NULL, outcome TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS audit_by_time ON audit(at);
-- Files in the code workspace of a chat. They go when the chat is deleted. Files on this PC stay.
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  name TEXT NOT NULL, path TEXT, text TEXT NOT NULL, original TEXT NOT NULL, previous TEXT,
  made_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS files_by_conversation ON files(conversation_id, created_at);
-- What Cinderpanda remembers across chats. No link to the chats on purpose, so neither takes the other along.
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY, text TEXT NOT NULL, kind TEXT NOT NULL, made_by TEXT NOT NULL, source TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
`;

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system', provider: 'ollama', model: 'qwen3.5:4b', customInstructions: '', systemPrompt: 'full', depth: 'medium', autoDepth: true, newChatDepth: 'last', limits: DEFAULT_LIMITS,
  language: 'system', closing: 'busy', awake: false, tour: { welcomed: false, again: false },
  appearance: { light: 'cinder-day', dark: 'cinder-night', custom: [], contrast: 50, radius: 10, density: 'comfortable' },
  typography: { ui: 'Geist', read: 'Geist', code: 'JetBrains Mono', uiSize: 15, readSize: 16, codeSize: 13, weight: 400, lineHeight: 1.65 },
  companion: { show: true, calm: false }, fadeText: true, roblox: true, keepScreenshots: false, browserWidth: 45,
  reasoning: false, monitor: true, memory: { on: true, auto: true, cloud: false, focus: '', never: '' },
  voice: { on: false, model: 'small', language: 'auto', sound: true }, experimental: false,
};

type Row = Record<string, any>;
const opt = <T>(v: T | null): T | undefined => (v === null ? undefined : v);

export class Store {
  private db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(SCHEMA);
    // Columns that came later. Chats from older versions are kept as they are.
    for (const table of ['messages', 'steps', 'tasks']) {
      const has = (this.db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).some((c) => c.name === 'extra');
      if (!has) this.db.exec(`ALTER TABLE ${table} ADD COLUMN extra TEXT`);
    }
  }
  close() { this.db.close(); }

  // ---- conversations ----
  createConversation(c: Conversation) {
    this.db.prepare('INSERT INTO conversations VALUES (?,?,?,?,?,?)')
      .run(c.id, c.title, c.provider, c.model, c.updatedAt, c.updatedAt);
  }
  getConversation(id: string): Conversation | undefined {
    const r = this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as Row | undefined;
    return r && { id: r.id, title: r.title, provider: r.provider, model: r.model, updatedAt: r.updated_at };
  }
  listConversations(query = ''): Conversation[] {
    const q = query.trim();
    const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
    const rows = (q
      ? this.db.prepare(`SELECT c.*, (SELECT m.content FROM messages m WHERE m.conversation_id = c.id
            AND m.content LIKE ?1 ESCAPE '\\' ORDER BY m.created_at DESC LIMIT 1) AS hit
          FROM conversations c WHERE c.title LIKE ?1 ESCAPE '\\' OR hit IS NOT NULL
          ORDER BY c.updated_at DESC LIMIT 200`).all(like)
      : this.db.prepare('SELECT * FROM conversations ORDER BY updated_at DESC LIMIT 500').all()) as Row[];
    return rows.map((r) => ({
      id: r.id, title: r.title, provider: r.provider, model: r.model, updatedAt: r.updated_at,
      snippet: r.hit ? snippet(r.hit, q) : undefined,
    }));
  }
  touchConversation(id: string, provider: string, model: string) {
    this.db.prepare('UPDATE conversations SET updated_at = ?, provider = ?, model = ? WHERE id = ?')
      .run(Date.now(), provider, model, id);
  }
  // Picking a model is no activity, so the chat keeps its place in the list.
  setModel(id: string, provider: string, model: string) { this.db.prepare('UPDATE conversations SET provider = ?, model = ? WHERE id = ?').run(provider, model, id); }
  // The models that answered in a chat, the newest last.
  modelsOf(conversationId: string): { provider: string; model: string }[] {
    return this.db.prepare('SELECT provider, model FROM tasks WHERE conversation_id = ? GROUP BY provider, model ORDER BY MAX(started_at)').all(conversationId) as { provider: string; model: string }[];
  }
  renameConversation(id: string, title: string) {
    this.db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(title, id);
  }
  deleteConversation(id: string) {
    this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  }

  // ---- messages ----
  addMessage(m: Message) {
    const extra = m.images?.length || m.files?.length || m.docs?.length ? JSON.stringify({ images: m.images, files: m.files, docs: m.docs }) : null;
    this.db.prepare('INSERT INTO messages (id, conversation_id, role, intro, content, created_at, extra) VALUES (?,?,?,?,?,?,?)')
      .run(m.id, m.conversationId, m.role, m.intro ?? null, m.content, m.createdAt, extra);
  }
  updateMessage(m: Message) {
    this.db.prepare('UPDATE messages SET intro = ?, content = ? WHERE id = ?').run(m.intro ?? null, m.content, m.id);
  }
  // The chat as it is shown and as models see it. `all`: with the versions that are put aside.
  getMessages(conversationId: string, all = false): Message[] {
    const rows = this.db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid')
      .all(conversationId) as Row[];
    const { shown, versions } = this.shape(conversationId);
    return rows.filter((r) => all || !shown || shown.has(r.id)).map((r) => ({ ...this.toMessage(r), ...(versions.has(r.id) ? { versions: versions.get(r.id) } : {}) }));
  }
  // The newest time in a chat, so what comes next is always sorted behind it.
  lastTime(conversationId: string): number { return Number((this.db.prepare('SELECT MAX(created_at) AS at FROM messages WHERE conversation_id = ?').get(conversationId) as Row).at ?? 0); }

  // ---- versions ----
  private questions(conversationId: string): string[] {
    return (this.db.prepare("SELECT id FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY created_at, rowid").all(conversationId) as Row[]).map((r) => r.id);
  }
  // Which messages are shown. Without `shown` it is a plain chat and all of them are.
  private shape(conversationId: string): { shown?: Set<string>; newest: string; versions: Map<string, { ids: string[]; at: number }> } {
    const rows = this.db.prepare(`SELECT t.message_id, t.previous, t.chosen FROM turns t JOIN messages m ON m.id = t.message_id
      WHERE t.conversation_id = ? ORDER BY m.created_at, m.rowid`).all(conversationId) as Row[];
    const versions = new Map<string, { ids: string[]; at: number }>();
    if (!rows.length) return { newest: '', versions };
    const after = Map.groupBy(rows, (r) => r.previous as string);
    for (const list of after.values()) if (list.length > 1) { const ids = list.map((r) => r.message_id as string); ids.forEach((id, at) => versions.set(id, { ids, at })); }
    const path = new Set<string>();
    let newest = '';
    for (let next = after.get(''); next; next = after.get(newest)) {
      const id = (next.find((r) => r.chosen) ?? next.at(-1)!).message_id as string;
      if (path.has(id)) break; // can't happen, but must never hang
      path.add(id);
      newest = id;
    }
    // An answer belongs to the question before it.
    const shown = new Set<string>();
    let on = false;
    for (const m of this.db.prepare('SELECT id, role FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid').all(conversationId) as Row[]) {
      if (m.role === 'user') on = path.has(m.id);
      if (on) shown.add(m.id);
    }
    return { shown, newest, versions };
  }
  together<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  // A question and its answer to be. With `replaces`, that question and all that followed it are put
  // aside as an earlier version. Nothing is deleted.
  addTurn(question: Message, answer: Message, task: Task, replaces?: string) {
    this.together(() => {
      const id = question.conversationId;
      const add = this.db.prepare('INSERT INTO turns VALUES (?,?,?,?)');
      let { shown, newest: previous } = this.shape(id);
      if (replaces && !shown) { let before = ''; for (const q of this.questions(id)) { add.run(q, id, before, 1); before = q; } }
      if (replaces) {
        const old = this.db.prepare('SELECT previous FROM turns WHERE message_id = ? AND conversation_id = ?').get(replaces, id) as Row | undefined;
        if (!old) throw new Error('This message is not in the chat any more.');
        previous = old.previous;
        this.db.prepare('UPDATE turns SET chosen = 0 WHERE conversation_id = ? AND previous = ?').run(id, previous);
      }
      this.addMessage(question);
      this.addMessage(answer);
      this.saveTask(task);
      if (replaces || shown) add.run(question.id, id, previous, 1);
    });
  }
  chooseVersion(messageId: string) {
    const r = this.db.prepare('SELECT * FROM turns WHERE message_id = ?').get(messageId) as Row | undefined;
    if (!r) throw new Error('This message is not in the chat any more.');
    this.together(() => this.db.prepare('UPDATE turns SET chosen = (message_id = ?) WHERE conversation_id = ? AND previous = ?').run(messageId, r.conversation_id, r.previous));
  }
  getMessage(id: string): Message | undefined {
    const r = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Row | undefined;
    return r && this.toMessage(r);
  }
  private toMessage(r: Row): Message {
    const task = r.role === 'assistant'
      ? this.db.prepare('SELECT * FROM tasks WHERE message_id = ?').get(r.id) as Row | undefined : undefined;
    return {
      id: r.id, conversationId: r.conversation_id, role: r.role, intro: opt(r.intro), content: r.content,
      createdAt: r.created_at, task: task && this.toTask(task), ...(r.extra ? JSON.parse(r.extra) : {}),
    };
  }

  // ---- tasks and steps ----
  saveTask(t: Task) {
    const extra = JSON.stringify({ depth: t.depth, auto: t.auto, work: t.work, plan: t.plan, notes: t.notes, unfinished: t.unfinished, usage: t.usage, use: t.use, waited: t.waited });
    this.db.prepare(`INSERT INTO tasks (id, conversation_id, message_id, provider, model, state, error, started_at, finished_at, extra) VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET state = excluded.state, error = excluded.error,
        provider = excluded.provider, model = excluded.model, finished_at = excluded.finished_at, extra = excluded.extra`)
      .run(t.id, t.conversationId, t.messageId, t.provider, t.model, t.state, t.error ?? null,
        t.startedAt, t.finishedAt ?? null, extra);
  }
  // What each task of a chat used, without loading its steps.
  usesOf(conversationId: string): Pick<Task, 'provider' | 'usage' | 'use'>[] {
    const rows = this.db.prepare('SELECT provider, extra FROM tasks WHERE conversation_id = ?').all(conversationId) as Row[];
    return rows.map((r) => { const { usage, use }: Partial<Task> = r.extra ? JSON.parse(r.extra) : {}; return { provider: r.provider, usage, use }; });
  }
  getTask(id: string): Task | undefined {
    const r = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Row | undefined;
    return r && this.toTask(r);
  }
  private toTask(r: Row): Task {
    const steps = this.db.prepare('SELECT * FROM steps WHERE task_id = ? ORDER BY seq').all(r.id) as Row[];
    return {
      id: r.id, conversationId: r.conversation_id, messageId: r.message_id, provider: r.provider, model: r.model,
      state: r.state as TaskState, error: opt(r.error), startedAt: r.started_at, finishedAt: opt(r.finished_at), ...(r.extra ? JSON.parse(r.extra) : {}),
      steps: steps.map((s) => ({
        id: s.id, taskId: s.task_id, seq: s.seq, kind: s.kind, title: s.title, status: s.status,
        callId: opt(s.call_id), input: opt(s.input), output: opt(s.output),
        startedAt: s.started_at, finishedAt: opt(s.finished_at), ...(s.extra ? JSON.parse(s.extra) : {}),
      })),
    };
  }
  saveStep(s: Step) {
    this.db.prepare(`INSERT INTO steps (id, task_id, seq, kind, title, status, call_id, input, output, started_at, finished_at, extra) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title, status = excluded.status,
        input = excluded.input, output = excluded.output, finished_at = excluded.finished_at, extra = excluded.extra`)
      .run(s.id, s.taskId, s.seq, s.kind, s.title, s.status, s.callId ?? null, s.input ?? null,
        s.output ?? null, s.startedAt, s.finishedAt ?? null, s.images?.length || s.note || s.reasoning ? JSON.stringify({ images: s.images, note: s.note, reasoning: s.reasoning }) : null);
  }
  // After a crash nothing is really running. Actions that had started get status "unknown":
  // they may have finished, so they are never run again automatically.
  // ---- background jobs ----
  saveJob(j: Job) { this.db.prepare('INSERT INTO jobs VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET state = excluded.state, job = excluded.job').run(j.id, j.conversationId, j.state, j.startedAt, JSON.stringify(j)); }
  getJob(id: string): Job | undefined { const r = this.db.prepare('SELECT job FROM jobs WHERE id = ?').get(id) as Row | undefined; return r && JSON.parse(r.job); }
  getJobs(conversationId: string): Job[] { return (this.db.prepare('SELECT job FROM jobs WHERE conversation_id = ? ORDER BY started_at, rowid').all(conversationId) as Row[]).map((r) => JSON.parse(r.job)); }
  interruptJobs(): Job[] {
    const lost = (this.db.prepare("SELECT job FROM jobs WHERE state = 'running'").all() as Row[]).map((r): Job => ({ ...JSON.parse(r.job), state: 'interrupted', endedAt: Date.now() }));
    for (const j of lost) this.saveJob(j);
    return lost;
  }

  markInterrupted(): number {
    const now = Date.now();
    const open = `(SELECT id FROM tasks WHERE state NOT IN ('COMPLETED','FAILED','CANCELLED','INTERRUPTED'))`;
    this.db.prepare(`UPDATE audit SET outcome = 'unknown' WHERE outcome = 'running'`).run();
    this.db.prepare(`UPDATE steps SET status = CASE WHEN status = 'running' AND call_id IS NOT NULL
      THEN 'unknown' ELSE 'cancelled' END, finished_at = ?
      WHERE status IN ('running','waiting') AND task_id IN ${open}`).run(now);
    return Number(this.db.prepare(`UPDATE tasks SET state = 'INTERRUPTED', finished_at = ? WHERE id IN ${open}`)
      .run(now).changes);
  }

  // ---- transcript ----
  addTranscript(conversationId: string, taskId: string, entry: ModelMessage): number {
    return Number(this.db.prepare('INSERT INTO transcript (conversation_id, task_id, entry) VALUES (?,?,?)')
      .run(conversationId, taskId, JSON.stringify(entry)).lastInsertRowid);
  }
  getTranscript(conversationId: string): { seq: number; taskId: string; entry: ModelMessage }[] {
    const rows = this.db.prepare('SELECT * FROM transcript WHERE conversation_id = ? ORDER BY seq')
      .all(conversationId) as Row[];
    const { shown } = this.shape(conversationId);
    const aside = new Set(shown && (this.db.prepare('SELECT id, message_id FROM tasks WHERE conversation_id = ?').all(conversationId) as Row[]).filter((t) => !shown.has(t.message_id)).map((t) => t.id));
    return rows.filter((r) => !aside.has(r.task_id)).map((r) => ({ seq: r.seq, taskId: r.task_id, entry: JSON.parse(r.entry) }));
  }

  // ---- the guard's record ----
  // False when this id was used before: the same request must never run twice.
  addAudit(a: AuditEntry): boolean {
    const added = this.db.prepare('INSERT OR IGNORE INTO audit VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(a.id, a.at, a.conversationId, a.taskId, a.tool, a.title, a.risk, a.mode, a.decision, a.reason, JSON.stringify(a.targets), a.outcome).changes === 1;
    this.db.exec('DELETE FROM audit WHERE id IN (SELECT id FROM audit ORDER BY at DESC LIMIT -1 OFFSET 2000)');
    return added;
  }
  endAudit(id: string, outcome: AuditEntry['outcome']) { this.db.prepare('UPDATE audit SET outcome = ? WHERE id = ?').run(outcome, id); }
  audit(only?: 'blocked'): AuditEntry[] {
    const rows = this.db.prepare(`SELECT * FROM audit ${only ? "WHERE decision IN ('blocked', 'declined')" : ''} ORDER BY at DESC, rowid DESC LIMIT 300`).all() as Row[];
    return rows.map((r) => ({ id: r.id, at: r.at, conversationId: r.conversation_id, taskId: r.task_id, tool: r.tool, title: r.title, risk: r.risk, mode: r.mode, decision: r.decision, reason: r.reason, targets: JSON.parse(r.targets), outcome: r.outcome }));
  }
  clearAudit() { this.db.exec('DELETE FROM audit'); }

  // The documents attached in a chat, or in all of them, with the versions that are put aside. `shown`: without those.
  docsOf(conversationId?: string, shown = false): DocRef[] {
    const now = shown && conversationId ? this.shape(conversationId).shown : undefined;
    const rows = this.db.prepare(`SELECT id, extra FROM messages WHERE extra LIKE '%"docs":%' ${conversationId ? 'AND conversation_id = ?' : ''} ORDER BY created_at`).all(...(conversationId ? [conversationId] : [])) as Row[];
    const all = rows.filter((r) => !now || now.has(r.id)).flatMap((r) => (JSON.parse(r.extra) as { docs?: DocRef[] }).docs ?? []);
    return [...new Map(all.map((d) => [d.id, d])).values()]; // versions of a question share theirs
  }
  // Every picture a chat uses, so they can be deleted with it.
  imagesOf(conversationId: string): ImageRef[] {
    return this.getMessages(conversationId, true).flatMap((m) => [...(m.images ?? []), ...(m.task?.steps.flatMap((s) => s.images ?? []) ?? [])]);
  }

  // ---- code workspace ----
  private toFile = (r: Row): WorkFile => ({ id: r.id, conversationId: r.conversation_id, name: r.name, path: opt(r.path), text: r.text, original: r.original, previous: opt(r.previous), by: r.made_by, createdAt: r.created_at, updatedAt: r.updated_at });
  getFiles(conversationId: string): WorkFile[] { return (this.db.prepare('SELECT * FROM files WHERE conversation_id = ? ORDER BY created_at, rowid').all(conversationId) as Row[]).map(this.toFile); }
  getFile(id: string): WorkFile | undefined { const r = this.db.prepare('SELECT * FROM files WHERE id = ?').get(id) as Row | undefined; return r && this.toFile(r); }
  saveFile(f: WorkFile) {
    this.db.prepare('INSERT INTO files VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET text = excluded.text, previous = excluded.previous, made_by = excluded.made_by, updated_at = excluded.updated_at')
      .run(f.id, f.conversationId, f.name, f.path ?? null, f.text, f.original, f.previous ?? null, f.by, f.createdAt, f.updatedAt);
  }
  deleteFile(id: string) { this.db.prepare('DELETE FROM files WHERE id = ?').run(id); }

  // ---- memory ----
  getMemories(): Memory[] {
    return (this.db.prepare('SELECT * FROM memories ORDER BY updated_at DESC, rowid DESC').all() as Row[])
      .map((r) => ({ id: r.id, text: r.text, kind: r.kind, by: r.made_by, from: opt(r.source), createdAt: r.created_at, updatedAt: r.updated_at }));
  }
  saveMemory(m: Memory) {
    this.db.prepare('INSERT INTO memories VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET text = excluded.text, kind = excluded.kind, made_by = excluded.made_by, updated_at = excluded.updated_at')
      .run(m.id, m.text, m.kind, m.by, m.from ?? null, m.createdAt, m.updatedAt);
  }
  deleteMemory(id: string) { this.db.prepare('DELETE FROM memories WHERE id = ?').run(id); }
  clearMemories() { this.db.exec('DELETE FROM memories'); }

  // ---- settings ----
  value<T>(key: string): T | undefined {
    const r = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as Row | undefined;
    return r && JSON.parse(r.value) as T;
  }
  drop(key: string) { this.db.prepare('DELETE FROM settings WHERE key = ?').run(key); }
  keep(key: string, value: unknown) {
    this.db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
  }
  getPermissions(): Permissions {
    const saved = this.value<Partial<Permissions>>('permissions');
    return { ...DEFAULT_PERMISSIONS, ...saved, rules: { ...DEFAULT_PERMISSIONS.rules, ...saved?.rules } };
  }
  savePermissions(patch: Partial<Permissions>): Permissions { const next = { ...this.getPermissions(), ...patch }; this.keep('permissions', next); return next; }
  getConnections(): CloudConnection[] { return this.value('connections') ?? []; }
  saveConnections(list: CloudConnection[]) { this.keep('connections', list); }
  getOwnSkills(): Record<string, string> { return this.value('skills') ?? {}; }
  saveOwnSkills(list: Record<string, string>) { this.keep('skills', list); }
  getMarket(): Record<string, Installed> { return this.value('market') ?? {}; }
  saveMarket(list: Record<string, Installed>) { this.keep('market', list); }
  getExtensions(): Record<string, ExtensionRecord> { return this.value('extensions') ?? {}; }
  saveExtensions(list: Record<string, ExtensionRecord>) { this.keep('extensions', list); }
  getCommunity(): Record<string, CommunityRecord> { return this.value('community') ?? {}; }
  saveCommunity(list: Record<string, CommunityRecord>) { this.keep('community', list); }
  getTests(): Record<string, SetupTest> { return this.value('tests') ?? {}; }
  saveTest(id: string, test: SetupTest) { this.keep('tests', { ...this.getTests(), [id]: test }); }
  getTerms(): SavedTerms { return this.value('terms') ?? {}; }
  saveTerms(s: SavedTerms) { this.keep('terms', s); }
  getSettings(): Settings {
    const { localThinking, ...saved } = this.value<Partial<Settings> & { localThinking?: boolean }>('settings') ?? {};
    // The old switch for local models became the six modes. What it did stays as it was.
    if (localThinking !== undefined && !isDepth(saved.depth)) saved.depth = localThinking ? 'medium' : 'none';
    if (saved.appearance) for (const k of ['light', 'dark'] as const) saved.appearance = { ...saved.appearance, [k]: FIRST_THEMES[saved.appearance[k]] ?? saved.appearance[k] };
    const d = DEFAULT_SETTINGS;
    // Groups are filled in one by one, so a setting added later gets its default.
    return {
      ...d, ...saved, appearance: { ...d.appearance, ...saved.appearance }, typography: { ...d.typography, ...saved.typography }, companion: { ...d.companion, ...saved.companion }, voice: { ...d.voice, ...saved.voice },
      limits: { ...d.limits, ...saved.limits }, memory: { ...d.memory, ...saved.memory }, tour: { ...d.tour, ...saved.tour },
    };
  }
  saveSettings(patch: Partial<Settings>): Settings {
    const next = { ...this.getSettings(), ...patch };
    this.keep('settings', next);
    return next;
  }
}

function snippet(text: string, query: string): string {
  const flat = text.replace(/[*`#|]+/g, '').replace(/\s+/g, ' ');
  const at = Math.max(0, flat.toLowerCase().indexOf(query.toLowerCase()) - 30);
  return (at > 0 ? '…' : '') + flat.slice(at, at + 110);
}
