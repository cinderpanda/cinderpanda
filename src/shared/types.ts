// Types shared by the core process, the Electron main process and the interface.

import type { VoiceInfo, VoiceModel, VoiceSettings } from './voice.ts';
import type { TermsState } from './terms.ts';
import type { Auth, Checks, Site, SiteConfig, SiteInfo } from './website.ts';
import type { CloudConnection } from './cloud.ts';
import type { AuditEntry, Mode, Op, Permissions, Risk } from './permissions.ts';
import type { Depth, Effort, ThinkingLimits } from './thinking.ts';

export type TaskState =
  | 'THINKING'
  | 'WAITING_RELAY' // waiting for the user to paste a prompt and copy a reply, or to sign in to a website
  | 'AWAITING_APPROVAL'
  | 'EXECUTING_TOOL'
  | 'FINALIZING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'INTERRUPTED'; // Cinderpanda closed while the task was running

export const FINAL_STATES: TaskState[] = ['COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED'];
export const isFinal = (s: TaskState) => FINAL_STATES.includes(s);

export type StepStatus = 'running' | 'waiting' | 'ok' | 'failed' | 'denied' | 'blocked' | 'cancelled' | 'unknown';
export type StepKind = 'extension' | 'thinking' | 'note' | 'relay' | 'system' | 'files' | 'powershell' | 'roblox' | 'skill' | 'model' | 'browser' | 'clipboard' | 'image' | 'plan' | 'memory';
// What a tool is doing, for the companion's animation.
export type Doing = 'searching' | 'reading' | 'coding' | 'executing';

// A picture Cinderpanda keeps for a chat. The file itself stays in Cinderpanda's data folder.
export interface ImageRef { id: string; name: string; mime: 'image/png' | 'image/jpeg'; width: number; height: number; temp?: boolean } // temp: deleted when the task ends
// A long paste or a text file, kept apart from what the user typed.
export interface TextPart { name: string; text: string }
// A document the user attached. Cinderpanda keeps a copy; `count` is its pages, sheets or slides.
export type DocKind = 'pdf' | 'word' | 'sheet' | 'slides' | 'csv';
export interface DocRef { id: string; name: string; kind: DocKind; size: number; count?: number; scan?: boolean }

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
  note?: string; // thinking: what the mode really meant for this model
  reasoning?: string; // only what the provider offers people to read, and only if the user switched it on
  images?: ImageRef[];
  startedAt: number;
  finishedAt?: number;
}

export interface PlanItem { text: string; state: 'open' | 'now' | 'done' }

// What Cinderpanda keeps about a task apart from the conversation, so the goal can't get lost.
export interface TaskNotes {
  goal: string; // the request in the user's words
  done: string[];
  found: string[]; // discoveries and decisions the model wrote down
  failed: string[]; // what didn't work, and why
  changed?: string[]; // actions that may have changed something, from the moment they start. Missing in older tasks
  aside?: string[]; // tasks in versions of the chat that aren't shown, whose changes this task was told about
  rounds: number; // model replies used, and allowed
  of: number;
}

// Older tasks only know everything they did, so that has to do.
export const changedBy = (t?: Task): string[] => t?.notes?.changed ?? t?.notes?.done ?? [];

// What a model on this PC took, measured while it worked. Missing values could not be measured.
export interface LocalUse {
  replies: number; input: number; output: number; // tokens
  ms: number; // from the question to the last word, summed up
  readMs?: number; writeMs?: number; // the program's own times for reading the question and for writing
  cpuMs?: number; // processor time of the model's program, over all cores
  gpuMs?: number; // time the graphics card was busy, whatever kept it busy
  gpuSeenMs?: number; // how long the card was watched, to get an average
  ramPeakGb?: number; vramPeakGb?: number; // highest seen: the program's memory, and the card's as a whole
  wattHours?: number; // of the graphics card
}
// One look at the PC while a local model works.
export interface Load {
  taskId: string; conversationId: string; engine: string;
  cpu?: number; gpu?: number; // percent
  ramGb?: number; ramOfGb?: number; vramGb?: number; vramOfGb?: number;
  gpuMemory?: number; // how busy the card's memory is, in percent. Not how full
  engineCpu?: number; engineRamGb?: number; // the model's program alone
  watts?: number; celsius?: number;
  tokens: number; perSecond?: number; // of the reply being written, counted as it arrives
}

export interface Task {
  id: string;
  conversationId: string;
  messageId: string;
  provider: string;
  model: string;
  state: TaskState;
  error?: string;
  depth?: Depth; // missing in tasks from before the six modes
  auto?: boolean; // Cinderpanda chose the mode and may raise it
  work?: Depth; // how thoroughly to work, where the model has no thinking level for it
  plan?: PlanItem[];
  notes?: TaskNotes;
  unfinished?: string; // it ended with an answer, but at a limit. Says which one
  usage?: { input: number; output: number; readMs?: number; writeMs?: number }; // tokens, as the provider counted them, and its own times
  use?: LocalUse;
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
  docs?: DocRef[];
  createdAt: number;
  task?: Task;
  versions?: { ids: string[]; at: number }; // of a question that was edited or answered again: all of them, oldest first, and which one this is
}

// A file in the code workspace of a chat. path: it is a real file on this PC. Without it, the file
// exists only in the chat. original: what it was when the chat first touched it.
export interface WorkFile {
  id: string; conversationId: string; name: string; path?: string;
  text: string; original: string; previous?: string; // previous: before the last change
  by: 'cinderpanda' | 'user'; // who changed it last
  createdAt: number; updatedAt: number;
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
  previewKind: 'script' | 'text' | 'diff' | 'steps'; // steps: one per line
  facts?: string[]; // what to know before saying yes, such as what gets lost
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

// What of a model's reasoning the user may look at. summary: written by the provider for people to
// read. notes: what a model on this PC wrote down while thinking. Missing: nothing is offered.
export type ReasoningKind = 'summary' | 'notes';
export interface Caps { tools: boolean; thinking: boolean; vision: boolean }
export interface ModelInfo { id: string; label: string; caps: Caps; efforts?: Effort[]; reasoning?: ReasoningKind; lock?: string; checking?: boolean; sizeGb?: number; params?: string; quant?: string; context?: number; free?: boolean; price?: [number, number]; setup?: boolean }

export interface ProviderStatus {
  id: string;
  label: string;
  kind: 'local' | 'relay' | 'cloud' | 'website'; // website: the user's own AI website, used through its page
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

// Whether a model keeps chats on this PC, and what was really checked.
export interface SafetyPoint { kind: 'good' | 'note' | 'warn'; text: string }
export interface Safety { stays: 'here' | 'leaves' | 'unknown'; points: SafetyPoint[] }
export interface ModelFound { model: string; sizeGb: number; safety: Safety } // looked up, not downloaded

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
  tested?: string; // what was really tried with Cinderpanda
  params?: string;
  quant?: string;
  sizeGb?: number;
  context?: number;
  efforts?: Effort[];
  reasoning?: ReasoningKind;
  lock?: string; // why the user's key can't use it
  free?: boolean;
  price?: [number, number];
  fit?: Fit;
  safety: Safety;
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
  tools: { name: string; title: string; op: Op; asks: boolean; core: boolean }[]; // asks: whatever the user allows
  places: { id: string; name: string }[];
}
// on: models can use it. A skill the user added starts switched off. text: only for those, so it can be read first.
export interface SkillInfo { name: string; description: string; custom: boolean; on: boolean; text?: string; connection?: string; reviewed?: string; withdrawn?: boolean; unverified?: string } // the last three: see standing() in market.ts and community.ts

// A skill in the marketplace. With a source it is an unverified one from GitHub, and nobody has reviewed it.
export interface SkillSource { id: string; url: string; commit: string; others: number; loaded: boolean } // others: files Cinderpanda did not load. loaded: its files are here to install
export interface ExtensionTool { name: string; title: string; description: string; changes: boolean } // changes: it changes, sends or saves something
export interface SkillListing {
  kind?: 'extension'; tools?: ExtensionTool[]; sites?: string[]; storage?: boolean; withdrawn?: boolean; // only extensions. sites: all it can reach. withdrawn: no longer on the list, so it never runs
  name: string; description: string; version: string; developer: string; license: string;
  title?: string; category?: string; // how the name is shown, and the kind of skill
  reviewedAt?: string; notes?: string; github?: string; page?: string; // only reviewed ones. The notes are the reviewer's, github the account of the publisher, page the reviewed version in the repository of the skill
  source?: SkillSource;
  connection?: string; ops: Op[]; // the tool group it brings, and the permissions behind it
  triggers: string[]; text: string; readme: string; icon?: string; preview?: string; previewLater?: boolean; video?: string; size: number; disk: number; // bytes
  state: 'new' | 'installed' | 'update' | 'changed'; // changed: the installed file is no longer what was reviewed
  on: boolean; installedVersion?: string;
}
export interface MarketInfo { listings: SkillListing[]; left: number; waiting: number; extensions: { listings: SkillListing[]; left: number; waiting: number }; unverified: SkillListing[]; voice: VoiceInfo; updated: string; checkedAt?: number } // left: not shown, because their files are not the reviewed ones. waiting: not loaded from GitHub yet. updated: the date in the official list, checkedAt: when GitHub last answered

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

// ---- memory across chats ----
// model: what the kind is called for the model. The labels are for the settings page.
export const MEMORY_KINDS = {
  wish: { label: 'How you want Cinderpanda to work', model: 'a standing preference or instruction' },
  project: { label: 'Projects', model: 'something the user is working on' },
  setup: { label: 'Your setup', model: 'devices, programs, configuration' },
  decision: { label: 'Decisions', model: 'something the user settled on' },
  fact: { label: 'Other', model: 'anything else that lasts' },
} as const;
export type MemoryKind = keyof typeof MEMORY_KINDS;
export interface Memory { id: string; text: string; kind: MemoryKind; by: 'cinderpanda' | 'user'; from?: string; createdAt: number; updatedAt: number } // from: the chat it came from
export interface MemorySettings {
  on: boolean;
  auto: boolean; // Cinderpanda may add memories by itself
  cloud: boolean; // memories may go to cloud models and websites
  focus: string; // what the user wants remembered, in their words
  never: string; // and what not
}
// What one chat has used so far.
export interface ChatUse { local?: LocalUse; cloud?: { replies: number; input: number; output: number } }

// What a model is told before the chat: Cinderpanda's persona and the skills, only the skills, or nothing.
export const PROMPT_MODES = ['full', 'skills', 'none'] as const;
export type PromptMode = (typeof PROMPT_MODES)[number];

// A script that runs beside the chat.
export interface Job {
  id: string; conversationId: string; number: number; title: string; script: string;
  state: 'running' | 'done' | 'failed' | 'stopped' | 'interrupted'; // interrupted: Cinderpanda closed
  output: string; // the end of it
  startedAt: number; endedAt?: number;
  told?: boolean; // the model knows how it ended
  dismissed?: boolean; // the user has seen it
}
export interface Working { tasks: string[]; jobs: string[] } // the chats where something runs right now
export const CLOSING = ['busy', 'always', 'never'] as const;

export interface Settings {
  closing: (typeof CLOSING)[number]; // when closing the window leaves Cinderpanda in the tray
  awake: boolean; // keep this PC from sleeping while something runs
  theme: 'system' | 'light' | 'dark';
  provider: string;
  model: string;
  customInstructions: string;
  systemPrompt: PromptMode;
  depth: Depth; // the thinking mode chosen in the message box
  autoDepth: boolean; // Cinderpanda fits the thinking mode to each message
  newChatDepth: Depth | 'last'; // what a new chat starts with
  limits: ThinkingLimits;
  language: string; // 'system' or a language Cinderpanda has
  tour: { welcomed: boolean; again: boolean }; // again: show the welcome at the next start
  appearance: Appearance;
  typography: Typography;
  companion: { show: boolean; calm: boolean };
  fadeText: boolean; // words of an answer fade in while it is written
  roblox: boolean;
  keepScreenshots: boolean; // of Cinderpanda's browser, in the chat
  reasoning: boolean; // show what providers offer about a model's reasoning
  monitor: boolean; // show what a local model uses while it works
  memory: MemorySettings;
  browserWidth: number; // share of the window, in percent
  voice: VoiceSettings;
  experimental: boolean; // features that are not finished. Counts from the next start
}

// The result of really trying a connection out, not of looking at settings.
export interface SetupTest { at: number; ok: boolean; summary: string; checks: { label: string; ok: boolean; help?: string }[] }

// A PDF beside the chat. The window only knows its name and gets pictures of its pages.
export interface OpenDocument { id: string; conversationId: string; name: string; pages: number; version: number }
export interface PagePicture { page: number; width: number; height: number; data: Uint8Array }

export type CoreEvent =
  | { type: 'permissions'; permissions: Permissions }
  | { type: 'replaced'; conversationId: string; ids: string[] } // messages that now belong to an earlier version
  | { type: 'job'; job: Job }
  | { type: 'working'; working: Working }
  | { type: 'terms' } // newer ones arrived from the website
  | { type: 'install'; name: string; kind?: 'extension'; done?: number } // how many bytes of a download are here, or nothing once it is over
  | { type: 'market' } // the list of verified skills changed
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
  | { type: 'models' }
  | { type: 'document'; document: OpenDocument; show: boolean; page?: number } // show: the user asked to see it
  | { type: 'load'; load: Load | null } // null: no local model is working any more
  | { type: 'file'; file: WorkFile }
  | { type: 'file-gone'; id: string; conversationId: string }
  | { type: 'memories' }
  | { type: 'sites'; sites: SiteInfo[] }
  | { type: 'site-wait'; wait: SiteWait }
  | { type: 'site-go'; taskId: string }; // the waiting is over

// A task that waits until the user has signed in to a website.
export interface SiteWait { taskId: string; conversationId: string; site: string; name: string; person: boolean } // person: a code or a check for robots, not a sign-in

export interface Decision { approvalId: string; choice: 'once' | 'conversation' | 'always' | 'deny' }

// Everything the interface may ask the core to do.
export interface Api {
  bootstrap(): { settings: Settings; permissions: Permissions; conversations: Conversation[]; approvals: Approval[]; relays: RelayRequest[]; working: Working; sites: SiteInfo[]; waits: SiteWait[]; experimental: boolean }; // experimental: whether those features are on since the start
  conversations(p: { query?: string }): Conversation[];
  messages(p: { conversationId: string }): Message[];
  // replaces: the question in this chat that the text takes the place of. Its attachments stay, and the old version is kept.
  send(p: { conversationId?: string; replaces?: string; text: string; images?: ImageRef[]; files?: TextPart[]; docs?: DocRef[]; provider: string; model: string; depth?: Depth }): { conversationId: string };
  cancel(p: { taskId: string }): void;
  setExperimental(p: { on: boolean; anyway?: boolean }): { busy: boolean }; // busy: something is running, so nothing was changed. Only the main process, which restarts the app
  // The AI websites the user added. Their browser sessions belong to the main process.
  sites(): SiteInfo[];
  addSite(p: { url: string; name: string; accepted?: boolean; config?: SiteConfig }): SiteInfo; // config: from a file. accepted: the user read that the website's terms may forbid this
  saveSite(p: { id: string; patch: Partial<Site>; accepted?: boolean }): SiteInfo;
  duplicateSite(p: { id: string; name: string }): SiteInfo;
  removeSite(p: { id: string }): void; // only the main process, after it has cleared the session
  noteSite(p: { id: string; auth?: Auth; checks?: Checks; opened?: number; fresh?: boolean }): void; // only the main process
  siteLogo(p: { id: string }): string | undefined; // as a data address
  saveSiteLogo(p: { id: string; data: Uint8Array }): SiteInfo;
  resume(p: { taskId: string; target?: Target; depth?: Depth }): void;
  // Changes the model in charge of a running task. The next message's model is separate.
  switchModel(p: { taskId: string; target: Target }): void;
  useModel(p: { conversationId: string; target: Target }): void; // the model for the next message of a chat
  suggestModel(p: { taskId: string }): { target: Target; label: string; why: string } | null;
  decide(p: Decision): void;
  relayReply(p: { taskId: string; text: string; manual: boolean }): { accepted: boolean; reason?: string };
  relayPrompt(p: { taskId: string; fresh?: boolean }): { text: string; url: string };
  rename(p: { conversationId: string; title: string }): void;
  jobs(p: { conversationId: string }): Job[];
  stopJob(p: { id: string }): void;
  dismissJob(p: { id: string }): void;
  stopWork(): void; // every task and every background job
  showVersion(p: { messageId: string }): Message[]; // goes to another version of a question, and returns the chat as it is then
  remove(p: { conversationId: string }): void;
  exportMarkdown(p: { conversationId: string }): { name: string; text: string };
  // The code workspace. Only the user's own changes come this way. base: the text they started from.
  files(p: { conversationId: string }): WorkFile[];
  addFile(p: { conversationId: string; name: string }): WorkFile;
  saveFile(p: { id: string; text: string; base?: string }): WorkFile;
  undoFile(p: { id: string }): WorkFile;
  removeFile(p: { id: string }): void;
  documents(p: { conversationId: string }): OpenDocument[];
  documentPages(p: { id: string; pages: number[]; width: number }): PagePicture[];
  closeDocument(p: { id: string }): void;
  addDocument(p: { name: string; data: Uint8Array; origin?: string }): DocRef;
  showAttached(p: { conversationId: string; id: string }): void; // opens an attached PDF beside the chat
  providers(): ProviderStatus[];
  library(): ModelLibrary;
  lookUpModel(p: { model: string }): ModelFound;
  download(p: { model: string }): void;
  cancelDownload(p: { model: string }): void;
  deleteModel(p: { model: string }): void;
  market(): MarketInfo;
  installVoice(p: { model: VoiceModel }): MarketInfo; // downloads the speech program and this model, and leaves the microphone off
  cancelVoice(): void;
  removeVoice(p: { model?: VoiceModel }): MarketInfo; // without a model: all of it
  detectSpeech(p: { audio: Uint8Array }): { language: string; sure: number } | undefined; // 16 bits, 16,000 a second
  writeSpeech(p: { audio: Uint8Array; language: string }): string;
  loadPreview(p: { name: string; kind?: 'extension' }): MarketInfo; // the picture on its page
  installSkill(p: { name: string }): MarketInfo; // downloads and copies the files, and leaves the skill switched off
  removeSkill(p: { name: string }): MarketInfo;
  // Unverified skills from GitHub. accepted: the user read the warning and agreed. Without it nothing is loaded or installed.
  installExtension(p: { name: string }): MarketInfo; // downloads and copies the files, and leaves it switched off
  removeExtension(p: { name: string }): MarketInfo;
  useExtension(p: { name: string; on: boolean; accepted?: boolean }): MarketInfo; // accepted: the user read the warning
  checkRepo(p: { url: string; accepted: boolean }): { id?: string; problems: string[]; market: MarketInfo };
  installUnverified(p: { id: string; accepted: boolean }): MarketInfo;
  removeUnverified(p: { id: string }): MarketInfo;
  useOwnSkill(p: { name: string; on: boolean; accepted?: boolean }): void; // accepted: the user read the warning a skill that controls the PC needs
  connections(p: { retry?: boolean }): { connections: ConnectionStatus[]; skills: SkillInfo[] };
  fonts(): { installed: string[]; custom: CustomFont[] };
  importFont(p: { path: string }): CustomFont;
  fontData(p: { file: string }): Uint8Array;
  removeFont(p: { file: string }): void;
  saveSettings(p: Partial<Settings>): Settings;
  terms(): TermsState;
  acceptTerms(p: { updated: string }): TermsState; // the date of the ones that were shown
  addImage(p: { name: string; data: Uint8Array }): ImageRef;
  keepImage(p: { image: ImageRef }): void;
  imageData(p: { image: ImageRef }): Uint8Array;
  // Only the window can call these. No tool has a way to reach them.
  savePermissions(p: Partial<Permissions> & { accepted?: Op[] }): Permissions; // accepted: risky actions whose warning the user agreed to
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
  checkCloudModel(p: { id: string; model: string }): CloudConnection; // tries one model out again
  chatUse(p: { conversationId: string }): ChatUse;
  memories(): Memory[];
  saveMemory(p: { id?: string; text: string; kind?: MemoryKind }): Memory;
  deleteMemory(p: { id: string }): void;
  clearMemories(): void;
  startRelayTest(p: { site: string }): { taskId: string };
}
export type ApiMethod = keyof Api;
