// Code files of a chat: which language a file is in, and how code in an answer becomes a file.
// Used by the core, which keeps the files, and by the window, which shows an answer being written.
import { FIRST_FILE_MARK } from './first-name.ts';

const BY_END: Record<string, string> = {
  lua: 'lua', luau: 'luau', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python', html: 'html', htm: 'html', css: 'css', scss: 'scss', less: 'less', json: 'json',
  md: 'markdown', sh: 'bash', bash: 'bash', ps1: 'powershell', bat: 'bat', cmd: 'bat', c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', cc: 'cpp', cs: 'csharp', java: 'java', kt: 'kotlin', swift: 'swift', go: 'go', rs: 'rust', php: 'php', rb: 'ruby', r: 'r',
  sql: 'sql', xml: 'xml', svg: 'xml', yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini', pl: 'perl', vb: 'vbnet', diff: 'diff', graphql: 'graphql', txt: 'text',
};
const NAMES: Record<string, string> = {
  lua: 'Lua', luau: 'Luau', javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python', html: 'HTML', css: 'CSS', scss: 'SCSS', less: 'Less', json: 'JSON', markdown: 'Markdown', bash: 'Shell', powershell: 'PowerShell', bat: 'Batch',
  c: 'C', cpp: 'C++', csharp: 'C#', java: 'Java', kotlin: 'Kotlin', swift: 'Swift', go: 'Go', rust: 'Rust', php: 'PHP', ruby: 'Ruby', r: 'R', sql: 'SQL', xml: 'XML', yaml: 'YAML', ini: 'INI', perl: 'Perl', vbnet: 'VB.NET', diff: 'Diff', graphql: 'GraphQL', text: 'Text',
};
const OTHER: Record<string, string> = { js: 'javascript', ts: 'typescript', py: 'python', sh: 'bash', shell: 'bash', zsh: 'bash', ps: 'powershell', 'c++': 'cpp', 'c#': 'csharp', cs: 'csharp', golang: 'go', rs: 'rust', rb: 'ruby', yml: 'yaml', jsx: 'javascript', tsx: 'typescript' };

const endOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';
export const languageOf = (name: string) => BY_END[endOf(name)] ?? 'text';
export const languageName = (language: string) => NAMES[language] ?? language;
const normal = (lang: string): string | undefined => { const l = lang.toLowerCase(); return OTHER[l] ?? (NAMES[l] ? l : BY_END[l]); };
const endFor = (language: string) => (language === 'bash' ? 'sh' : Object.keys(BY_END).find((e) => BY_END[e] === language) ?? 'txt');

// A code block this long belongs in the workspace. Shorter ones are examples and stay in the chat.
export const LONG = 15;
const NOT_CODE = new Set(['text', 'diff', 'markdown']);
const FILE = '[\\w@()+-][\\w@()+ ./-]*\\.[a-z][a-z0-9]{0,7}';

export interface Block { start: number; end: number; language?: string; name?: string; code: string; lines: number; open: boolean }

// The fenced blocks of a Markdown text. One without an end is still being written.
export function blocksOf(text: string): Block[] {
  const out: Block[] = [];
  const fence = /^( {0,3})(`{3,}|~{3,})([^\n`]*)(?:\n|$)/gm;
  for (let m = fence.exec(text); m; m = fence.exec(text)) {
    const begin = fence.lastIndex;
    const close = new RegExp(`^ {0,3}${m[2][0]}{${m[2].length},}[ \\t]*$`, 'gm');
    close.lastIndex = begin;
    const c = close.exec(text);
    const code = text.slice(begin, c ? Math.max(begin, c.index - 1) : undefined);
    const info = m[3].trim();
    const [first = ''] = info.split(/\s+/);
    const before = text.slice(0, m.index).trimEnd().split('\n').at(-1) ?? '';
    const named = new RegExp(`(?:^|[\\s:="'])(${FILE})["']?$`, 'i').exec(info.slice(normal(first) ? first.length : 0))?.[1]
      ?? new RegExp(`^\\s*(?:--+(?:\\[\\[)?|//+|#+|/\\*+|<!--|;)\\s*(?:file(?:name)?:\\s*)?(${FILE})\\s*(?:\\]\\]|\\*/|-->)?\\s*$`, 'i').exec(code.split('\n')[0])?.[1]
      ?? (before.length < 120 ? new RegExp(`(?:\`|\\*\\*)(${FILE})(?:\`|\\*\\*)[^\`*]{0,12}$`, 'i').exec(before)?.[1] : undefined);
    const name = named && cleanName(named);
    out.push({ start: m.index, end: c ? close.lastIndex : text.length, language: normal(first) ?? (name ? languageOf(name) : undefined), name, code, lines: code ? code.split('\n').length : 0, open: !c });
    if (!c) break;
    fence.lastIndex = close.lastIndex;
  }
  return out;
}
export const belongsInWorkspace = (b: Block) => b.lines >= LONG && !!b.language && !NOT_CODE.has(b.language);
export const defaultName = (b: Pick<Block, 'name' | 'language'>) => b.name ?? `script.${endFor(b.language ?? 'text')}`;

// A path inside the workspace: no drive, no way out of it, nothing Windows can't save later.
export function cleanName(raw: string): string | undefined {
  const parts = raw.replace(/\\/g, '/').split('/').map((p) => p.replace(/[<>:"|?*\x00-\x1f]/g, '').trim().replace(/\.+$/, '')).filter(Boolean);
  return parts.slice(-5).join('/').slice(-120) || undefined;
}

// Where a file was taken out of an answer, this stays in its place. The window shows it as a card.
export const MARK = 'cinderpanda-file';
export const markFor = (name: string) => `\`\`\`${MARK}\n${name}\n\`\`\``;
export const MARKED = new RegExp(`^\`\`\`(?:${MARK}|${FIRST_FILE_MARK})\\n(.+)\\n\`\`\`$`, 'gm');
// The other way round, for a copy of the text that stands on its own.
export function unfold(text: string, files: { name: string; path?: string; text: string }[]): string {
  return text.replace(MARKED, (_all, name: string) => {
    const f = files.find((x) => !x.path && x.name === name);
    return f ? `**${name}**\n\n\`\`\`\`\n${f.text}\n\`\`\`\`` : `(${name})`;
  });
}
