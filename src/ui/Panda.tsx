// Cinderpanda's mascot: a red panda drawn from a few flat, smooth shapes with two line weights.
// The tuft between the ears is the cinderpanda flame. It grows out of the fur and burns with the mood.
export type Mood = 'idle' | 'thinking' | 'searching' | 'reading' | 'working' | 'waiting' | 'done' | 'error';

export const INK = '#3e2723';
export const FUR = '#e8601c';
const CREAM = '#ffe6cf';
const FLAME = '#ffab3d';
const GLOW = '#ffe0a3';

// Two weights: 3 for the silhouette, 1.5 for everything inside it. The companion draws the head at .53,
// so here they are 5.66 and 2.83.
const round = { stroke: INK, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const OUTER = { ...round, strokeWidth: 5.66 };
const INNER = { ...round, strokeWidth: 2.83 };

// One smooth outline with a single soft tuft on each cheek. The left side mirrors the right.
const SIDE_R = 'C118.3 72 119.4 77.5 121.3 82.5 122.2 85 121 86.8 118.5 86.8 115.3 87 113.2 89.5 110.5 94';
const SIDE_L = 'C14.8 89.5 12.7 87 9.5 86.8 7 86.8 5.8 85 6.7 82.5 8.6 77.5 9.7 72 11 65';
const HEAD = `M85.5 31.3C101.5 35.5 114 48.5 117 65${SIDE_R}C101.5 109 84.5 116 64 116S26.5 109 17.5 94${SIDE_L}C14 48.5 27 36.5 43.5 32.3`;

// The flame, drawn once and bent for each mood: height, width and how far the tip leans.
const TUFT = 'M43.5 32.3C48 29.5 47.5 22 43 12 51.5 13.5 57 18 60 23.5 58 14.5 62.5 7 72 3.5 71 11.5 82.5 15.5 82.5 25 82.5 28 83 30 85.5 31.3';
const GOLD = 'M47 26C47 21.5 45 16.5 43 12 51.5 13.5 57 18 60 23.5 58 14.5 62.5 7 72 3.5 71 11.5 82.5 15.5 82.5 25 82.5 36.5 74 45 64.5 45S47 36.5 47 26Z';
const CORE = 'M69 14C68.5 21 75.5 24 75.3 31 75 36.8 70.5 40.3 65.3 40 59.8 39.5 56.8 35 58.5 30.5 60 26.5 67 22 69 14Z';
const CORE_BRIGHT = 'M69.5 9.5C69 18 78 22 77.7 30.5 77.3 37.8 71.5 42 65 41.7 57.5 41 53.5 35.5 55.5 29.5 57.5 24.5 67.5 19.5 69.5 9.5Z';
const BURN: Record<Mood, readonly [height: number, width: number, lean: number]> = {
  idle: [.8, 1, 0], thinking: [.78, .88, -6], searching: [.8, .95, 6], reading: [.66, .9, -1], working: [.74, .92, 3], waiting: [.74, .92, -3], done: [1, 1, 0], error: [.54, .96, 9],
};
const bend = (path: string, [height, width, lean]: readonly [number, number, number]) => path.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, a: string, b: string) => {
  const up = Math.max(0, 31.5 - +b) / 28; // 0 at the fur, 1 at the tip
  const x = 65 + (+a - 65) * (1 + (width - 1) * Math.min(1, up * 2.5)) + lean * up ** 1.4;
  return `${+x.toFixed(1)} ${+(+b + up * 28 * (1 - height)).toFixed(1)}`;
});

function Flame({ mood, small }: { mood: Mood; small: boolean }) {
  const burn = BURN[mood];
  const tuft = bend(TUFT, burn);
  return (
    <g className={`panda-flame flame-${mood}`}>
      <path d={tuft} fill={FUR} />
      <path d={bend(GOLD, burn)} fill={FLAME} />
      {!small && <path d={bend(mood === 'done' ? CORE_BRIGHT : CORE, burn)} fill={GLOW} />}
      <path d={tuft} fill="none" {...OUTER} />
    </g>
  );
}

// Open eyes are always the same: two smooth ovals, level and mirrored around the middle of the face (x = 64),
// each with one catchlight. A mood only changes their size, where they look and the brows and mouth around them.
interface Look { rx?: number; ry?: number; look?: readonly [x: number, y: number]; down?: number; brows: readonly [left: string, right: string]; mouth: string }
const GRIN = 'M54.5 98.5C56.5 103 62 103 64 98.5 67.5 105 77 104 80.5 93.5M64 93V98.5';
const LOOKS: Record<Mood, Look> = {
  idle: { brows: ['M35.5 53Q41 46.5 50 48', 'M78.5 50.5Q87 49.5 92.5 55.5'], mouth: GRIN },
  thinking: { look: [1.2, -1.5], brows: ['M35.5 51.5Q41.5 45 50 47', 'M78.5 47.5Q87 45.5 92.5 51.5'], mouth: 'M59 101.5Q66 103.5 72.5 99M64 93V97' },
  searching: { rx: 8.9, ry: 10.3, look: [2, 0], brows: ['M35.5 51.5Q41.5 45 50 47', 'M78 47Q86.5 45 92.5 51.5'], mouth: GRIN },
  reading: { look: [0, 1.5], down: 3, brows: ['M35.5 50.5Q42 44.5 50 46.5', 'M78 46.5Q86 44.5 92.5 50.5'], mouth: 'M55.5 98.5C57.5 102.5 62 102.5 64 98.5 66 102.5 70.5 102.5 72.5 98.5M64 93V98.5' },
  working: { look: [0, 1.5], down: 3, brows: ['M36 52.5Q42.5 47.5 50.5 50', 'M77.5 50Q85.5 47.5 92 52.5'], mouth: 'M55.5 98.5C57.5 102.5 62 102.5 64 98.5 66.5 103.5 73.5 103 76.5 97M64 93V98.5' },
  waiting: { look: [.8, -.5], brows: ['M35.5 52Q41.5 45.5 50 47.5', 'M78 45Q86.5 42 92.5 47.5'], mouth: 'M56.5 100Q64 105 71.5 100M64 93V96.5' },
  done: { brows: ['M35.5 53.5Q41 47 50 48.5', 'M78 48.5Q87 47 92.5 53.5'], mouth: 'M50.5 95C52.5 103 62 103.5 64 97.5 66 103.5 75.5 103 77.5 95M64 92V97.5' },
  error: { rx: 9.2, ry: 10, look: [0, -1], brows: ['M33.5 54Q41 51.5 48.5 46', 'M79.5 46Q87 51.5 94.5 54'], mouth: 'M56 103.5Q60 98.5 64 101.5T72 101' },
};

function Eyes({ mood, small }: { mood: Mood; small: boolean }) {
  // content: the only closed eyes, level and mirrored like the open ones
  if (mood === 'done' && !small) return <path d="M36.5 74C39 59.7 51 59.7 53.5 74M74.5 74C77 59.7 89 59.7 91.5 74" fill="none" {...OUTER} />;
  const { rx = 8.4, ry = 9.8, look: [x, y] = [0, 0] } = small ? { rx: 10, ry: 11.3 } : LOOKS[mood];
  const light = small ? 4 : 3.2;
  return (
    <g className={`panda-blink eyes-${mood}`}>
      {[45, 83].map((cx) => <g key={cx}><ellipse cx={cx + x * .6} cy={70 + y * .6} rx={rx} ry={ry} fill={INK} /><circle cx={cx + x + rx * .3} cy={70 + y - ry * .36} r={light} fill="#fff" /></g>)}
    </g>
  );
}

function Mouth({ mood }: { mood: Mood }) {
  return <path d={LOOKS[mood].mouth} fill="none" {...INNER} />;
}

// The head on its own, without a frame, so the logo and the companion share it.
export function Face({ mood = 'idle', small = false }: { mood?: Mood; small?: boolean }) {
  const { brows, down = 0 } = LOOKS[mood];
  return (
    <>
      {/* ears */}
      <g className="panda-ear-l"><path d="M28 50C15 43 7.5 29 8.5 18.5 9.3 10.5 16 7.5 24.5 10 36 13.5 46 21.5 53 31Z" fill={CREAM} {...OUTER} /><path d="M20 24C19.5 21.5 21 20.5 23.5 21.3 31 23.7 37 28.5 42 35.5L28 48C23.5 41.5 20.8 33 20 24Z" fill={INK} /></g>
      <g className="panda-ear-r"><path d="M100 50C113 43 120.5 29 119.5 18.5 118.7 10.5 112 7.5 103.5 10 92 13.5 82 21.5 75 31Z" fill={CREAM} {...OUTER} /><path d="M108 24C108.5 21.5 107 20.5 104.5 21.3 97 23.7 91 28.5 86 35.5L100 48C104.5 41.5 107.2 33 108 24Z" fill={INK} /></g>
      {/* head and cheeks, under one smooth outline */}
      <path d={HEAD} fill={FUR} />
      <g fill={CREAM}>
        <path d={`M45.5 113.7C33.5 110.7 24 104.5 17.5 94${SIDE_L}C23 65.5 32 74 34.5 85.5 36.8 96 39.5 105.5 45.5 113.7Z`} />
        <path d={`M117 65${SIDE_R}C104 104.5 94.5 110.7 82.5 113.7 88.5 105.5 91.2 96 93.5 85.5 96 74 105 65.5 117 65Z`} />
      </g>
      <path d={HEAD} fill="none" {...OUTER} />
      <Flame mood={mood} small={small} />
      {/* looking down at something moves the whole face down a little */}
      <g transform={down ? `translate(0 ${down})` : undefined}>
        <g fill="none" stroke={CREAM} strokeWidth="5.5" strokeLinecap="round"><path d={brows[0]} /><path d={brows[1]} /></g>
      </g>
      <g transform={down ? `translate(0 ${down * .6})` : undefined}>
        <ellipse cx="64" cy="95" rx={mood === 'done' ? 21 : 20} ry="15.5" fill={CREAM} />
        <path d="M54.5 84.5C57 80.5 71 80.5 73.5 84.5 75 88.5 69 93.5 64 93.5S53 88.5 54.5 84.5Z" transform={small ? 'translate(64 87) scale(1.3) translate(-64 -87)' : mood === 'done' ? 'translate(0 -1)' : undefined} fill={INK} />
        {!small && <Mouth mood={mood} />}
      </g>
      <g transform={down ? `translate(0 ${down})` : undefined}><Eyes mood={mood} small={small} /></g>
    </>
  );
}

export function Panda({ size = 64 }: { size?: number }) {
  return <svg viewBox="0 0 128 128" width={size} height={size} className="panda" aria-hidden>{size < 30 ? <Face small /> : <g transform="rotate(-4 64 72)"><Face /></g>}</svg>;
}
