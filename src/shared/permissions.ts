// The kinds of things Cinderpanda can do, and the settings that decide which of them need the user.
// Used by the guard (which enforces them) and by the settings page (which shows them).

export type Mode = 'ask' | 'auto' | 'restricted';
// mode: do what the execution mode says. allow: may run by itself. ask: always ask. off: never.
export type Rule = 'mode' | 'allow' | 'ask' | 'off';
export type Risk = 'read-only' | 'low' | 'moderate' | 'high' | 'restricted' | 'blocked';
export const RISKS: Risk[] = ['read-only', 'low', 'moderate', 'high', 'restricted', 'blocked'];
export const RISK_LABEL: Record<Risk, string> = {
  'read-only': 'Read-only', low: 'Low risk', moderate: 'Moderate risk', high: 'High risk', restricted: 'Restricted', blocked: 'Blocked',
};

// usual: what happens in Automatic when the user chose nothing else. danger: what can go wrong when it
// may run without asking; the user has to accept that first. was: the wider permission it was split
// from, whose "ask" and "never" still count until the user chooses something here.
export interface OpInfo { group: string; label: string; note: string; always?: boolean; binary?: boolean; usual?: 'alone' | 'checked' | 'asks'; danger?: string; was?: string }

export const OPS = {
  'files.read': { group: 'Files', label: 'Read files and folders', note: 'By itself only inside the folders above' },
  'files.write': { group: 'Files', label: 'Create and change files', note: 'By itself only in folders where changes are allowed' },
  'files.delete': { group: 'Files', label: 'Delete files', note: 'Asks every time', always: true },
  secrets: { group: 'Files', label: 'Places that hold passwords or keys', note: 'Asks every time', always: true },
  'powershell.read': { group: 'PowerShell', label: 'Scripts that only look', note: 'Cinderpanda checks every command in the script first' },
  'powershell.run': { group: 'PowerShell', label: 'All other scripts', note: 'A script Cinderpanda can\'t fully check always asks' },
  'system.read': { group: 'This PC', label: 'Look at system information', note: 'Windows version, memory, installed apps, running programs' },
  'system.change': { group: 'This PC', label: 'Change Windows settings', note: 'Asks every time', always: true },
  software: { group: 'This PC', label: 'Install or remove programs', note: 'Asks every time', always: true },
  'remote.see': { group: 'Remote Control', label: 'See open windows and what is in them', note: 'Only names, texts and buttons. Never what is in a password field' },
  'remote.control': { group: 'Remote Control', label: 'Control windows, mouse and keyboard', note: 'Shows you the whole plan first. Risky steps always ask', usual: 'asks', danger: 'The AI could click and type in your programs without showing you the plan first. Only risky steps, such as deleting or sending, would still ask.' },
  'guide.see': { group: 'Pawsteps', label: 'Read the window you need help with', note: 'Only names and texts, and only when you ask for help. If a program keeps them from Windows, the words are read from a picture of its window, on your PC', usual: 'asks', danger: 'The AI could read the window you used last without asking you first. With a cloud model, its texts leave your PC.' },
  'extension.look': { group: 'Extensions', label: 'Look things up with extensions', note: 'Asks the first time in a chat if the extension uses the internet', usual: 'checked' },
  'extension.act': { group: 'Extensions', label: 'Change, send or save things with extensions', note: 'Shows you exactly what is sent to the extension', usual: 'asks', danger: 'The AI could change or send things through an extension without showing you first.' },
  network: { group: 'This PC', label: 'Scripts that use the internet', note: 'The browser has its own settings' },
  'browser.open': { group: 'Browser', label: 'Open websites and search', note: 'Addresses on your own network ask first' },
  'browser.read': { group: 'Browser', label: 'Read pages and take screenshots', note: '' },
  'pictures.send': { group: 'Browser', label: 'Send screenshots to a cloud model', note: 'Only with your own API keys. Off: the model gets a description made on this PC, or only text' },
  'browser.act': { group: 'Browser', label: 'Click, type and fill in forms', note: 'Buying, sending and deleting always ask' },
  'browser.script': { group: 'Browser', label: 'Run code in a page', note: 'Asks every time', always: true },
  'browser.clipboard': { group: 'Clipboard', label: 'Let pages in Cinderpanda\'s browser copy', note: 'Pages can never read your clipboard', binary: true },
  'clipboard.write': { group: 'Clipboard', label: 'Put text on your clipboard', note: 'Replaces what you copied last' },
  'clipboard.read': { group: 'Clipboard', label: 'Read your clipboard', note: 'Asks every time and shows you the text', always: true },
  'roblox.read': { group: 'Roblox Studio (MCP)', label: 'Look at the open place', note: 'Objects, scripts, the Output window, screenshots', usual: 'alone' },
  'roblox.edit': { group: 'Roblox Studio (MCP)', label: 'Change scripts', note: 'Studio\'s Undo can take it back', usual: 'checked', danger: 'Scripts that reach the internet or ask players to buy something would also be written without asking you.' },
  'roblox.play': { group: 'Roblox Studio (MCP)', label: 'Start and stop playtests', note: 'Runs the game in Studio, only on this PC', usual: 'alone' },
  'roblox.build': { group: 'Roblox Studio (MCP)', label: 'Build and change things in the place', note: 'Cinderpanda checks the code first', usual: 'checked', danger: 'A mistake by the AI could change many things in your place at once.', was: 'roblox.run' },
  'roblox.delete': { group: 'Roblox Studio (MCP)', label: 'Delete things in the place', note: 'Studio\'s Undo brings them back until you close the place', usual: 'asks', danger: 'The AI could delete the wrong thing. After you close the place, Undo can\'t bring it back.', was: 'roblox.build' },
  'roblox.insert': { group: 'Roblox Studio (MCP)', label: 'Insert things from the Creator Store', note: 'Cinderpanda looks through their scripts and switches off suspicious ones', usual: 'checked', danger: 'Things made by strangers can contain harmful scripts, and Cinderpanda\'s check can miss some.', was: 'roblox.build' },
  'roblox.generate': { group: 'Roblox Studio (MCP)', label: 'Make things with Roblox\'s AI', note: 'Sends the description to Roblox, which may keep the result in your account', usual: 'asks', danger: 'Descriptions would go to Roblox, and results could be kept in your account, without asking you.', was: 'roblox.build' },
  'roblox.save': { group: 'Roblox Studio (MCP)', label: 'Save the place', note: 'Replaces the last saved version. It does not publish the game', usual: 'asks', danger: 'A mistake by the AI could replace your last good version.', was: 'roblox.build' },
  'roblox.upload': { group: 'Roblox Studio (MCP)', label: 'Upload to Roblox and change live games', note: 'Asks every time', always: true, was: 'roblox.run' },
  'roblox.place': { group: 'Roblox Studio (MCP)', label: 'Open and close places', note: 'Asks every time. Changes that were not saved could be lost', always: true, was: 'roblox.run' },
  'roblox.run': { group: 'Roblox Studio (MCP)', label: 'Code Cinderpanda can\'t check, plugins and unknown tools', note: 'Asks every time', always: true },
} as const satisfies Record<string, OpInfo>;
export type Op = keyof typeof OPS;
export const infoOf = (op: Op): OpInfo => OPS[op];

// The rule that counts for an action. The guard and the settings page both use this one.
export function ruleOf(rules: Permissions['rules'], op: Op): Rule {
  const own = rules[op];
  if (own) return own;
  const { was, always } = infoOf(op);
  const wider = was ? ruleOf(rules, was as Op) : 'mode';
  return wider === 'off' || (wider === 'ask' && !always) ? wider : 'mode'; // an "allow" is never passed on
}

// What happens when the AI wants to do something, for showing it to the user. `strict` is a tool
// that carries a high risk, so it asks whatever the rule is.
export type Standing = 'alone' | 'checked' | 'asks' | 'never';
export function standing(p: Pick<Permissions, 'mode' | 'rules'>, op: Op, strict = false): Standing {
  const rule = ruleOf(p.rules, op);
  const { always, usual = 'asks' } = infoOf(op);
  if (rule === 'off') return 'never';
  if (strict || always || p.mode === 'ask' || rule === 'ask') return 'asks';
  if (rule === 'allow') return usual === 'asks' ? 'alone' : usual;
  return p.mode === 'restricted' ? 'asks' : usual;
}

// Actions that would now run without asking, although something can go wrong. The core saves them
// only together with the user's word that they accept it.
export const newlyRisky = (before: Permissions['rules'], next: Permissions['rules']): Op[] =>
  (Object.keys(OPS) as Op[]).filter((op) => infoOf(op).danger && next[op] === 'allow' && before[op] !== 'allow');

export interface Workspace { path: string; write: boolean }
export interface Trusted { script: string; reason: string; at: number }

export interface Permissions {
  mode: Mode;
  rules: Partial<Record<Op, Rule>>;
  workspaces: Workspace[];
  trusted: Trusted[]; // exact scripts the user allowed for good, for example a test run
}
export const DEFAULT_PERMISSIONS: Permissions = { mode: 'auto', rules: { 'browser.clipboard': 'off' }, workspaces: [], trusted: [] };

export const MODES: Record<Mode, { label: string; short: string; note: string }> = {
  ask: { label: 'Ask every time', short: 'Asks every time', note: 'Nothing runs until you approve it, not even looking something up. The slowest and most transparent.' },
  auto: { label: 'Automatic with safety checks', short: 'Automatic, checked', note: 'Looking things up and work inside your folders runs by itself after a safety check. Anything that could do harm, or that Cinderpanda can\'t fully check, asks you.' },
  restricted: { label: 'Only what I allow', short: 'Only what you allow', note: 'Runs only the actions you set to Allow below. Everything else asks you.' },
};

export interface AuditEntry {
  id: string; // execution id
  at: number;
  conversationId: string;
  taskId: string;
  tool: string;
  title: string;
  risk: Risk;
  mode: Mode;
  decision: 'allowed' | 'approved' | 'declined' | 'blocked';
  reason: string;
  targets: string[];
  outcome: 'not-run' | 'running' | 'ok' | 'failed' | 'cancelled' | 'unknown';
}
