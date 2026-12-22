import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, normalize, parse, relative, resolve, sep } from 'node:path';
import { FIRST_NAME } from '../../shared/first-name.ts';
import type { Grant } from '../guard/guard.ts';
import { ToolError } from './types.ts';

// Turns what the model wrote into one real location. Links are followed first, so a shortcut
// inside an allowed folder cannot lead somewhere else.
export async function resolvePath(input: string): Promise<string> {
  let p = input.trim().replace(/^["']|["']$/g, '');
  if (!p) throw new ToolError('The path is empty.');
  if (/^attached[\\/]/i.test(p)) throw new ToolError('Nothing with this name was attached in this chat, or this tool can\'t open it. What the user attached is opened with the document tools, such as read_document. To save something, give another path.');
  if (/^[\\/]{2}/.test(p)) throw new ToolError('Network and device paths are not supported.');
  p = p.replace(/^~(?=$|[\\/])/, () => homedir())
    .replace(/%([^%]+)%/g, (m, name) => process.env[name] ?? m);
  if (!isAbsolute(p)) p = join(homedir(), p);
  p = normalize(resolve(p));
  if (p.slice(2).includes(':') || p.includes('\0')) throw new ToolError('That path is not valid.');
  let existing = p;
  for (;;) {
    try { return join(await realpath(existing), relative(existing, p)); } catch {
      const up = dirname(existing);
      if (up === existing) return p;
      existing = up;
    }
  }
}

const SENSITIVE = [
  new RegExp(`[\\\\/]appdata[\\\\/]roaming[\\\\/]${FIRST_NAME}([\\\\/]|$)`, 'i'), // older chats and keys of this app
  /[\\/]\.(ssh|aws|azure|gnupg|kube|docker)([\\/]|$)/i,
  /[\\/](id_(rsa|dsa|ecdsa|ed25519)|\.git-credentials|\.npmrc|\.netrc|_netrc|\.pypirc|auth\.token|token\.txt|credentials?(\.json)?|logins\.json|key[34]\.db|cookies(\.sqlite)?|login data|web data|local state)$/i,
  /[\\/]\.env(\.[^\\/]*)?$/i,
  /\.(pem|key|pfx|p12|ppk|kdbx|wallet)$/i,
  /[\\/]microsoft[\\/](credentials|protect|vault)([\\/]|$)/i,
  /[\\/](mozilla[\\/]firefox|google[\\/]chrome|microsoft[\\/]edge|bravesoftware)[\\/].*(profiles|user data)/i,
];
export const isSensitive = (p: string) => SENSITIVE.some((re) => re.test(p));

export function isInside(child: string, folder: string): boolean {
  const c = child.toLowerCase();
  const f = folder.toLowerCase();
  return c === f || c.startsWith(f.endsWith(sep) ? f : f + sep);
}

// Folders too broad to hand out as a single permission.
export function isBroad(folder: string): boolean {
  const same = (a?: string) => !!a && a.toLowerCase() === folder.toLowerCase();
  return folder === parse(folder).root || isInside(homedir(), folder) || same(join(homedir(), 'AppData'))
    || isInside(folder, process.env.SystemRoot ?? 'C:\\Windows') || same(process.env.LOCALAPPDATA) || same(process.env.APPDATA);
}

export function folderGrant(mode: 'read' | 'write', folder: string): Grant | undefined {
  if (isBroad(folder)) return undefined;
  const prefix = `${mode}:`;
  return {
    key: prefix + folder,
    label: mode === 'read' ? `Allow reading in ${folder} for this chat` : `Allow changes in ${folder} for this chat`,
    covers: (granted: Set<string>) => [...granted].some((k) => k.startsWith(prefix) && isInside(folder, k.slice(prefix.length))),
  };
}
