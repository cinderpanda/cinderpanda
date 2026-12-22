// The six thinking modes, and how each one turns into what a model really supports.
// Used by Gloss 1 (which applies them) and by the interface (which says what will happen).

export type Depth = 'none' | 'simple' | 'medium' | 'high' | 'ultra' | 'max';
export const DEPTHS: Depth[] = ['none', 'simple', 'medium', 'high', 'ultra', 'max'];
export const atLeast = (d: Depth, min: Depth) => DEPTHS.indexOf(d) >= DEPTHS.indexOf(min);

export const DEPTH: Record<Depth, { label: string; note: string; rounds: number }> = {
  none: { label: 'No Think', note: 'Answers right away. Fastest', rounds: 8 },
  simple: { label: 'Simple', note: 'A little thought, for everyday questions', rounds: 14 },
  medium: { label: 'Medium', note: 'Thinks it through and checks for obvious mistakes', rounds: 24 },
  high: { label: 'High', note: 'Thorough. Compares solutions and verifies important facts', rounds: 36 },
  ultra: { label: 'Ultra', note: 'Investigates with tools and the web until it is sure', rounds: 60 },
  max: { label: 'Max', note: 'As deep as the model goes, within the limits you set', rounds: 120 },
};

// What a model can be told, from none to the most. 'on' is for models that only know on and off.
export type Effort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'on';
export const LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export const EFFORT_LABEL: Record<Effort, string> = { none: 'off', minimal: 'minimal', low: 'low', medium: 'medium', high: 'high', xhigh: 'extra high', max: 'maximum', on: 'on' };
const WANT: Record<Depth, Effort> = { none: 'none', simple: 'low', medium: 'medium', high: 'high', ultra: 'xhigh', max: 'max' };

export interface Applied {
  effort?: Effort; // undefined: the model has no setting for it, so nothing is sent
  // exact: just what was asked for. switch: the model only knows on and off. nearest: the closest
  // level it has. always: it can't stop thinking. prompt: only Cinderpanda's way of working changes.
  how: 'exact' | 'switch' | 'nearest' | 'always' | 'prompt';
}

// `supported` is what the model is known to accept. Empty or missing: no reasoning setting.
export function applyDepth(depth: Depth, supported: Effort[] = []): Applied {
  const want = WANT[depth];
  const levels = LEVELS.filter((l) => supported.includes(l));
  if (!supported.length) return { how: depth === 'none' ? 'exact' : 'prompt' };
  if (depth === 'none') {
    if (supported.includes('none')) return { effort: 'none', how: 'exact' };
    return { effort: levels[0] ?? 'on', how: 'always' };
  }
  const real = levels.filter((l) => l !== 'none');
  if (!real.length) return supported.includes('on') ? { effort: 'on', how: 'switch' } : { how: 'prompt' };
  if (real.includes(want as typeof real[number])) return { effort: want, how: 'exact' };
  const at = LEVELS.indexOf(want as typeof LEVELS[number]);
  const lower = real.filter((l) => LEVELS.indexOf(l) < at).at(-1);
  return { effort: lower ?? real[0], how: 'nearest' };
}

// Which of the six modes a model really has, each with the level that is sent for it. A model with
// only "low" has Simple and nothing else. One that only knows on and off has No Think and Medium.
// Without any thinking there is just No Think.
const SHOWN_AS: Record<Effort, Depth> = { none: 'none', minimal: 'simple', low: 'simple', medium: 'medium', high: 'high', xhigh: 'ultra', max: 'max', on: 'medium' };
export interface Offered { depth: Depth; effort?: Effort }
export function offered(supported: Effort[] = []): Offered[] {
  if (!supported.length) return [{ depth: 'none' }];
  const real = LEVELS.filter((l) => l !== 'none' && supported.includes(l));
  const use: Effort[] = [...(supported.includes('none') ? ['none' as const] : []), ...(real.length ? real.filter((l) => l !== 'minimal' || !real.includes('low')) : ['on' as const])];
  return use.map((effort) => ({ depth: SHOWN_AS[effort], effort }));
}
// The mode to use when the chosen one doesn't exist for this model: the next lower one that thinks,
// otherwise the lowest there is.
export function fitDepth(depth: Depth, supported: Effort[] = []): Depth {
  const have = offered(supported).map((o) => o.depth);
  if (have.includes(depth)) return depth;
  const thinking = have.filter((d) => d !== 'none');
  if (depth === 'none' || !thinking.length) return have[0];
  return thinking.filter((d) => !atLeast(d, depth)).at(-1) ?? thinking[0];
}

// One plain sentence about what really happens. Empty when the model does exactly what was asked.
export function explainDepth(depth: Depth, supported: Effort[] | undefined, model: string): string {
  const a = applyDepth(depth, supported);
  switch (a.how) {
    case 'exact': return '';
    case 'switch': return `${model} only knows thinking on and off. It is on, and Cinderpanda tells it how thorough to be.`;
    case 'nearest': return `${model} has no level for ${DEPTH[depth].label}. It uses its nearest one: ${EFFORT_LABEL[a.effort!]}.`;
    case 'always': return a.effort && a.effort !== 'on' ? `${model} can't switch thinking off. It uses its lowest level: ${EFFORT_LABEL[a.effort]}.` : `${model} can't switch thinking off.`;
    case 'prompt': return `${model} has no thinking setting. Only the way Cinderpanda works changes: how much it checks and how long it keeps going.`;
  }
}

export interface ThinkingLimits {
  maxRounds: number; // model replies in one Max task
  rounds: Partial<Record<Depth, number>>; // the same for the other modes, where the user changed it
  maxMinutes: number; // how long one Max task may run
  cloudTokens: number; // what one reply may use with a cloud provider, in thousands of tokens
}
export const ROUNDS_RANGE = [4, 200] as const;
export const roundsFor = (d: Depth, l: ThinkingLimits) => (d === 'max' ? l.maxRounds : l.rounds[d] ?? DEPTH[d].rounds);
export const LIMIT_RANGE = { maxRounds: [40, 300], maxMinutes: [5, 180], cloudTokens: [50, 5000] } as const;
export const DEFAULT_LIMITS: ThinkingLimits = { maxRounds: 120, rounds: {}, maxMinutes: 45, cloudTokens: 500 };
export const isDepth = (d: unknown): d is Depth => DEPTHS.includes(d as Depth);
