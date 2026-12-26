import { readFileSync } from 'node:fs';
import { homedir, release } from 'node:os';
import { join } from 'node:path';
import { DEPTH, type Depth } from '../shared/thinking.ts';
import type { PromptMode } from '../shared/types.ts';
import type { Provider } from './providers/types.ts';

// Windows 11 still reports version 10.0; only the build number tells them apart.
const windowsName = () => { const build = Number(release().split('.')[2]); return `Windows ${build >= 22000 ? 11 : 10} (build ${build})`; };

// Prompts live in /prompts as plain text so they can be edited without touching code.
export class Prompts {
  private dir: string;
  constructor(dir: string) { this.dir = dir; }

  private read(name: string) { return readFileSync(join(this.dir, name), 'utf8').replace(/<!--[\s\S]*?-->\s*/g, '').trim(); }

  relayProtocol() { return this.read('relay-protocol.md'); }
  websiteProtocol() { return this.relayProtocol(); } // the same way to ask for tools, only that nobody carries the messages

  system(provider: Provider, model: string, custom: string, notes: string[] = [], { depth = 'medium', at = Date.now(), memory, lean, load = 'full' }: { depth?: Depth; at?: number; memory?: string; lean?: boolean; load?: PromptMode } = {}): string {
    if (load === 'none') return '';
    if (load === 'skills') return notes.join('\n'); // the skills themselves are added behind it
    // The time the task began. A clock that moves between two rounds would make the beginning of every
    // request new, and providers could not reuse what they already read.
    const now = new Date(at);
    const context = [
      `Date: ${now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}, ${now.toTimeString().slice(0, 5)}`,
      `PC: ${windowsName()}, home folder ${homedir()}`,
      provider.kind === 'local' ? `The model underneath is ${model}, running locally on this PC.`
        : provider.kind === 'cloud' ? `The model underneath is ${model}, running at a cloud provider with the user's own key.`
        : provider.kind === 'website' ? `The model underneath runs on a website the user added under the name "${model}". Cinderpanda writes each message into its page and reads the answer there.`
        : `The model underneath runs on the ${model} website, and the user carries each message by hand.`,
      ...notes,
    ].join('\n');
    const adaptation = this.read(`provider-${provider.kind}.md`);
    const modes = this.read('thinking-modes.md').split(/^## /m).map((s) => s.split('\n'));
    const mode = modes.find(([name]) => name.trim() === depth)?.slice(1).join('\n').trim();
    return [
      this.read(lean ? 'cinderpanda-system-prompt-short.md' : 'cinderpanda-system-prompt.md'), adaptation, mode && `# Thinking mode: ${DEPTH[depth].label}\n\n${mode}`, `# Right now\n${context}`, memory,
      custom.trim() && `# The user's own instructions\n${custom.trim()}`,
    ].filter(Boolean).join('\n\n');
  }
}
