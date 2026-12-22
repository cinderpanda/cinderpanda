// Cinderpanda's mascot: a red panda drawn from a few flat shapes so it stays readable at 16 px.
// The tuft between the ears is the cinderpanda flame.
export type Mood = 'idle' | 'thinking' | 'searching' | 'reading' | 'working' | 'waiting' | 'done' | 'error';

const INK = '#2b1712';
const FUR = '#e8601c';
const FUR_DARK = '#b63f10';
const CREAM = '#ffe6cf';

function Eyes({ mood }: { mood: Mood }) {
  const line = { fill: 'none', stroke: INK, strokeWidth: 5, strokeLinecap: 'round' as const };
  if (mood === 'done') return <g {...line}><path d="M38 71q7-9 14 0" /><path d="M76 71q7-9 14 0" /></g>;
  if (mood === 'error') return <g {...line}><path d="M39 66l12 6" /><path d="M89 66l-12 6" /><path d="M40 75h10M78 75h10" strokeWidth="4" /></g>;
  const [dx, dy] = ({ thinking: [2.5, -3], searching: [-3, 1], reading: [0, 2], working: [0, 2.5], waiting: [3, 0], idle: [0, 0] } as const)[mood];
  return (
    <g>
      <g className={`panda-blink eyes-${mood}`}>
        <ellipse cx="45" cy="70" rx="7.5" ry="8.5" fill={INK} /><ellipse cx="83" cy="70" rx="7.5" ry="8.5" fill={INK} />
        <circle cx={47 + dx} cy={67 + dy} r="2.6" fill="#fff" /><circle cx={85 + dx} cy={67 + dy} r="2.6" fill="#fff" />
      </g>
      {mood === 'working' && <g fill={FUR}><path d="M35 59h20v7H35zM73 59h20v7H73z" /></g>}
    </g>
  );
}

// The head on its own, without a frame, so the logo and the companion share it.
export function Face({ mood = 'idle', small = false }: { mood?: Mood; small?: boolean }) {
  return (
    <>
      {/* ears */}
      <g fill={CREAM} stroke="#e0a67c" strokeWidth="2.2"><path d="M14 22Q12 10 25 14L51 29 25 57Q13 42 14 22Z" /><path d="M114 22Q116 10 103 14L77 29l26 28Q115 42 114 22Z" /></g>
      <path d="M24 25l17 9-15 14Q22 37 24 25Z" fill={INK} /><path d="M104 25l-17 9 15 14q4-11 2-23Z" fill={INK} />
      {/* head */}
      <path d="M64 27C93 27 114 45 117 70 119 92 95 115 64 115S9 92 11 70C14 45 35 27 64 27Z" fill={FUR} />
      {/* flame tuft */}
      <path className="panda-flame" d="M64 45C51 41 48 30 55 21 56 26 59 27 60 25 61 18 60 11 66 5 66 14 77 20 78 30 79 38 73 44 64 45Z" fill="#ffab3d" />
      {!small && <path d="M64 43C58 41 57 35 61 30 62 33 64 32 65 27 70 32 72 40 64 43Z" fill="#ffe0a3" />}
      {/* cheeks and brows */}
      <path d="M11 73C21 69 31 75 35 87 38 96 45 103 53 111 30 109 9 93 11 73Z" fill={CREAM} />
      <path d="M117 73C107 69 97 75 93 87 90 96 83 103 75 111 98 109 119 93 117 73Z" fill={CREAM} />
      <path d="M35 55q8-9 17-3-7 1-11 6Z" fill={CREAM} /><path d="M93 55q-8-9-17-3 7 1 11 6Z" fill={CREAM} />
      {/* the dark tear marks every red panda has */}
      {!small && <g fill={FUR_DARK}><path d="M39 78q6 4 12 1-1 14 5 25-14-8-17-26Z" /><path d="M89 78q-6 4-12 1 1 14-5 25 14-8 17-26Z" /></g>}
      {/* muzzle */}
      <ellipse cx="64" cy="94" rx="19" ry="16" fill={CREAM} />
      <path d="M55 84q9-5 18 0 0 8-9 10-9-2-9-10Z" fill={INK} />
      {!small && (mood === 'error'
        ? <path d="M57 103q7-5 14 0" fill="none" stroke={INK} strokeWidth="3.2" strokeLinecap="round" />
        : <path d="M64 93v4m-8 1q4 5 8 0 4 5 8 0" fill="none" stroke={INK} strokeWidth="3.2" strokeLinecap="round" />)}
      <Eyes mood={mood} />
    </>
  );
}

export function Panda({ size = 64 }: { size?: number }) {
  return <svg viewBox="0 0 128 128" width={size} height={size} className="panda" aria-hidden><Face small={size < 30} /></svg>;
}
