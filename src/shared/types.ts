// Types shared by the core process, the Electron main process and the interface.

import type { CloudConnection } from './cloud.ts';
import type { AuditEntry, Mode, Permissions, Risk } from './permissions.ts';
import type { Depth, Effort, ThinkingLimits } from './thinking.ts';

export type TaskState =
  | 'THINKING'
  | 'WAITING_RELAY' // waiting for the user to paste a prompt and copy a reply
  | 'AWAITING_APPROVAL'
  | 'EXECUTING_TOOL'
  | 'FINALIZING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'INTERRUPTED'; // Ember closed while the task was running

export const FINAL_STATES: TaskState[] = ['COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED'];
export const isFinal = (s: TaskState) => FINAL_STATES.includes(s);

export type StepStatus = 'running' | 'waiting' | 'ok' | 'failed' | 'denied' | 'blocked' | 'cancelled' | 'unknown';
export type StepKind = 'thinking' | 'note' | 'relay' | 'system' | 'files' | 'powershell' | 'roblox' | 'skill' | 'model' | 'browser' | 'clipboard' | 'image' | 'plan';
// What a tool is doing, for the companion's animation.
export type Doing = 'searching' | 'reading' | 'coding' | 'executing';

// A picture Ember keeps for a chat. The file itself stays in Ember's data folder.
export interface ImageRef { id: string; name: string; mime: 'image/png' | 'image/jpeg'; width: number; height: number; temp?: boolean } // temp: deleted when the task ends
// A long paste or a text file, kept apart from what the user typed.
export interface TextPart { name: string; text: string }

export interface Step {
  id: string;
  taskId: string;
  seq: number;
  kind: StepKind;
  title: string;
  status: StepStatus;
  callId?: string;
  doing?: Doing; // only known while the task runs
  input?: string; // what was requested, e.g. the script
  output?: string; // what came back
  note?: string; // thinking: what the mode really meant for this model. Never what it thought
  images?: ImageRef[];
  startedAt: number;
  finishedAt?: number;
}

export interface PlanItem { text: string; state: 'open' | 'now' | 'done' }

export interface Task {
  id: string;
  conversationId: string;
  messageId: string;
  provider: string;
  model: string;
  state: TaskState;
  error?: string;
  depth?: Depth; // missing in tasks from before the six modes
  plan?: PlanItem[];
  usage?: { input: number; output: number }; // tokens, as the provider counted them
  waited?: number; // milliseconds spent waiting for the user
  startedAt: number;
  finishedAt?: number;
  steps: Step[];
}

export interface Message {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  intro?: string; // what the assistant said before it started using tools
  content: string;
  images?: ImageRef[];
  files?: TextPart[];
  createdAt: number;
  task?: Task;
}

export interface Conversation {
  id: string;
  title: string;
  provider: string;
  model: string;
  updatedAt: number;
  snippet?: string; // set on search results
}

export interface Approval {
  id: string;
  taskId: string;
  conversationId: string;
  stepId: string;
  tool: string;
  title: string;
  note: string; // one sentence about what is being asked
  preview: string;
  previewKind: 'script' | 'text' | 'diff';
  caution?: string;
  // Worked out by the guard, not by the model.
  mode: Mode;
  risk: Risk;
  reasons: string[]; // why it needs approval
  targets: string[];
  undo?: 'yes' | 'partly' | 'no';
  details: string; // the request exactly as it will be run
  grantLabel?: string; // set when this kind of action can be allowed for the rest of the conversation
  trustable: boolean; // this exact script can be allowed for good
}

export interface RelayRequest {
  taskId: string;
  conversationId: string;
  stepId: string;
  code: string; // every reply to this request must carry this code
  siteId: string;
  siteName: string;
  url: string;
  fresh: boolean; // true: start a new chat on the site
  round: number;
  size: number;
  images: ImageRef[]; // pictures the user should attach by hand
}

export interface Caps { tools: boolean; thinking: boolean; vision: boolean }
export interface ModelInfo { id: string; label: string; caps: Caps; efforts?: Effort[]; sizeGb?: number; params?: string; quant?: string; context?: number; free?: boolean; price?: [number, number] }

export interface ProviderStatus {
  id: string;
  label: string;
  kind: 'local' | 'relay' | 'cloud';
  brand?: string; // whose service it is, for the logo
  ready: boolean;
  installed: boolean;
  detail: string;
  help?: { text: string; url?: string }; // how to get it working
  models: ModelInfo[];
}

export interface Hardware { gpu?: string; vramGb: number; ramGb: number; diskGb?: number }
export type Category = 'local' | 'cloud' | 'coding' | 'reasoning' | 'general' | 'fast' | 'lightweight' | 'experimental';
export interface Fit { level: 'good' | 'tight' | 'slow' | 'no'; text: string; needsGb: number }

// One row of the model browser.
export interface ModelCard {
  provider: string;
  model: string;
  label: string;
  maker: string;
  runtime: string;
  ready: boolean; // can be used right now
  downloadable: boolean;
  categories: Category[];
  caps: Caps;
  strengths: string;
  limits: string;
  tested?: string; // what was really tried with Ember
  params?: string;
  quant?: string;
  sizeGb?: number;
  context?: number;
  efforts?: Effort[];
  free?: boolean;
  price?: [number, number];
  fit?: Fit;
}
export interface Download { model: string; status: string; percent?: number; error?: string }
export interface ModelLibrary { cards: ModelCard[]; runtimes: ProviderStatus[]; hardware: Hardware; downloads: Download[] }
export interface Target { provider: string; model: string }

// ---- connections and skills ----
export type ConnectionState = 'not-installed' | 'off' | 'connecting' | 'waiting' | 'connected' | 'error';
export interface ConnectionStatus {
  id: string;
  name: string;
  state: ConnectionState;
  detail: string;
  checks: { label: string; ok: boolean; help?: string }[];
  tools: { name: string; title: string; asks: boolean; core: boolean }[];
  places: { id: string; name: string }[];
}
// on: models can use it. A skill the user added starts switched off. text: only for those, so it can be read first.
export interface SkillInfo { name: string; description: string; custom: boolean; on: boolean; text?: string; connection?: string }

// ---- look and feel ----
export interface ThemeColors { bg: string; side: string; chat: string; bubble: string; reply: string; line: string; text: string; accent: string; accent2: string }
export interface Theme { id: string; name: string; group: string; dark: boolean; colors: ThemeColors }
export interface Appearance {
  light: string; // theme ids for light and dark mode
  dark: string;
  custom: Theme[];
  contrast: number; // 0 to 100, 50 is as designed
  radius: number;
  density: 'compact' | 'comfortable' | 'spacious';
}
export interface Typography {
  ui: string;
  read: string;
  code: string;
  uiSize: number;
  readSize: number;
  codeSize: number;
  weight: number;
  lineHeight: number;
}
export interface CustomFont { family: string; file: string }

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  provider: string;
  model: string;
  customInstructions: string;
  depth: Depth; // the thinking mode chosen in the message box
  newChatDepth: Depth | 'last'; // what a new chat starts with
  limits: ThinkingLimits;
  language: string; // 'system' or a language Ember has
  tour: { welcomed: boolean; again: boolean }; // again: show the welcome at the next start
  appearance: Appearance;
  typography: Typography;
  companion: { show: boolean; calm: boolean };
  roblox: boolean;
  keepScreenshots: boolean; // of Ember's browser, in the chat
  browserWidth: number; // share of the window, in percent
}

// The result of really trying a connection out, not of looking at settings.
export interface SetupTest { at: number; ok: boolean; summary: string; checks: { label: string; ok: boolean; help?: string }[] }

export type CoreEvent =
  | { type: 'permissions'; permissions: Permissions }
  | { type: 'setup-test'; id: string; test: SetupTest }
  | { type: 'conversations' }
  | { type: 'message'; message: Message }
  | { type: 'task'; task: Task }
  | { type: 'draft'; taskId: string; text: string }
  | { type: 'approval'; approval: Approval }
  | { type: 'approval-closed'; id: string; taskId: string }
  | { type: 'relay'; relay: RelayRequest }
  | { type: 'relay-closed'; taskId: string }
  | { type: 'download'; download: Download; done: boolean }
  | { type: 'models' };

export interface Decision { approvalId: string; choice: 'once' | 'conversation' | 'always' | 'deny' }

// Everything the interface may ask the core to do.
export interface Api {
  bootstrap(): { settings: Settings; permissions: Permissions; conversations: Conversation[]; approvals: Approval[]; relays: RelayRequest[] };
  conversations(p: { query?: string }): Conversation[];
  messages(p: { conversationId: string }): Message[];
  send(p: { conversationId?: string; text: string; images?: ImageRef[]; files?: TextPart[]; provider: string; model: string; depth?: Depth }): { conversationId: string };
  cancel(p: { taskId: string }): void;
  resume(p: { taskId: string; target?: Target; depth?: Depth }): void;
  // Changes the model in charge of a running task. The next message's model is separate.
  switchModel(p: { taskId: string; target: Target }): void;
  suggestModel(p: { taskId: string }): { target: Target; label: string; why: string } | null;
  decide(p: Decision): void;
  relayReply(p: { taskId: string; text: string; manual: boolean }): { accepted: boolean; reason?: string };
  relayPrompt(p: { taskId: string; fresh?: boolean }): { text: string; url: string };
  rename(p: { conversationId: string; title: string }): void;
  remove(p: { conversationId: string }): void;
  exportMarkdown(p: { conversationId: string }): { name: string; text: string };
  providers(): ProviderStatus[];
  library(): ModelLibrary;
  download(p: { model: string }): void;
  cancelDownload(p: { model: string }): void;
  deleteModel(p: { model: string }): void;
  useOwnSkill(p: { name: string; on: boolean }): void;
  connections(p: { retry?: boolean }): { connections: ConnectionStatus[]; skills: SkillInfo[] };
  fonts(): { installed: string[]; custom: CustomFont[] };
  importFont(p: { path: string }): CustomFont;
  fontData(p: { file: string }): Uint8Array;
  removeFont(p: { file: string }): void;
  saveSettings(p: Partial<Settings>): Settings;
  addImage(p: { name: string; data: Uint8Array }): ImageRef;
  keepImage(p: { image: ImageRef }): void;
  imageData(p: { image: ImageRef }): Uint8Array;
  // Only the window can call these. No tool has a way to reach them.
  savePermissions(p: Partial<Permissions>): Permissions;
  audit(p: { only?: 'blocked' }): AuditEntry[];
  clearAudit(): void;
  guides(): { tests: Record<string, SetupTest>; ocr: string[] };
  testSetup(p: { id: string }): SetupTest;
  // Cloud connections. A key goes from the window to the main process, never through here.
  cloud(): CloudConnection[];
  connectCloud(p: import('./cloud.ts').NewConnection & { id: string; slot?: string; ending: string }): CloudConnection; // only the main process
  removeCloud(p: { id: string }): void; // only the main process
  refreshCloud(p: { id: string }): CloudConnection;
  showCloudModels(p: { id: string; shown: string[] }): CloudConnection;
  addCloudModel(p: { id: string; model: string }): CloudConnection;
  startRelayTest(p: { site: string }): { taskId: string };
}
export type ApiMethod = keyof Api;
