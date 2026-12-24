// What a step of Remote Control means for the guard. These are fixed rules: they look at the step and
// at the window it lands in, never at what the model says about it. Judged once when the plan is made,
// and again right before each step runs, because by then the real window and button are known.
import { basename, dirname } from 'node:path';
import { SERIOUS } from '../tools/browser.ts';
import { isInside } from '../tools/paths.ts';

export const ACTIONS = ['open', 'click', 'double_click', 'right_click', 'set', 'type', 'press', 'scroll', 'wait', 'show', 'minimize', 'maximize', 'close'] as const;
export type Action = (typeof ACTIONS)[number];
export interface PcStep { do: Action; window?: string; guess?: boolean; clicked?: boolean; on?: string; which?: number; text?: string; app?: { name: string; id: string } }
export interface Win { id: string; title: string; program: string; path: string; cls: string; small: boolean; front: boolean; admin: boolean; top?: boolean } // top: always stays above the others
export interface Spot { name?: string; type?: string; password?: boolean; choice?: string; closes?: boolean } // choice: what is picked in a list
export interface Places { program: string; dataDir: string } // Cinderpanda's own program and data

export const own = (w: Win, at: Places) => /^(cinderpanda|electron)$/i.test(w.program) || (!!w.path && w.path.toLowerCase() === at.program.toLowerCase()) || (!!w.path && /cinderpanda/i.test(basename(dirname(w.path))));
// cmd, PowerShell and others are known by the kind of their window: they can also show ordinary ones.
const TERMINAL = /^(powershell_ise|windowsterminal|wt|conhost|openconsole|wsl|wslhost|mintty|alacritty|wezterm-gui|putty|kitty|tabby|warp)$/i;
const TERMINAL_CLASS = /^(ConsoleWindowClass|CASCADIA_HOSTING_WINDOW_CLASS|PseudoConsoleWindow|mintty)$/i;
const EDITOR = /^(code|code - insiders|cursor|windsurf|devenv|idea64|pycharm64|webstorm64|rider64|clion64|goland64|phpstorm64|studio64|zed|rstudio|jupyter\w*|pythonw?|spyder|robloxstudiobeta)$/i; // have a terminal or a command line of their own
export const SECRETS = /^(1password|bitwarden|keepass|keepassxc|lastpass|dashlane|proton ?pass|enpass|nordpass|roboform)/i;
const SECURITY = /^(sechealthui|securityhealth\w*|useraccountcontrolsettings)$/i;
const SETTINGS = /^(systemsettings|control|mmc|regedit|taskmgr|rundll32|msconfig|optionalfeatures)$/i;
const SHELL = /^(explorer|searchhost|searchapp|searchui|startmenuexperiencehost|shellexperiencehost)$/i; // what is typed here can start programs
export const CHAT = /^(discord\w*|whatsapp\w*|slack|ms-?teams|teams|telegram|signal|viber|skype|messenger|outlook|olk|thunderbird|hxoutlook|line|element)$/i;
const RISKY = /(?<!\p{L})(install|uninstall|format|reset|restore|empty|shut ?down|restart|don'?t save|discard|overwrite|replace|allow|grant|run|zainstaluj|odinstaluj|formatuj|zresetuj|opr[oó][zż]nij|zamknij system|uruchom ponownie|nie zapisuj|odrzu[cć]|zast[aą]p|zezw[oó]l|zezwalaj|uruchom|installieren|deinstallieren|formatieren|zur[uü]cksetzen|l[oö]schen|senden|kaufen|leeren|herunterfahren|neu starten|nicht speichern|ersetzen|zulassen|supprimer|envoyer|acheter|installer|d[eé]sinstaller|formater|remplacer|autoriser|eliminar|borrar|enviar|comprar|instalar|desinstalar|reemplazar|permitir|elimina|invia|acquista|installa|disinstalla|sostituisci|consenti|verwijderen|verzenden|kopen|installeren|vervangen|toestaan|excluir|apagar|substituir)(?!\p{L})/iu;
const COMMAND = /(^|[\s"'(&|;])((cmd|powershell|pwsh|wscript|cscript|mshta|regedit|rundll32|msiexec|schtasks|certutil|bitsadmin|wmic|curl|shutdown|format|diskpart|wsl|bash)(\.exe)?\s+([/-]\w|["']|[a-z]:|https?:)|reg(\.exe)?\s+(add|delete|import)\b|net1?(\.exe)?\s+(user|localgroup|share|stop|start)\b|sc(\.exe)?\s+(create|config|stop|delete)\b)|\.(exe|bat|cmd|ps1|vbs|js|msi|scr|reg|hta|lnk)(?!\w)|shell:|startup[\\/]/i;

const keysOf = (t = '') => t.toLowerCase().split('+').map((k) => k.trim());

export interface Judged { block?: string; instead?: string; high: string[] }
export function judge(step: PcStep, w: Win | undefined, spot: Spot | undefined, at: Places, used = true): Judged { // used: this chat has already worked in that window
  const high: string[] = [];
  const typing = step.do === 'type' || step.do === 'set';
  const input = ['click', 'double_click', 'right_click', 'type', 'set', 'press'].includes(step.do);
  const text = step.text ?? '';
  const words = `${step.on ?? ''}\n${spot?.name ?? ''}\n${spot?.choice ?? ''}`;
  const program = w?.program ?? '';
  const block = (why: string, instead?: string): Judged => ({ block: why, instead, high });

  if (w && own(w, at)) return block('Cinderpanda never controls its own window, so no model can press its Approve buttons or change your permissions.');
  if (w?.admin && step.do !== 'wait') return block('This window runs as administrator. Windows doesn\'t let other programs control it.', 'Ask the user to do this step.');
  if (spot?.password && (typing || step.do === 'press')) return block('This is a field for a password. The user types it, never the model.', 'Ask the user to type it.');
  if (SECURITY.test(program) && input) return block('This is Windows Security. Only the user changes what protects this PC.', 'Tell the user where to find it.');
  if (w && (TERMINAL.test(program) || TERMINAL_CLASS.test(w.cls)) && ['type', 'set', 'press', 'right_click'].includes(step.do)) {
    return block('What is typed in a terminal runs without Cinderpanda\'s checks.', 'Use run_powershell. Its scripts are checked first.');
  }
  if (typing && (text.toLowerCase().includes('cinderpanda.db') || paths(text).some((p) => isInside(p, at.dataDir)))) {
    return block('This is where Cinderpanda keeps its settings, chats and safety log. No tool may touch it.');
  }
  if (!used && w && (step.do === 'close' || (spot?.closes && /click/.test(step.do)) || (step.do === 'press' && ['alt+f4', 'ctrl+w', 'ctrl+f4'].includes(keysOf(step.text).join('+'))))) high.push('The AI has not worked in this window before. Unsaved work in it could be lost.');
  if (!input) return { high };

  const shell = SHELL.test(program);
  const keys = step.do === 'press' ? keysOf(step.text) : [];
  const enter = keys.includes('enter') || (typing && /[\r\n]/.test(text));
  // The name of a field to fill in says nothing about risk, the name of a button or a box to tick does.
  if (step.do !== 'type' && step.do !== 'press' && !(step.do === 'set' && /field|area|slider/.test(spot?.type ?? '')) && (SERIOUS.test(words) || RISKY.test(words))) high.push('A button with this name often can\'t be taken back.');
  if (SETTINGS.test(program)) high.push('This changes how Windows works.');
  if (SECRETS.test(program)) high.push('This program keeps passwords.');
  if (typing && (shell || COMMAND.test(text))) high.push('Text like this can start a program.');
  if (EDITOR.test(program) && (typing || enter)) high.push('This program can run what is typed into it.');
  if (shell && (enter || step.do === 'double_click')) high.push('This can start a program or open a file.');
  if (shell && keys.includes('delete')) high.push('This deletes files.');
  if (keys.some((k) => k === 'win') && !['win+d', 'win+e', 'win+tab', 'win+left', 'win+right', 'win+up', 'win+down'].includes(keys.join('+'))) high.push('Keys with the Windows key can start or change anything.');
  if (CHAT.test(program) && enter) high.push('This can send a message in your name.');
  return { high };
}

const paths = (t: string) => [...t.matchAll(/[a-z]:[\\/][^"<>|*?\r\n]*/gi)].map((m) => m[0].trim());

// ---- keys ----
const NAMED: Record<string, number> = {
  enter: 0x0d, return: 0x0d, tab: 9, esc: 0x1b, escape: 0x1b, space: 0x20, backspace: 8, delete: 0x2e, del: 0x2e, insert: 0x2d, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  left: 0x25, up: 0x26, right: 0x27, down: 0x28, arrowleft: 0x25, arrowup: 0x26, arrowright: 0x27, arrowdown: 0x28, ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, win: 0x5b, windows: 0x5b,
  volumeup: 0xaf, volumedown: 0xae, mute: 0xad, playpause: 0xb3, play: 0xb3, pause: 0xb3, nexttrack: 0xb0, previoustrack: 0xb1, plus: 0xbb, minus: 0xbd, comma: 0xbc, period: 0xbe,
  '=': 0xbb, '-': 0xbd, ',': 0xbc, '.': 0xbe,
};
const SAME: Record<string, string> = { return: 'enter', escape: 'esc', del: 'delete', control: 'ctrl', windows: 'win', arrowleft: 'left', arrowup: 'up', arrowright: 'right', arrowdown: 'down', play: 'playpause', pause: 'playpause' };
export const MEDIA = new Set(['volumeup', 'volumedown', 'mute', 'playpause', 'nexttrack', 'previoustrack']);

// "Ctrl + S" as its names in one spelling and as the numbers Windows uses. Nothing if a key is unknown.
export function keys(text: string): { name: string; codes: number[] } | undefined {
  const parts = text.toLowerCase().split('+').map((k) => k.trim().replace(/[\s_-]+(?=\w)/g, '')).map((k) => SAME[k] ?? k);
  const codes = parts.map((k) => (Object.hasOwn(NAMED, k) ? NAMED[k]! : /^[a-z0-9]$/.test(k) ? k.toUpperCase().charCodeAt(0) : /^f([1-9]|1[0-2])$/.test(k) ? 0x6f + Number(k.slice(1)) : 0));
  return parts.length <= 4 && codes.every(Boolean) ? { name: parts.join('+'), codes } : undefined;
}
