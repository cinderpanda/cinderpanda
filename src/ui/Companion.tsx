// The red panda on its swing. One drawing with movable parts: each pose only changes where the
// parts are, and the browser animates between them. See styles/companion.css.
import { t } from './i18n/index.ts';
import { useEffect, useRef, useState, type CSSProperties, type SVGProps } from 'react';
import { isFinal, type Task } from '../shared/types.ts';
import { POSE_TEXT, poseFor, type Pose } from './companion-state.ts';
import { Face, FUR, INK, type Mood } from './Panda.tsx';

const SIT = new Set<Pose>(['thinking', 'searching', 'reading', 'coding', 'executing', 'writing']);
const MOOD: Record<Pose, Mood> = {
  idle: 'idle', thinking: 'thinking', searching: 'searching', reading: 'reading', coding: 'working', executing: 'working', writing: 'working', waiting: 'waiting', completed: 'done', error: 'error',
};
const GLANCES: Mood[] = ['searching', 'waiting', 'done', 'thinking'];
const HOLD_MS = 900; // quick steps would otherwise make it twitch

function usePose(task: Task | undefined, draft: string): Pose {
  const wanted = poseFor(task, draft);
  const [pose, setPose] = useState<Pose>(wanted);
  const changed = useRef(0);
  const before = useRef<{ id?: string; live: boolean }>({ live: false });
  const [moment, setMoment] = useState<Pose>();

  useEffect(() => {
    const live = !!task && !isFinal(task.state);
    const was = before.current;
    before.current = { id: task?.id, live };
    if (live) { setMoment(undefined); return; }
    // Only a task seen running can finish; opening an old chat is not a success.
    if (!was.live || was.id !== task?.id) { if (was.id !== task?.id) setMoment(undefined); return; }
    if (task?.state === 'COMPLETED') setMoment('completed');
    if (task?.state === 'FAILED') setMoment('error');
  }, [task?.id, task?.state]);
  useEffect(() => {
    if (!moment) return;
    const t = setTimeout(() => setMoment(undefined), moment === 'error' ? 8000 : 2800);
    return () => clearTimeout(t);
  }, [moment]);

  // A tool can be over before the eye sees it. Every real tool step gets its moment.
  const tool = task && !isFinal(task.state) && task.state !== 'AWAITING_APPROVAL' ? task.steps.findLast((x) => x.doing) : undefined;
  useEffect(() => { if (tool?.doing) { changed.current = performance.now(); setPose(tool.doing); } }, [tool?.id]);
  useEffect(() => {
    const set = () => { changed.current = performance.now(); setPose(wanted); };
    const left = HOLD_MS - (performance.now() - changed.current);
    if (left <= 0 || wanted === 'idle' || wanted === 'waiting') { set(); return; }
    const t = setTimeout(set, left);
    return () => clearTimeout(t);
  }, [wanted]);
  return moment ?? pose;
}

// While resting it looks around now and then.
function useGlance(active: boolean): Mood | undefined {
  const [mood, setMood] = useState<Mood>();
  useEffect(() => {
    setMood(undefined);
    if (!active) return;
    let t: ReturnType<typeof setTimeout>;
    const rest = () => { t = setTimeout(() => { setMood(GLANCES[Math.floor(Math.random() * GLANCES.length)]); t = setTimeout(() => { setMood(undefined); rest(); }, 2200); }, 11_000 + Math.random() * 14_000); };
    rest();
    return () => clearTimeout(t);
  }, [active]);
  return mood;
}

interface Props { task?: Task; draft?: string; home: boolean; calm: boolean }

export function Companion({ task, draft = '', home, calm }: Props) {
  const pose = usePose(task, draft);
  const glance = useGlance(pose === 'idle' && !calm);
  return <div data-tour="panda" className={`perch${home ? ' home' : ''}${calm ? ' calm' : ''}`}><PandaOnSwing pose={pose} mood={glance ?? MOOD[pose]} /></div>;
}

const LIMB = '#63392a';
const ROPE = '#a5754d';
// Two weights: 3 for the outline of the panda and the swing, 1.5 for what is inside it and for props. The sign on a laptop is the one bold exception.
const round = { stroke: INK, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const OUTER = { ...round, strokeWidth: 3 };
const INNER = { ...round, strokeWidth: 1.5 };

// Every pose is its own drawing. The body is bent and stretched. Limbs and tail are given as a middle line of [x, y, width] points;
// `limb` turns that into an outline. All poses have the same number of points, so the browser can move one
// drawing into the next.
type Point = readonly [x: number, y: number, width: number];
type Line = readonly Point[];
type Pair<T> = readonly [left: T, right: T];
interface Drawing {
  tilt: number; // of the whole swing, in degrees
  ropes: Pair<readonly [top: number, bow: number]>; // where each rope comes from, and how far it bends
  bar: readonly number[]; // height at x = 20, 50, 80, 110 and 140: it gives where the weight is
  torso: readonly [x: number, y: number, turn: number];
  head: number;
  body: { lean: number; bow: number; width: number; height: number }; tail: Line; legs: Pair<Line>;
  arms: Pair<Line>; // from the paw to the elbow; the shoulder is added, and sitting, the arm starts in the paw
  paws: Pair<readonly [x: number, y: number, turn: number]>;
  fore?: { side: 0 | 1; line: Line }; // a forearm raised in front of the face, from the elbow to the paw
}

const POSES: Record<Pose, Drawing> = {
  // hanging loosely, legs and tail trailing behind the swing
  idle: {
    tilt: 4.5, ropes: [[0, 7], [3, 5]], bar: [103.4, 106, 104.6, 106.2, 103.2], torso: [-6, 105, -11], head: 8,
    body: { lean: 3, bow: -2, width: 1, height: 1 },
    tail: [[88, 96, 12], [99, 111, 16], [115, 123, 18.5], [131, 124, 17.5], [143, 112, 14]],
    legs: [[[70, 96, 15], [66.5, 107, 13], [69.5, 117, 11.5], [77, 122.5, 14]], [[90, 95, 15], [92, 106, 13], [97, 114.5, 11.5], [105.5, 118, 14]]],
    arms: [[[47.5, 108, 12.5], [43.5, 131, 10.5], [49.5, 157, 12]], [[112.5, 108, 12.5], [119.5, 131, 10.5], [118.5, 154, 12]]],
    paws: [[47.5, 0, 0], [112.5, 0, 0]],
  },
  // sitting to one side, one paw on the rope and one at its mouth, the dots in the free space beside the ear
  thinking: {
    tilt: 2.5, ropes: [[-4, 1], [6, 11]], bar: [103.8, 106, 106, 104.4, 102.2], torso: [-5, -4, -3], head: -8,
    body: { lean: 2, bow: -2, width: 1, height: 0.97 },
    tail: [[90, 98, 12], [109, 109, 16], [128, 114, 18], [142, 104, 17], [141, 88, 13.5]],
    legs: [[[71, 98, 15], [63.5, 107, 16.5], [61.5, 119, 11.5], [67, 128, 14]], [[89, 98, 15], [96, 107, 16.5], [98.5, 119, 11.5], [93.5, 129.5, 14]]],
    arms: [[[52, 93, 13], [48, 87, 13], [51, 79, 13.5]], [[127, 67, 10.5], [115, 85, 11], [101, 79, 12]]],
    paws: [[0, 0, 0], [128, 66, -62]],
    fore: { side: 0, line: [[52, 93, 13], [55, 85, 11.5], [60, 77, 11], [68, 66.5, 18]] },
  },
  // swung the other way, one knee pulled up, looking at you
  waiting: {
    tilt: -3.5, ropes: [[4, -6], [-2, -8]], bar: [103, 105.8, 104.6, 106.4, 104], torso: [4, 105, 9], head: 5,
    body: { lean: -3.5, bow: 2, width: 0.99, height: 1 },
    tail: [[72, 97, 12], [59, 112, 16], [45, 118, 18.5], [31, 110, 17.5], [27, 94, 14]],
    legs: [[[70, 95, 15], [59.5, 102, 13.5], [56.5, 112, 11.5], [62, 120.5, 14]], [[89, 96, 15], [90, 108, 13], [85, 119, 11.5], [76.5, 125.5, 14]]],
    arms: [[[46.5, 108, 12.5], [40.5, 132, 10.5], [43.5, 155, 12]], [[114, 108, 12.5], [118, 130, 10.5], [111.5, 156, 12]]],
    paws: [[46.5, 0, 0], [114, 0, 0]],
  },
  // a big swing with both feet thrown forward, soles first
  completed: {
    tilt: 5, ropes: [[6, 12], [10, 10]], bar: [102.4, 106.4, 104.4, 106.6, 102.2], torso: [-3, 104, -15], head: 9,
    body: { lean: 4, bow: -4, width: 1.02, height: 0.97 },
    tail: [[84, 100, 13], [92, 119, 17], [109, 131, 19.5], [128, 127, 19], [137, 111, 15.5]],
    legs: [[[71, 96, 15], [64, 102, 15], [56, 104, 15], [49, 103, 15]], [[91, 92, 15], [100, 95, 15], [109, 93.5, 15], [116, 89, 15]]],
    arms: [[[45.5, 108, 12.5], [41, 129, 10.5], [49, 154, 12]], [[114, 108, 12.5], [122.5, 130, 10.5], [121, 151, 12]]],
    paws: [[45.5, 0, 0], [114, 0, 0]],
  },
  // curled up small: shoulders high, knees and feet together, tail wrapped around them
  error: {
    tilt: 1.5, ropes: [[-3, -9], [5, 9]], bar: [104.6, 106.6, 105.6, 106.2, 104.2], torso: [-2, 102, -2], head: 6,
    body: { lean: 0, bow: 1, width: 1.04, height: 0.9 },
    tail: [[94, 94, 12], [110, 105, 15.5], [107, 121, 17.5], [89, 130, 17], [69, 126, 13.5]],
    legs: [[[68, 93, 16], [70, 104, 15.5], [70, 113, 12.5], [73.5, 120, 13]], [[92, 93, 16], [90.5, 104, 15.5], [90.5, 113.5, 12.5], [87.5, 121, 13]]],
    arms: [[[53, 108, 12.5], [43, 126, 10.5], [44, 152, 12]], [[107, 108, 12.5], [118, 127, 10.5], [116.5, 152, 12]]],
    paws: [[53, 0, 0], [107, 0, 0]],
  },
  // sitting: thighs come forward over the bar, knees at its front edge, shins hang down
  coding: {
    tilt: 2, ropes: [[2, 3], [-3, -4]], bar: [102.4, 105, 106.4, 105, 102.6], torso: [0, -4, 0], head: -3,
    body: { lean: 0, bow: 0, width: 1.03, height: 0.96 },
    tail: [[92, 98, 12], [107, 113, 16], [112, 130, 18.5], [123, 143, 17], [138, 139, 13.5]],
    legs: [[[71, 98, 15], [64.5, 107, 16.5], [66, 119, 11.5], [71, 128, 14]], [[89, 98, 15], [96, 107, 16.5], [95.5, 120, 11.5], [98.5, 130.5, 14]]],
    arms: [[[55, 92, 10.5], [46.5, 87, 11], [49.5, 78, 12]], [[105, 92, 10.5], [113.5, 87, 11], [110.5, 78, 12]]],
    paws: [[56, 92, 40], [104, 92, -40]],
  },
  executing: {
    tilt: -2.5, ropes: [[-5, -4], [2, 4]], bar: [102.6, 105.4, 106.2, 104.6, 102.2], torso: [0, -4, 2], head: 4,
    body: { lean: 1, bow: -2, width: 1, height: 0.97 },
    tail: [[94, 97, 12], [113, 103, 16], [133, 99, 18], [142, 84, 16.5], [135, 71, 13]],
    legs: [[[71, 98, 15], [65, 107.5, 16.5], [69.5, 119.5, 11.5], [77.5, 128, 14]], [[89, 98, 15], [96, 106.5, 16.5], [101, 117, 11.5], [110, 123, 14]]],
    arms: [[[55, 96, 10.5], [46, 90, 11], [49, 79, 12]], [[103, 88.5, 10.5], [113, 88, 11], [111.5, 77.5, 12]]],
    paws: [[56, 95, 30], [102, 87, -52]],
  },
  reading: {
    tilt: 3.5, ropes: [[1, 6], [5, 2]], bar: [102.8, 104.6, 106, 105.4, 103], torso: [0, -4, -3], head: 5,
    body: { lean: -1.5, bow: 1, width: 1.06, height: 0.95 },
    tail: [[70, 98, 12], [57, 115, 16], [54, 133, 18.5], [42, 145, 17], [27, 140, 13.5]],
    legs: [[[71, 98, 15], [64, 106.5, 16.5], [61.5, 118, 11.5], [64, 129, 14]], [[89, 98, 15], [97, 106, 16.5], [102, 117, 11.5], [109, 125.5, 14]]],
    arms: [[[55, 88, 10.5], [45.5, 86, 11], [49, 77, 12]], [[106, 86, 10.5], [115, 85, 11], [111, 76, 12]]],
    paws: [[55, 89, 58], [106, 86, -58]],
  },
  // one paw on the rope, leaning out to look, feet dangling together
  searching: {
    tilt: -4.5, ropes: [[-2, -13], [-6, -5]], bar: [102, 104.8, 106.2, 105.6, 103.4], torso: [0, -4, 5], head: -3,
    body: { lean: -3, bow: 4, width: 0.98, height: 1 },
    tail: [[70, 97, 12], [52, 108, 16], [37, 121, 18], [23, 116, 17], [18, 101, 13.5]],
    legs: [[[72.5, 102, 14.5], [69.5, 109, 16], [70, 120, 11.5], [66.5, 129.5, 14]], [[89, 102, 14.5], [92, 109, 16], [94, 120, 11.5], [100.5, 128.5, 14]]],
    arms: [[[36, 70, 10.5], [42.5, 80, 11], [53, 80, 12]], [[122.5, 77, 10.5], [122, 88, 11], [110, 86, 12]]],
    paws: [[33.5, 68, 62], [121.5, 74.5, -4]],
  },
  writing: {
    tilt: 1, ropes: [[-1, 4], [4, -7]], bar: [103.2, 105.6, 106, 104.4, 102.2], torso: [0, -4, -1], head: -6,
    body: { lean: 1.5, bow: -3, width: 1.02, height: 0.96 },
    tail: [[90, 98, 12], [103, 115, 16], [119, 119, 18], [129, 131, 17], [141, 131, 13.5]],
    legs: [[[71, 98, 15], [62.5, 106, 16.5], [55, 115, 11.5], [47, 122.5, 14]], [[89, 98, 15], [91.5, 108, 16.5], [84.5, 119, 11.5], [80, 129.5, 14]]],
    arms: [[[60, 93, 10.5], [47.5, 89, 11], [49, 79, 12]], [[102, 87, 10.5], [112.5, 87.5, 11], [111, 78, 12]]],
    paws: [[60, 93, 66], [101, 85, -62]],
  },
};

// ---- from a middle line to an outline ----

const n1 = (n: number) => +n.toFixed(1);
const xy = (p: readonly [number, number]) => `${n1(p[0])} ${n1(p[1])}`;

// A smooth line (natural cubic spline) through the points; t runs from 0 to 1.
function smooth(line: readonly (readonly number[])[]): (t: number) => number[] {
  const last = line.length - 1;
  const at = [0];
  for (let i = 0; i < last; i++) at.push(at[i]! + Math.hypot(line[i + 1]![0]! - line[i]![0]!, line[i + 1]![1]! - line[i]![1]!));
  const gap = (i: number) => at[i + 1]! - at[i]!;
  const curves = line[0]!.map((_, k) => {
    const v = (i: number) => line[i]![k]!;
    const diag = [1], up = [0], rhs = [0];
    for (let i = 1; i < last; i++) {
      const m = gap(i - 1) / diag[i - 1]!;
      diag[i] = 2 * (gap(i - 1) + gap(i)) - m * up[i - 1]!; up[i] = gap(i);
      rhs[i] = 6 * ((v(i + 1) - v(i)) / gap(i) - (v(i) - v(i - 1)) / gap(i - 1)) - m * rhs[i - 1]!;
    }
    const bend = Array<number>(last + 1).fill(0);
    for (let i = last - 1; i > 0; i--) bend[i] = (rhs[i]! - up[i]! * bend[i + 1]!) / diag[i]!;
    return bend;
  });
  return (t) => {
    const s = t * at[last]!;
    let i = 0;
    while (i < last - 1 && s > at[i + 1]!) i++;
    const h = gap(i), a = at[i + 1]! - s, b = s - at[i]!;
    return curves.map((m, k) => (m[i]! * a ** 3 + m[i + 1]! * b ** 3) / (6 * h) + (line[i]![k]! / h - m[i]! * h / 6) * a + (line[i + 1]![k]! / h - m[i + 1]! * h / 6) * b);
  };
}

function limb(line: Line) {
  const f = smooth(line);
  const E = 1e-3;
  const dir = (t: number) => { const a = f(t - E), b = f(t + E), l = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!); return [(b[0]! - a[0]!) / l, (b[1]! - a[1]!) / l] as const; };
  const side = (t: number, s: 1 | -1) => { const [x, y, w] = f(t) as [number, number, number], [dx, dy] = dir(t); return [x - s * dy * w / 2, y + s * dx * w / 2] as const; };
  const speed = (t: number, s: 1 | -1) => { const a = side(t - E, s), b = side(t + E, s); return [(b[0] - a[0]) / (2 * E), (b[1] - a[1]) / (2 * E)] as const; };
  const edge = (from: number, to: number, s: 1 | -1, pieces: number) => {
    const step = (to - from) / pieces;
    return Array.from({ length: pieces }, (_, i) => {
      const a = from + step * i, b = a + step, p = side(a, s), q = side(b, s), u = speed(a, s), v = speed(b, s);
      return `C${xy([p[0] + u[0] * step / 3, p[1] + u[1] * step / 3])} ${xy([q[0] - v[0] * step / 3, q[1] - v[1] * step / 3])} ${xy(q)}`;
    }).join('');
  };
  // a rounded end; `long` is how far it reaches, 1 being half a circle
  const cap = (t: 0 | 1, long: number) => {
    const out = (t ? 1 : -1) * f(t)[2]! / 2 * 1.33 * long, s = t ? 1 : -1, a = side(t, s), b = side(t, s === 1 ? -1 : 1);
    const on = (p: readonly [number, number], q: 1 | -1) => { const v = speed(t, q), l = Math.hypot(...v); return xy([p[0] + v[0] / l * out, p[1] + v[1] / l * out]); };
    return `C${on(a, s)} ${on(b, s === 1 ? -1 : 1)} ${xy(b)}`;
  };
  const across = (t: number, end: readonly [number, number]) => { const p = f(t), [dx, dy] = dir(t); return `Q${xy([p[0]! + dx * 4.8, p[1]! + dy * 4.8])} ${xy(end)}`; };
  return {
    open: (pieces = 4, end = 1) => `M${xy(side(0, 1))}${edge(0, 1, 1, pieces)}${cap(1, end)}${edge(1, 0, -1, pieces)}`,
    closed: (pieces = 4, start = 1, end = 1) => `M${xy(side(0, 1))}${edge(0, 1, 1, pieces)}${cap(1, end)}${edge(1, 0, -1, pieces)}${cap(0, start)}Z`,
    band: (a: number, b: number) => `M${xy(side(a, 1))}${edge(a, b, 1, 1)}${across(b, side(b, -1))}${edge(b, a, -1, 1)}${across(a, side(a, 1))}Z`,
    tip: (a: number, end = 1) => `M${xy(side(a, 1))}${edge(a, 1, 1, 2)}${cap(1, end)}${edge(1, a, -1, 2)}${across(a, side(a, 1))}Z`,
    // short lines at the end of a leg: the toes
    toes: () => {
      const [x, y, w] = f(1) as [number, number, number], [dx, dy] = dir(1);
      return [-.2, .2].map((s) => { const px = x - dy * w * s, py = y + dx * w * s; return `M${xy([px + dx * w * .4, py + dy * w * .4])}L${xy([px + dx * w * .14, py + dy * w * .14])}`; }).join('');
    },
    // the outline without the start, where the limb grows out of another one
    from: (a: number) => `M${xy(side(a, 1))}${edge(a, 1, 1, 3)}${cap(1, 1)}${edge(1, a, -1, 3)}`,
    end: () => { const [x, y] = f(1) as [number, number]; const [dx, dy] = dir(1); return { x: n1(x), y: n1(y), turn: Math.round(Math.atan2(dy, dx) * 180 / Math.PI) + 90 }; },
  };
}

const BODY = 'M66 64C58 71.5 55 83 58.3 93.5 61.5 103.5 71 108.5 82 107.5 94.5 106.3 102.5 98 102 87 101.5 77.5 99 70.5 94 64Z';
const BELLY = 'M78.5 74C71 74.5 67.3 81.5 68 89 69 97.5 75 102.3 82 101.5 89.5 100.5 93.5 94.5 92.8 87 91.8 78.8 86.5 73.5 78.5 74Z';
const shape = (path: string, b: Drawing['body']) => path.replace(/([\d.]+) ([\d.]+)/g, (_, x: string, y: string) => {
  const down = (+y - 64) / 44; // 0 at the neck, 1 at the seat
  return xy([80 + (+x - 80) * b.width + b.lean * down ** 1.5 + b.bow * Math.sin(Math.PI * Math.min(1, Math.max(0, down))), 108 - (108 - +y) * b.height]);
});

// A raised forearm, and a patch that hides the line where it grows out of the upper arm.
function raised(line: Line, upperArm: Line) {
  const arm = limb(line), upper = smooth(upperArm);
  return { whole: arm.closed(), line: arm.from(.27), elbow: limb([0, .15, .3, .45].map((t) => { const [x, y, w] = upper(t) as [number, number, number]; return [x, y, w - 3] as const; })).closed() };
}

// A drawing with everything worked out, once for each pose.
function draw(pose: Pose) {
  const p = POSES[pose];
  const [tx, ty, turn] = p.torso;
  const a = turn * Math.PI / 180;
  const shoulder = (x: number, y: number, w: number): Point => [80 + tx + (x - 80) * Math.cos(a) - (y - 10) * Math.sin(a), 10 + ty + (x - 80) * Math.sin(a) + (y - 10) * Math.cos(a), w];
  const line = p.bar.map((y, i) => [20 + i * 30, y, 9] as const);
  const barAt = (x: number) => { const f = smooth(line), t = (x - 20) / 120, up = f(t + .01), down = f(t - .01); return { y: n1(f(t)[1]!), turn: n1(Math.atan2(up[1]! - down[1]!, up[0]! - down[0]!) * 180 / Math.PI) }; };
  const tail = limb(p.tail);
  return {
    ...p, barAt,
    ropeLines: p.ropes.map(([top, bow], i) => { const x = i ? 126 : 34; return `M${x + top} -260C${x + top} -120 ${x + bow} 30 ${x} ${n1(barAt(x).y - 3)}`; }),
    barLine: limb(line).closed(4, .55, .55), barShade: `M${line.map(([x, y]) => `${x} ${n1(y + 2.6)}`).join('L')}`,
    bodyLine: shape(BODY, p.body), bellyLine: shape(BELLY, p.body),
    tailLine: tail.open(6, 1.3), tailBands: tail.band(.2, .31) + tail.band(.42, .53) + tail.band(.64, .75), tailTip: tail.tip(.86, 1.3),
    fore: p.fore && raised(p.fore.line, [...p.arms[p.fore.side], p.fore.side ? shoulder(95.5, 76, 14.5) : shoulder(64.5, 76, 14.5)]), foreSide: p.fore?.side,
    legLines: p.legs.map((l) => limb(l)),
    armLines: p.arms.map((l, i) => limb([SIT.has(pose) && p.fore?.side !== i ? [p.paws[i]![0], p.paws[i]![1], 9] : l[0]!, ...l.slice(1), i ? shoulder(95.5, 76, 14.5) : shoulder(64.5, 76, 14.5)]).open()),
  };
}
const DRAWN = Object.fromEntries((Object.keys(POSES) as Pose[]).map((p) => [p, draw(p)])) as Record<Pose, ReturnType<typeof draw>>;

// A path that moves into its next shape instead of jumping to it.
function Shape({ d, ...rest }: { d: string } & SVGProps<SVGPathElement>) {
  return <path d={d} style={{ d: `path("${d}")` } as CSSProperties} {...rest} />;
}
// The same turn as an attribute, for the exported files, and as a style, so that it can change smoothly.
const turned = (x: number, y: number, deg: number, ox: number, oy: number) => ({ transform: `translate(${x} ${y}) rotate(${deg} ${ox} ${oy})`, style: { transform: `translate(${x}px, ${y}px) rotate(${deg}deg)` } });

export function Ropes({ pose }: { pose: Pose }) {
  const lines = DRAWN[pose].ropeLines;
  return <g className="c-ropes" fill="none">{lines.map((d, i) => <Shape key={i} d={d} stroke={INK} strokeWidth="8.4" />)}{lines.map((d, i) => <Shape key={i} d={d} stroke={ROPE} strokeWidth="2.4" />)}</g>;
}

export function Bar({ pose }: { pose: Pose }) {
  const { barLine, barShade, barAt } = DRAWN[pose];
  return (
    <g className="c-bar">
      <Shape d={barLine} fill="#b98453" />
      <Shape d={barShade} fill="none" stroke="#8f6038" strokeWidth="3" />
      <Shape d={barLine} fill="none" {...OUTER} />
      {/* the ropes go once around the bar */}
      {[34, 126].map((x) => <g key={x} transform={`translate(${x} ${barAt(x).y}) rotate(${barAt(x).turn})`}><path d="M-3.7 -6.2Q0 -7.2 3.7 -6.2L3.5 6.2Q0 7.4 -3.5 6.2Z" fill={ROPE} {...OUTER} /></g>)}
    </g>
  );
}

export function Tail({ pose }: { pose: Pose }) {
  const { tailLine, tailBands, tailTip } = DRAWN[pose];
  return <g className="c-tail"><Shape d={tailLine} fill={FUR} /><Shape d={tailBands} fill="#a63a0d" /><Shape d={tailTip} fill={LIMB} /><Shape d={tailLine} fill="none" {...OUTER} /></g>;
}

export function Legs({ pose }: { pose: Pose }) {
  const sit = SIT.has(pose);
  return (
    <g className="c-legs" fill={LIMB}>
      {DRAWN[pose].legLines.map((leg, i) => (
        <g key={i} className={i ? 'c-leg-r' : 'c-leg-l'}>
          <Shape d={sit ? leg.closed() : leg.open()} {...OUTER} />
          {pose === 'completed' ? <Sole {...leg.end()} /> : <Shape d={leg.toes()} fill="none" {...INNER} />}
        </g>
      ))}
    </g>
  );
}

// A foot seen from below.
function Sole({ x, y, turn }: { x: number; y: number; turn: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn})`}>
      <path d="M-8.8 3C-10.3 -2 -9 -8 -5.5 -9.5 -2 -11 2.5 -11 5.8 -9.3 9.3 -7.5 10.2 -2 8.8 3 7.3 8 -7 8.2 -8.8 3Z" {...OUTER} />
      <g fill="#b98453"><path d="M-4.3 1.8C-4.8 -1 -2.3 -2.8 0 -2.8S4.8 -1 4.3 1.8C3.8 4.3 -3.8 4.3 -4.3 1.8Z" /><ellipse cx="-4.7" cy="-5" rx="1.5" ry="1.9" transform="rotate(-18 -4.7 -5)" /><ellipse cx="0" cy="-6.5" rx="1.6" ry="1.9" /><ellipse cx="4.7" cy="-5" rx="1.5" ry="1.9" transform="rotate(18 4.7 -5)" /></g>
    </g>
  );
}

export function Body({ pose }: { pose: Pose }) {
  const { bodyLine, bellyLine } = DRAWN[pose];
  return <><Shape d={bodyLine} fill={FUR} {...OUTER} /><Shape d={bellyLine} fill={LIMB} /></>;
}

export function Arms({ pose }: { pose: Pose }) {
  return <g className="c-arms" fill={LIMB} {...OUTER}>{DRAWN[pose].armLines.map((d, i) => <Shape key={i} className={i ? 'c-arm-r' : 'c-arm-l'} d={d} />)}</g>;
}

export function Paws({ pose }: { pose: Pose }) {
  const sit = SIT.has(pose);
  const { paws, barAt, fore, foreSide } = DRAWN[pose];
  return (
    <g className="c-paws" key={sit ? 'sit' : 'hang'} fill={LIMB}>
      {paws.map(([x, y, turn], i) => foreSide === i ? null
        : sit
        ? <g key={i} className={i ? 'c-arm-r' : 'c-arm-l'}><g transform={`translate(${x} ${y}) rotate(${turn})`}><Mitt /></g></g>
        : <g key={i} transform={`translate(${x} ${barAt(x).y}) rotate(${barAt(x).turn})${i ? ' scale(-1 1)' : ''}`}><Grip /></g>)}
      {/* the elbow runs into the upper arm without a line, the wrist is narrow and the paw a wide mitten */}
      {fore && <><path d={fore.whole} {...OUTER} /><path d={fore.elbow} /><path d={fore.line} fill="none" {...OUTER} /></>}
    </g>
  );
}

// Hanging: a rounded mitten over the bar, with the thumb around it from below.
function Grip() {
  return (
    <>
      <path d="M3 7.5C5.5 11.5 12.5 10.5 12.5 5.5 12.5 2.5 9.5 1.5 7 2.5" {...OUTER} />
      <path d="M-9.6 0C-9.8 -5.5 -6 -8.6 0 -8.6S9.8 -5.5 9.6 0 6 8.2 0 8.2 -9.4 5.5 -9.6 0Z" {...OUTER} />
    </>
  );
}

// Sitting: the same mitten, resting on the edge of what it holds.
function Mitt() {
  return <path d="M-8.7 0C-8.9 -5.5 -5.3 -8.6 0 -8.6S8.9 -5.5 8.7 0 5.4 8.2 0 8.2 -8.5 5.3 -8.7 0Z" {...OUTER} />;
}

export function PandaOnSwing({ pose, mood = MOOD[pose] }: { pose: Pose; mood?: Mood }) {
  const sit = SIT.has(pose);
  const { tilt, torso, head } = DRAWN[pose];
  const place = turned(...torso, 80, 10);
  return (
    <svg viewBox="0 0 160 250" className={`companion ${sit ? 'sit' : 'hang'} pose-${pose}`} role="img" aria-label={t(POSE_TEXT[pose])}>
      <g className="c-swing" transform={`rotate(${tilt} 80 -60)`} style={{ '--tilt': `${tilt}deg`, transform: 'none' } as CSSProperties}>
        <g className="c-torso" {...place}><Tail pose={pose} /></g>
        <Ropes pose={pose} />
        <Bar pose={pose} />
        {/* hanging, the legs start behind the body; sitting, they come forward over the bar */}
        <g className="c-torso" {...place}>{!sit && <Legs pose={pose} />}<Body pose={pose} />{sit && <Legs pose={pose} />}</g>
        {/* the arms go behind the head and the prop, the paws in front, so the face and the prop stay free */}
        <Arms pose={pose} />
        <g className="c-torso" {...place}>
          <g className="c-head" transform={`rotate(${head} 80 72)`} style={{ transform: `rotate(${head}deg)` }}><g transform="translate(46 10) scale(.53)"><Face mood={mood} /></g></g>
          {pose === 'error' && <Drop />}
          {pose === 'thinking' && <Dots />}
          {/* the glass is held beside the face, so that both eyes stay visible */}
          <Prop pose={pose} place={pose === 'searching' ? 'translate(10 3)' : undefined} />
        </g>
        <Paws pose={pose} />
      </g>
    </svg>
  );
}

export function Drop() {
  return <path className="c-drop" d="M114.3 29.5C117.8 33.5 119.5 36.5 119.2 39.3 118.8 42.2 116.7 43.7 114.2 43.6 111.5 43.5 109.5 41.7 109.5 39 109.5 36.2 112 33 114.3 29.5Z" fill="#7cc4ee" {...INNER} />;
}

// Three dots that come up one after the other while it thinks.
export function Dots() {
  return <g className="c-dots" fill="#ffab3d" {...INNER}>{[0, 1, 2].map((i) => <circle key={i} className={`c-dot-${i + 1}`} cx={109.8 + i * 9} cy="19" r="3.5" />)}</g>;
}

export function Prop({ pose, place }: { pose: Pose; place?: string }) {
  if (pose === 'coding' || pose === 'executing') {
    return (
      <g className="c-prop">
        <rect x="56" y="70.5" width="48" height="31" rx="4.5" fill="#3b4150" {...INNER} />
        <rect x="49.5" y="99" width="61" height="7" rx="3.5" fill="#8d939e" {...INNER} />
        {pose === 'coding'
          ? <path d="M75 78.5L67.5 85.5 75 92.5M85 78.5L92.5 85.5 85 92.5" fill="none" stroke="#ffab3d" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          : <path d="M76 78.5L83.5 85.5 76 92.5" fill="none" stroke="#8fe0a8" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />}
      </g>
    );
  }
  if (pose === 'reading') return <g className="c-prop" fill="#f6e3c8" {...INNER}><path d="M80 79L56 73.5Q53 73 53 76V97Q53 99.3 55.5 99.9L80 105.5Z" /><path d="M80 79L104 73.5Q107 73 107 76V97Q107 99.3 104.5 99.9L80 105.5Z" /></g>;
  if (pose === 'writing') return <g className="c-prop" {...INNER}><rect x="59.5" y="75.5" width="37" height="28.5" rx="4" fill="#fff6e8" /><rect x="70" y="72" width="16" height="7" rx="3" fill="#b98453" /><g className="c-pencil"><path d="M84.5 99.5L87 92 103.5 72C105.8 69.8 109.8 73 108 75.8L91.8 95.8Z" fill="#ffab3d" /></g></g>;
  if (pose === 'searching') {
    return <g className="c-prop c-glass" transform={place}><path d="M107.7 59L110.5 69.5" stroke={INK} strokeWidth="7.5" strokeLinecap="round" /><path d="M107.7 59L110.5 69.5" stroke="#f0c48a" strokeWidth="4.5" strokeLinecap="round" /><circle cx="104" cy="45" r="12.5" fill="#cfe8f6" stroke={INK} strokeWidth="7.5" /><circle cx="104" cy="45" r="12.5" fill="none" stroke="#f0c48a" strokeWidth="4.5" /></g>;
  }
  return null;
}
