import type { Effort } from '../../shared/thinking.ts';
import type { Caps, ImageRef, ProviderStatus, RelayRequest } from '../../shared/types.ts';
import type { ToolSpec } from '../tools/types.ts';

export interface ToolCall { id: string; name: string; args: Record<string, unknown> }

// One entry of the provider-neutral conversation the model sees.
export type ModelMessage =
  // images are stored; pictures (base64) exist only in a request to a model that can see.
  | { role: 'user'; content: string; images?: ImageRef[]; pictures?: string[] }
  // native is what one exact model wants back unchanged, such as its sealed reasoning. Other models
  // never get it, and it is never shown.
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[]; native?: { by: string; data: unknown } }
  | { role: 'tool'; callId: string; name: string; content: string; images?: ImageRef[] };

export interface TurnRequest {
  taskId: string;
  conversationId: string;
  model: string;
  round: number;
  system: string;
  skills: { name: string; text: string }[]; // extra instructions this chat needs
  messages: { seq: number; entry: ModelMessage }[];
  tools: ToolSpec[];
  effort?: Effort; // how much to think, already fitted to this model. Missing: it has no such setting
}

export const skillText = (s: { name: string; text: string }) => `# Skill: ${s.name}\n\n${s.text}`;
export const withSkills = (req: TurnRequest) => [req.system, ...req.skills.map(skillText)].join('\n\n');

export interface TurnResult {
  text: string;
  toolCalls: ToolCall[];
  // stop: the model ended its message. length: it was cut off.
  finish: 'stop' | 'length';
  // Set when the model tried to call a tool but the request could not be read.
  malformed?: string;
  usage?: Usage;
  native?: unknown; // see ModelMessage
}
export interface Usage { input: number; output: number; thinking?: number } // in tokens

export interface TurnHooks {
  signal: AbortSignal;
  onText(full: string): void;
  onThinking(chars: number): void; // how much it thought so far. What it thought stays private
  onProgress?(note: string): void; // a short update the model wrote for the user
  onNotice?(key: string, title: string, detail: string): void; // something the user should know
  onRelay(r: Omit<RelayRequest, 'stepId'>): void;
}

// Everything Gloss 1 needs to know about a model source. Adding one means writing one of these.
export interface Provider {
  id: string;
  kind: ProviderStatus['kind'];
  picturesByHand?: boolean; // the user attaches pictures on the website
  status(): Promise<ProviderStatus>;
  capsOf(model: string): Caps | Promise<Caps>;
  effortsOf?(model: string): Effort[] | Promise<Effort[]>; // which thinking levels the model accepts
  // How much conversation fits, in characters, next to `overhead` characters of instructions and tools.
  contextChars(overhead: number, model: string): number;
  turn(req: TurnRequest, hooks: TurnHooks): Promise<TurnResult>;
}
