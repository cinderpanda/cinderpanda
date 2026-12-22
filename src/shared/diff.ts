// What changed between two versions of a file, line by line.
export interface Line { kind: 'same' | 'add' | 'del'; text: string; a?: number; b?: number } // a, b: line numbers, old and new
const MOST = 6_000_000; // beyond this many comparisons, the differing middle is shown as a whole

export function diff(before: string, after: string): Line[] {
  const a = before ? before.split(/\r?\n/) : [];
  const b = after ? after.split(/\r?\n/) : [];
  let top = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  let end = 0;
  while (end < a.length - top && end < b.length - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const n = a.length - top - end;
  const m = b.length - top - end;
  const out: Line[] = [];
  const same = (i: number, j: number) => out.push({ kind: 'same', text: a[i], a: i + 1, b: j + 1 });
  const del = (i: number) => out.push({ kind: 'del', text: a[i], a: i + 1 });
  const add = (j: number) => out.push({ kind: 'add', text: b[j], b: j + 1 });
  for (let i = 0; i < top; i++) same(i, i);
  if (n * m > MOST) {
    for (let i = 0; i < n; i++) del(top + i);
    for (let j = 0; j < m; j++) add(top + j);
  } else {
    // Longest common part, from the back, so the lines can then be read off in order.
    const w = m + 1;
    const len = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i * w + j] = a[top + i] === b[top + j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[top + i] === b[top + j]) { same(top + i, top + j); i++; j++; }
      else if (i < n && (j >= m || len[(i + 1) * w + j] >= len[i * w + j + 1])) { del(top + i); i++; }
      else { add(top + j); j++; }
    }
  }
  for (let k = end; k > 0; k--) same(a.length - k, b.length - k);
  return out;
}
export const countChanges = (lines: Line[]) => ({ added: lines.filter((l) => l.kind === 'add').length, removed: lines.filter((l) => l.kind === 'del').length });

// Only the changes with a few lines around them. A number stands for that many equal lines left out.
export function hunks(lines: Line[], around = 3): (Line | number)[] {
  const near = new Uint8Array(lines.length);
  lines.forEach((l, i) => { if (l.kind !== 'same') near.fill(1, Math.max(0, i - around), i + around + 1); });
  const out: (Line | number)[] = [];
  lines.forEach((l, i) => {
    const last = out.at(-1);
    if (near[i]) out.push(l); else if (typeof last === 'number') out[out.length - 1] = last + 1; else out.push(1);
  });
  return out;
}
