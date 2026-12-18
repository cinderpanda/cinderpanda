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
  show: Pick<Approval, 'note' | 'preview' | 'previewKind' | 'caution'>; // for the approval card
  grant?: Grant;
  script?: string; // an exact script the user may allow for good
  run(signal: AbortSignal, onOutput: (text: string) => void): Promise<string | ToolOutput>;
}
// show: pictures only the user gets to see.
export interface ToolOutput { text: string; images?: ImageRef[]; show?: ImageRef[] }

export interface Tool extends ToolSpec {
  kind: StepKind;
  doing: Doing;
  internal?: boolean; // only changes what the model is told, so there is nothing for the guard to judge
  plan(args: Args, signal?: AbortSignal): Plan | Promise<Plan>;
}

// A failure the model should read and react to.
export class ToolError extends Error {}
