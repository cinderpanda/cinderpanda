// Skills are folders with a SKILL.md: instructions a model gets only when a chat needs them.
// A skill never adds abilities. It can name a connection, and that connection brings the tools.
//
// What a skill says goes to the model with Cinderpanda's own instructions. So one from the user's folder is
// not used until they switched it on, and no longer after its file changed.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_SKILL_TEXT } from '../shared/skills.ts';
import type { SkillInfo } from '../shared/types.ts';
import { withoutDocuments } from './attached.ts';
import type { ModelMessage } from './providers/types.ts';

export interface Skill extends SkillInfo { triggers: string[]; text: string; mark: string }

export class Skills {
  private dirs: { path: string; custom: boolean }[];
  private extra: () => Skill[]; // installed extensions, which a model sees the same way
  private trusted: () => Record<string, string>; // name -> mark of the file the user switched on
  constructor(builtIn: string, own: string, trusted: () => Record<string, string> = () => ({}), extra: () => Skill[] = () => []) { this.trusted = trusted; this.extra = extra; this.dirs = [{ path: builtIn, custom: false }, { path: own, custom: true }]; }

  // Read from disk every time, so editing a skill needs no restart. A skill with the same name in
  // the user's own folder replaces the built-in one, once it is switched on.
  all(): Skill[] {
    const found = new Map<string, Skill>();
    const trusted = this.trusted();
    for (const { path, custom } of this.dirs) {
      let names: string[] = [];
      try { names = readdirSync(path, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { continue; }
      for (const name of names) {
        try {
          const skill = parseSkill(readFileSync(join(path, name, 'SKILL.md'), 'utf8'), custom);
          if (!skill) continue;
          skill.on = !custom || (Object.hasOwn(trusted, skill.name) && trusted[skill.name] === skill.mark);
          found.set(skill.on ? skill.name : `${skill.name} (off)`, skill);
        } catch { /* a folder without a readable SKILL.md is not a skill */ }
      }
    }
    return [...found.values()];
  }

  usable(): Skill[] { return [...this.all().filter((s) => s.on && !s.connection?.startsWith('extension:')), ...this.extra()]; }

  // Worked out from the conversation itself, so it survives restarts and model changes.
  active(messages: ModelMessage[]): Skill[] {
    const said = messages.filter((m) => m.role === 'user').map((m) => withoutDocuments(m.content)).join('\n');
    const asked = new Set(messages.flatMap((m) => (m.role === 'assistant' ? m.toolCalls ?? [] : [])).filter((c) => c.name === 'use_skill').map((c) => String(c.args.name)));
    return this.usable().filter((s) => asked.has(s.name) || s.triggers.some((t) => new RegExp(`(^|[^\\p{L}\\p{N}])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'iu').test(said)));
  }
}

const PARTS = /^\ufeff?---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/;
// The settings at the start of a SKILL.md.
export function headOf(raw: string): Record<string, string | undefined> | undefined {
  const m = PARTS.exec(raw);
  return m ? Object.fromEntries(m[1].split(/\r?\n/).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })) : undefined;
}

export function parseSkill(raw: string, custom: boolean): Skill | undefined {
  const head = headOf(raw);
  if (!head) return undefined;
  if (!head.name || !/^[a-z0-9-]{1,64}$/.test(head.name) || !head.description) return undefined;
  return {
    name: head.name, description: head.description, custom, on: !custom, mark: createHash('sha256').update(raw).digest('hex'), connection: head.connection || undefined,
    triggers: (head.triggers ?? '').split(',').map((t) => t.trim()).filter(Boolean), text: PARTS.exec(raw)![2].trim().slice(0, MAX_SKILL_TEXT),
  };
}
