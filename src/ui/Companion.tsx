// The red panda on its swing. One drawing with movable parts: each pose only changes where the
// parts are, and the browser animates between them. See styles/companion.css.
import { t } from './i18n/index.ts';
import { useEffect, useRef, useState } from 'react';
import { isFinal, type Task } from '../shared/types.ts';
import { POSE_TEXT, poseFor, type Pose } from './companion-state.ts';
import { Face, type Mood } from './Panda.tsx';

const SIT = new Set<Pose>(['searching', 'reading', 'coding', 'executing', 'writing']);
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

export function PandaOnSwing({ pose, mood = MOOD[pose] }: { pose: Pose; mood?: Mood }) {
  const sit = SIT.has(pose);
  return (
    <svg viewBox="0 0 160 250" className={`companion ${sit ? 'sit' : 'hang'} pose-${pose}`} role="img" aria-label={t(POSE_TEXT[pose])}>
      <g className="c-swing">
        <path d="M34-260V104M126-260V104" stroke={ROPE} strokeWidth="2.6" />
        <g className="c-torso">
          <g className="c-tail" fill="none" strokeLinecap="round">
            <path d="M84 97C108 104 119 116 115 140" stroke="#e8601c" strokeWidth="16" />
            <path d="M84 97C108 104 119 116 115 140" stroke="#a63a0d" strokeWidth="16" strokeDasharray="6 8" strokeLinecap="butt" strokeDashoffset="-10" />
            <path d="M115.6 138L115 141" stroke={LIMB} strokeWidth="16" />
          </g>
        </g>
        <rect x="20" y="101" width="120" height="7" rx="3.5" fill="#b98453" /><rect x="20" y="105" width="120" height="3" rx="1.5" fill="#8f6038" />
        <g className="c-torso">
          <g className="c-legs" stroke={LIMB} strokeWidth="12.5" strokeLinecap="round" fill="none">
            <path className="c-leg-l" d="M71 98C69 107 68 114 67 122" /><path className="c-leg-r" d="M89 98C91 107 92 114 93 122" />
          </g>
          <ellipse cx="80" cy="84" rx="21" ry="22" fill="#e8601c" /><ellipse cx="80" cy="88" rx="14" ry="16" fill={LIMB} />
          <g className="c-head"><g transform="translate(46 10) scale(.53)"><Face mood={mood} /></g></g>
          {pose === 'error' && <path className="c-drop" d="M112 30q6 8 0 12-6-4 0-12Z" fill="#7cc4ee" />}
          {pose === 'completed' && <g className="c-sparks" fill="#ffab3d"><path d="M40 22l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" /><path d="M122 14l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" /><circle cx="118" cy="46" r="2.4" /><circle cx="44" cy="50" r="2" /></g>}
          <Prop pose={pose} />
        </g>
        <g className="c-arms" stroke={LIMB} strokeWidth="11" strokeLinecap="round" fill="none"><path className="c-arm-l" /><path className="c-arm-r" /></g>
      </g>
    </svg>
  );
}

function Prop({ pose }: { pose: Pose }) {
  if (pose === 'coding' || pose === 'executing') {
    return (
      <g className="c-prop">
        <path d="M53 99h54l4 5H49Z" fill="#8d939e" />
        <rect x="55" y="71" width="50" height="30" rx="3.5" fill="#3b4150" stroke="#8d939e" strokeWidth="1.6" />
        {pose === 'coding'
          ? <path d="M73 80l-6 6 6 6M87 80l6 6-6 6M82.500 78l-5 16" stroke="#ffab3d" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          : <path d="M70 80l6 6-6 6M81 93h10" stroke="#8fe0a8" strokeWidth="2.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />}
      </g>
    );
  }
  if (pose === 'reading') {
    return <g className="c-prop"><path d="M80 78C72 73 62 73 53 76V101C62 98 72 98 80 103 88 98 98 98 107 101V76C98 73 88 73 80 78Z" fill="#f6e3c8" stroke="#a5754d" strokeWidth="2" strokeLinejoin="round" /><path d="M80 78V103M59 82q8-2 15 1M59 88q8-2 15 1M86 83q7-3 15-1M86 89q7-3 15-1" stroke="#b98f68" strokeWidth="1.6" fill="none" /></g>;
  }
  if (pose === 'writing') {
    return <g className="c-prop"><rect x="60" y="78" width="36" height="25" rx="2.500" fill="#fff6e8" stroke="#a5754d" strokeWidth="1.800" /><path className="c-lines" d="M66 85h24M66 90.500h24M66 96h15" stroke="#b98f68" strokeWidth="1.800" /><path className="c-pencil" d="M93 92l11-17" stroke="#ffab3d" strokeWidth="4" strokeLinecap="round" /></g>;
  }
  if (pose === 'searching') {
    return <g className="c-prop c-glass"><circle cx="104" cy="45" r="13" fill="#cfe8f6" fillOpacity=".45" stroke="#f0c48a" strokeWidth="4" /><path d="M108 58l3 12" stroke="#f0c48a" strokeWidth="5" strokeLinecap="round" /></g>;
  }
  return null;
}
