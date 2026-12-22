// Watches the PC while a model on it writes, and adds up what a chat has used. It runs only during
// local replies: one small helper reads the graphics card, another the model's own program. What a
// PC doesn't report stays empty. Nothing is estimated; only the speed while writing is counted from
// the pieces of text as they arrive, and replaced by the program's own count at the end.
import { spawn, type ChildProcess } from 'node:child_process';
import { cpus, freemem, totalmem } from 'node:os';
import type { Load, LocalUse, Task } from '../../shared/types.ts';
import type { Usage } from '../providers/types.ts';
import { withoutSecrets } from '../redact.ts';
import { NVIDIA_SMI, POWERSHELL } from '../windows.ts';

const GB = 1e9;
const TICK_MS = 1000;
const LINGER_MS = 15_000; // a task asks the model many times, so the helpers wait a little for the next one
const STALE_MS = 8000;

export interface GpuSample { at: number; gpu?: number; memoryBusy?: number; usedGb?: number; ofGb?: number; watts?: number; celsius?: number }
export interface ProcSample { at: number; cpuMs: Map<number, number>; ramGb: number }
export interface Watch { stop(): void }
export interface Eyes { gpu(on: (s: GpuSample) => void): Watch; programs(names: string[], on: (s: ProcSample) => void): Watch }

const PROGRAMS: Record<string, string[]> = { ollama: ['ollama', 'ollama_llama_server', 'llama-server'], lmstudio: ['LM Studio', 'llama-server'], llamacpp: ['llama-server'] };

interface Reading { task: Task; engine: string; startedAt: number; first?: number; last?: number; tokens: number; cpu: Map<number, [number, number]>; gpuMs?: number; seenMs?: number; wh?: number; ram?: number; vram?: number; lastGpu?: number }

export class Monitor {
  private readings = new Set<Reading>();
  private watches: Watch[] = [];
  private watching = ''; // the source the program helper looks at
  private gpu?: GpuSample;
  private proc?: ProcSample;
  private prevProc?: ProcSample;
  private cpuBefore = times();
  private timer?: NodeJS.Timeout;
  private linger?: NodeJS.Timeout;
  private emit: (l: Load | null) => void; private enabled: () => boolean; private eyes: Eyes;
  constructor(emit: (l: Load | null) => void, enabled: () => boolean, eyes: Eyes = REAL) { this.emit = emit; this.enabled = enabled; this.eyes = eyes; }

  start(task: Task, engine: string) {
    const r: Reading = { task, engine, startedAt: Date.now(), tokens: 0, cpu: new Map() };
    this.readings.add(r);
    if (this.enabled()) this.look(task.provider);
    let done = false;
    return {
      tokens: (n: number) => { r.tokens = n; r.last = Date.now(); r.first ??= r.last; },
      stop: (usage?: Usage) => {
        if (done) return;
        done = true;
        this.readings.delete(r);
        task.use = addUse(task.use, r, usage);
        if (this.readings.size) return;
        clearInterval(this.timer);
        this.timer = undefined;
        this.emit(null);
        this.linger = setTimeout(() => this.close(), LINGER_MS);
        this.linger.unref();
      },
    };
  }

  private look(source: string) {
    clearTimeout(this.linger);
    if (this.watching !== source) {
      this.close();
      this.watching = source;
      this.watches = [this.eyes.gpu((s) => this.onGpu(s)), this.eyes.programs(PROGRAMS[source] ?? [], (s) => this.onProc(s))];
    }
    if (!this.timer) { this.cpuBefore = times(); this.timer = setInterval(() => this.tick(), TICK_MS); }
  }
  private onGpu(s: GpuSample) {
    for (const r of this.readings) {
      const ms = Math.max(0, Math.min(s.at - (r.lastGpu ?? r.startedAt), 8000));
      r.lastGpu = s.at;
      if (s.gpu !== undefined) { r.gpuMs = (r.gpuMs ?? 0) + (ms * s.gpu) / 100; r.seenMs = (r.seenMs ?? 0) + ms; }
      if (s.watts !== undefined) r.wh = (r.wh ?? 0) + (s.watts * ms) / 3_600_000;
      r.vram = most(r.vram, s.usedGb);
    }
    this.gpu = s;
  }
  private onProc(s: ProcSample) {
    this.prevProc = this.proc;
    this.proc = s;
    if (!s.cpuMs.size) return;
    for (const r of this.readings) {
      for (const [pid, ms] of s.cpuMs) r.cpu.set(pid, [r.cpu.get(pid)?.[0] ?? ms, ms]);
      r.ram = most(r.ram, s.ramGb);
    }
  }

  private tick() {
    const now = times();
    const spent = now.all - this.cpuBefore.all;
    const cpu = spent > 0 ? 100 * (1 - (now.idle - this.cpuBefore.idle) / spent) : undefined;
    this.cpuBefore = now;
    const gpu = fresh(this.gpu);
    const proc = fresh(this.proc);
    const before = proc && this.prevProc;
    const engineMs = before && proc.at > before.at ? [...proc.cpuMs].reduce((n, [pid, ms]) => n + Math.max(0, ms - (before.cpuMs.get(pid) ?? ms)), 0) / (proc.at - before.at) : undefined;
    for (const r of this.readings) {
      const secs = r.first && r.last ? (r.last - r.first) / 1000 : 0;
      this.emit({
        taskId: r.task.id, conversationId: r.task.conversationId, engine: r.engine, cpu, ramGb: (totalmem() - freemem()) / GB, ramOfGb: totalmem() / GB,
        gpu: gpu?.gpu, gpuMemory: gpu?.memoryBusy, vramGb: gpu?.usedGb, vramOfGb: gpu?.ofGb, watts: gpu?.watts, celsius: gpu?.celsius,
        engineCpu: engineMs === undefined ? undefined : Math.min(100, (100 * engineMs) / cpus().length), engineRamGb: proc?.cpuMs.size ? proc.ramGb : undefined,
        tokens: r.tokens, perSecond: secs >= 1 ? (r.tokens - 1) / secs : undefined,
      });
    }
  }
  close() {
    clearInterval(this.timer);
    clearTimeout(this.linger);
    this.timer = undefined;
    for (const w of this.watches) w.stop();
    this.watches = [];
    this.watching = '';
    this.gpu = this.proc = this.prevProc = undefined;
  }
}

const fresh = <T extends { at: number }>(s?: T) => (s && Date.now() - s.at < STALE_MS ? s : undefined);
const times = () => cpus().reduce((n, c) => ({ idle: n.idle + c.times.idle, all: n.all + Object.values(c.times).reduce((a, b) => a + b, 0) }), { idle: 0, all: 0 });
const plus = (a?: number, b?: number) => (a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0));
const most = (a?: number, b?: number) => (a === undefined ? b : b === undefined ? a : Math.max(a, b));

function addUse(u: LocalUse | undefined, r: Reading, usage?: Usage): LocalUse {
  // One look shows a state, two show what happened in between.
  const spans = [...r.cpu.values()];
  const cpuMs = spans.some(([a, b]) => b > a) ? spans.reduce((n, [a, b]) => n + b - a, 0) : undefined;
  return sumUse(u, {
    replies: 1, input: usage?.input ?? 0, output: usage?.output ?? r.tokens, ms: Date.now() - r.startedAt, readMs: usage?.readMs, writeMs: usage?.writeMs,
    cpuMs, gpuMs: r.gpuMs, gpuSeenMs: r.seenMs, ramPeakGb: r.ram, vramPeakGb: r.vram, wattHours: r.wh,
  });
}
export const sumUse = (a: LocalUse | undefined, b: LocalUse): LocalUse => (!a ? b : {
  replies: a.replies + b.replies, input: a.input + b.input, output: a.output + b.output, ms: a.ms + b.ms, readMs: plus(a.readMs, b.readMs), writeMs: plus(a.writeMs, b.writeMs),
  cpuMs: plus(a.cpuMs, b.cpuMs), gpuMs: plus(a.gpuMs, b.gpuMs), gpuSeenMs: plus(a.gpuSeenMs, b.gpuSeenMs), ramPeakGb: most(a.ramPeakGb, b.ramPeakGb), vramPeakGb: most(a.vramPeakGb, b.vramPeakGb), wattHours: plus(a.wattHours, b.wattHours),
});

// ---- the helpers ----
function lines(child: ChildProcess, on: (line: string) => void) {
  let rest = '';
  child.stdout!.setEncoding('utf8').on('data', (d: string) => { const parts = (rest + d).split(/\r?\n/); rest = parts.pop()!; for (const p of parts) if (p.trim()) on(p); });
  child.on('error', () => {}); // not there: the values stay empty
}
const num = (s: string | undefined) => { const n = Number(s?.trim().replace(',', '.')); return s?.trim() && Number.isFinite(n) ? n : undefined; };

// NVIDIA's own tool, one line per look. "[N/A]" for what a card doesn't report.
export function readNvidia(line: string, at = Date.now()): GpuSample | undefined {
  const p = line.split(',').map(num);
  if (p.length < 6 || p.every((x) => x === undefined)) return undefined;
  const gb = (mib?: number) => (mib === undefined ? undefined : (mib * 1048576) / GB);
  return { at, gpu: p[0], memoryBusy: p[1], usedGb: gb(p[2]), ofGb: gb(p[3]), watts: p[4], celsius: p[5] };
}
// "id|processor milliseconds|bytes" for each program, joined with ";".
export function readPrograms(line: string, at = Date.now()): ProcSample {
  const cpuMs = new Map<number, number>();
  let bytes = 0;
  for (const part of line.split(';')) {
    const [pid, ms, ram] = part.split('|').map(num);
    if (pid === undefined || ms === undefined) continue;
    cpuMs.set(pid, ms);
    bytes += ram ?? 0;
  }
  return { at, cpuMs, ramGb: bytes / GB };
}

const quiet = { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] as ['ignore', 'pipe', 'ignore'] };
const powershell = (script: string) => spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { ...quiet, env: withoutSecrets(process.env) });
// Each loop ends by itself when Cinderpanda is gone, also after a crash.
const whileCinderpanda = (body: string) => `while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) { ${body} }`;

const REAL: Eyes = {
  gpu(on) {
    let stopped = false;
    let child: ChildProcess = spawn(NVIDIA_SMI, ['--id=0', '--query-gpu=utilization.gpu,utilization.memory,memory.used,memory.total,power.draw,temperature.gpu', '--format=csv,noheader,nounits', '-lms', '1000'], { ...quiet, env: withoutSecrets(process.env) });
    lines(child, (l) => { const s = readNvidia(l); if (s) on(s); });
    // Other cards: Windows' own counters. They are slow to read, so they are asked rarely.
    child.once('error', () => {
      if (stopped) return;
      child = powershell(whileCinderpanda("$u = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction SilentlyContinue | Group-Object { $_.Name -replace '^pid_\\d+_', '' } | ForEach-Object { ($_.Group | Measure-Object UtilizationPercentage -Sum).Sum } | Measure-Object -Maximum; $m = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory -ErrorAction SilentlyContinue | Measure-Object DedicatedUsage -Maximum; \"$($u.Maximum)|$($m.Maximum)\"; Start-Sleep -Seconds 3"));
      lines(child, (l) => { const [busy, bytes] = l.split('|').map(num); on({ at: Date.now(), gpu: busy === undefined ? undefined : Math.min(100, busy), usedGb: bytes ? bytes / GB : undefined }); });
    });
    return { stop() { stopped = true; child.kill(); } };
  },
  programs(names, on) {
    if (!names.length) return { stop() {} };
    const child = powershell(whileCinderpanda(`(Get-Process -Name ${names.map((n) => `'${n}'`).join(',')} -ErrorAction SilentlyContinue | ForEach-Object { '{0}|{1}|{2}' -f $_.Id, [int64]$_.TotalProcessorTime.TotalMilliseconds, $_.WorkingSet64 }) -join ';'; Start-Sleep -Milliseconds 1500`));
    lines(child, (l) => on(readPrograms(l)));
    return { stop() { child.kill(); } };
  },
};
