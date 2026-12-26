import type { Effort } from '../../shared/thinking.ts';
import type { Caps, ImageRef, ProviderStatus, ReasoningKind, RelayRequest } from '../../shared/types.ts';
import type { ToolSpec } from '../tools/types.ts';
import type { Presence } from '../waking.ts';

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
  tight?: boolean; // the last try was too much for the model, so it should take as little memory as it can
  reasoning?: boolean; // the user wants to see what the provider offers about the model's reasoning
}

export const skillText = (s: { name: string; text: string }) => `# Skill: ${s.name}\n\n${s.text}`;
export const withSkills = (req: TurnRequest) => [req.system, ...req.skills.map(skillText)].filter(Boolean).join('\n\n');
// Without instructions there is no system message at all. An empty one would still count as one for some models.
export const systemMessage = (req: TurnRequest) => { const content = withSkills(req); return content ? [{ role: 'system' as const, content }] : []; };

export interface TurnResult {
  text: string;
  toolCalls: ToolCall[];
  // stop: the model ended its message. length: it was cut off.
  finish: 'stop' | 'length';
  // Set when the model tried to call a tool but the request could not be read.
  malformed?: string;
  usage?: Usage;
  native?: unknown; // see ModelMessage
  served?: string; // the model the provider says it used
  unfinished?: string; // why this answer is not the end of it. The user can choose Continue
}
// A failure that a smaller request can solve. heavy: the model was too much for this PC.
export class TooMuch extends Error { heavy: boolean; constructor(message: string, heavy = false) { super(message); this.heavy = heavy; } }
export interface Usage { input: number; output: number; thinking?: number; readMs?: number; writeMs?: number } // in tokens, and the program's own times

export interface TurnHooks {
  signal: AbortSignal;
  onText(full: string): void;
  onThinking(chars: number): void; // how much it thought so far. What it thought stays private
  // Only what the provider makes for people to read, such as its own summary, or what a model on this
  // PC wrote down. Full text each time, and only when the request asked for it.
  onReasoning?(full: string): void;
  onTokens?(pieces: number): void; // pieces of text so far. Local programs send about one token in each
  onProgress?(note: string): void; // a short update the model wrote for the user
  onQuiet?(): void; // it works, but sends nothing until a longer tool request is complete
  onNotice?(key: string, title: string, detail: string): void; // something the user should know
  onRelay(r: Omit<RelayRequest, 'stepId'>): void;
  onHold?(person: boolean): (went: boolean) => void; // the user has to do something on the website first. Call the result when that is over
}

// Everything Gloss 1 needs to know about a model source. Adding one means writing one of these.
export interface Provider {
  id: string;
  kind: ProviderStatus['kind'];
  picturesByHand?: boolean; // the user attaches pictures on the website
  status(): Promise<ProviderStatus>;
  nameOf?(model: string): string; // for names the user can change at any time
  capsOf(model: string): Caps | Promise<Caps>;
  effortsOf?(model: string): Effort[] | Promise<Effort[]>; // which thinking levels the model accepts
  showsReasoning?(model: string): ReasoningKind | undefined | Promise<ReasoningKind | undefined>;
  presence?(model: string): Promise<Presence>; // whether a model on this PC is in memory right now
  lockOf?(model: string): string | undefined; // why the user's key can't use this model
  // How much conversation fits, in characters, next to `overhead` characters of instructions and tools.
  // `perToken` is how many characters a token of this model had so far.
  contextChars(overhead: number, model: string, perToken?: number): number;
  turn(req: TurnRequest, hooks: TurnHooks): Promise<TurnResult>;
}
