// Skills are folders with a SKILL.md: instructions a model gets only when a chat needs them.
// A skill never adds abilities. It can name a connection, and that connection brings the tools.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { SkillInfo } from '../shared/types.ts';
import type { ModelMessage } from './providers/types.ts';

export interface Skill extends SkillInfo { triggers: string[]; text: string }

const MAX_TEXT = 12_000;

export class Skills {
  private dirs: { path: string; custom: boolean }[];
  constructor(builtIn: string, own: string) { this.dirs = [{ path: builtIn, custom: false }, { path: own, custom: true }]; }

  // Read from disk every time, so editing a skill needs no restart. A skill with the same name in
  // the user's own folder replaces the built-in one.
  all(): Skill[] {
    const found = new Map<string, Skill>();
    for (const { path, custom } of this.dirs) {
      let names: string[] = [];
      try { names = readdirSync(path, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { continue; }
      for (const name of names) {
        try {
          const skill = parseSkill(readFileSync(join(path, name, 'SKILL.md'), 'utf8'), custom);
          if (skill) found.set(skill.name, skill);
        } catch { /* a folder without a readable SKILL.md is not a skill */ }
      }
    }
    return [...found.values()];
  }

  // Worked out from the conversation itself, so it survives restarts and model changes.
  active(messages: ModelMessage[]): Skill[] {
    const said = messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
    const asked = new Set(messages.flatMap((m) => (m.role === 'assistant' ? m.toolCalls ?? [] : [])).filter((c) => c.name === 'use_skill').map((c) => String(c.args.name)));
    return this.all().filter((s) => asked.has(s.name) || s.triggers.some((t) => new RegExp(`(^|[^\\p{L}\\p{N}])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'iu').test(said)));
  }
}

export function parseSkill(raw: string, custom: boolean): Skill | undefined {
  const m = /^\ufeff?---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(raw);
  if (!m) return undefined;
  const head = Object.fromEntries(m[1].split(/\r?\n/).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
  if (!/^[a-z0-9-]{1,64}$/.test(head.name ?? '') || !head.description) return undefined;
  return {
    name: head.name, description: head.description, custom, connection: head.connection || undefined,
    triggers: (head.triggers ?? '').split(',').map((t) => t.trim()).filter(Boolean), text: m[2].trim().slice(0, MAX_TEXT),
  };
}
