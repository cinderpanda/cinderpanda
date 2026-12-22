// The kinds of things Ember can do, and the settings that decide which of them need the user.
// Used by the guard (which enforces them) and by the settings page (which shows them).

export type Mode = 'ask' | 'auto' | 'restricted';
// mode: do what the execution mode says. allow: may run by itself. ask: always ask. off: never.
export type Rule = 'mode' | 'allow' | 'ask' | 'off';
export type Risk = 'read-only' | 'low' | 'moderate' | 'high' | 'restricted' | 'blocked';
export const RISKS: Risk[] = ['read-only', 'low', 'moderate', 'high', 'restricted', 'blocked'];
export const RISK_LABEL: Record<Risk, string> = {
  'read-only': 'Read-only', low: 'Low risk', moderate: 'Moderate risk', high: 'High risk', restricted: 'Restricted', blocked: 'Blocked',
};

export const OPS = {
  'files.read': { group: 'Files', label: 'Read files and folders', note: 'By itself only inside the folders above' },
  'files.write': { group: 'Files', label: 'Create and change files', note: 'By itself only in folders where changes are allowed' },
  'files.delete': { group: 'Files', label: 'Delete files', note: 'Asks every time', always: true },
  secrets: { group: 'Files', label: 'Places that hold passwords or keys', note: 'Asks every time', always: true },
  'powershell.read': { group: 'PowerShell', label: 'Scripts that only look', note: 'Ember checks every command in the script first' },
  'powershell.run': { group: 'PowerShell', label: 'All other scripts', note: 'A script Ember can\'t fully check always asks' },
  'system.read': { group: 'This PC', label: 'Look at system information', note: 'Windows version, memory, installed apps, running programs' },
  'system.change': { group: 'This PC', label: 'Change Windows settings', note: 'Asks every time', always: true },
  software: { group: 'This PC', label: 'Install or remove programs', note: 'Asks every time', always: true },
  network: { group: 'This PC', label: 'Scripts that use the internet', note: 'The browser has its own settings' },
  'browser.open': { group: 'Browser', label: 'Open websites and search', note: 'Addresses on your own network ask first' },
  'browser.read': { group: 'Browser', label: 'Read pages and take screenshots', note: '' },
  'pictures.send': { group: 'Browser', label: 'Send screenshots to a cloud model', note: 'Only with your own API keys. Off: the model gets a description made on this PC, or only text' },
  'browser.act': { group: 'Browser', label: 'Click, type and fill in forms', note: 'Buying, sending and deleting always ask' },
  'browser.script': { group: 'Browser', label: 'Run code in a page', note: 'Asks every time', always: true },
  'browser.clipboard': { group: 'Clipboard', label: 'Let pages in Ember\'s browser copy', note: 'Pages can never read your clipboard', binary: true },
  'clipboard.write': { group: 'Clipboard', label: 'Put text on your clipboard', note: 'Replaces what you copied last' },
  'clipboard.read': { group: 'Clipboard', label: 'Read your clipboard', note: 'Asks every time and shows you the text', always: true },
  'roblox.read': { group: 'Roblox Studio (MCP)', label: 'Look at the open place', note: 'Objects, scripts, the Output window, screenshots' },
  'roblox.edit': { group: 'Roblox Studio (MCP)', label: 'Change scripts', note: 'Studio\'s Undo can take it back' },
  'roblox.play': { group: 'Roblox Studio (MCP)', label: 'Start and stop playtests', note: '' },
  'roblox.build': { group: 'Roblox Studio (MCP)', label: 'Build and change things in the place', note: 'Ember checks the code first. Deleting asks' },
  'roblox.run': { group: 'Roblox Studio (MCP)', label: 'Code Ember can\'t check, uploads and other places', note: 'Asks every time', always: true },
} as const satisfies Record<string, { group: string; label: string; note: string; always?: boolean; binary?: boolean }>;
export type Op = keyof typeof OPS;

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
  auto: { label: 'Automatic with safety checks', short: 'Automatic, checked', note: 'Looking things up and work inside your folders runs by itself after a safety check. Anything that could do harm, or that Ember can\'t fully check, asks you.' },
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
