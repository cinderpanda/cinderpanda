import type { Approval, Doing, ImageRef, StepKind } from '../../shared/types.ts';
import type { Grant, Operation } from '../guard/guard.ts';

export interface ToolParam {
  type: 'string' | 'integer' | 'number' | 'boolean' | 'array' | 'object';
  description: string;
  required?: boolean;
  schema?: Record<string, unknown>; // full JSON schema, for lists and objects
}

export interface ToolSpec {
  name: string;
  description: string;
  params: Record<string, ToolParam>;
}

export type Args = Record<string, any>;

// What a tool wants to do, worked out before anything happens.
export interface Plan {
  title: string;
  input?: string;
  // Everything this would touch. The guard decides from this alone whether it may run, so a plan
  // must list all of it. An empty list counts as "unknown" and always asks.
  ops: Operation[];
  show: Pick<Approval, 'note' | 'preview' | 'previewKind' | 'facts' | 'caution'>; // for the approval card
  changes?: boolean; // it changes something, although it is inside
  inside?: true; // it touches nothing but this chat's own content in Cinderpanda, so there is nothing for the guard to judge
  grant?: Grant;
  script?: string; // an exact script the user may allow for good
  run(signal: AbortSignal, onOutput: (text: string) => void, helper?: Helper): Promise<string | ToolOutput>;
}
// The model in charge of the task, for a tool that has to have something read. Missing when a person
// carries the messages over by hand.
export interface Helper {
  room: number; // characters the result of the tool may have
  // Who reads right now, how many characters fit next to each other in one request, how many are
  // sensible, and how many requests may run at the same time.
  reader(): { key: string; room: number; most: number; together: number };
  say(text: string): void; // how far it is, shown to the user
  enough(): string | undefined; // why no more requests should be made
  // One request of its own, without tools, without the chat, and without thinking where that can be turned off.
  ask(system: string, text: string, signal: AbortSignal): Promise<string>;
}
// show: pictures only the user gets to see.
export interface ToolOutput { text: string; images?: ImageRef[]; show?: ImageRef[] }

export interface Tool extends ToolSpec {
  kind: StepKind;
  doing: Doing;
  fit?(text: string, max: number): string; // shortens its result better than cutting out the middle
  withUser?: boolean; // most of its time is the user doing something, so it doesn't count for the limits of a task
  internal?: boolean; // only changes what the model is told, so there is nothing for the guard to judge
  owes?(): { step: string; note: string } | undefined; // the model wants to end, but the user asked for this tool: told once
  plan(args: Args, signal?: AbortSignal): Plan | Promise<Plan>;
}

// A failure the model should read and react to.
export class ToolError extends Error {}
