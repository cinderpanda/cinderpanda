import { execFile } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { homedir, totalmem } from 'node:os';
import type { Fit, Hardware } from '../../shared/types.ts';
import { NVIDIA_SMI, POWERSHELL } from '../windows.ts';

const run = (file: string, args: string[]) => new Promise<string>((resolve) => {
  execFile(file, args, { windowsHide: true, timeout: 8000 }, (err, out) => resolve(err ? '' : String(out)));
});
const GB = 1e9;
let cached: Promise<Hardware> | undefined;

export async function hardware(): Promise<Hardware> {
  // Free space changes, so it is looked up each time. Ollama keeps its models in the home folder
  // unless it was told otherwise.
  const disk = await statfs(process.env.OLLAMA_MODELS || homedir()).then((s) => (s.bavail * s.bsize) / GB, () => undefined);
  return { ...(await (cached ??= detect())), diskGb: disk };
}

async function detect(): Promise<Hardware> {
  const ramGb = totalmem() / GB;
  const nvidia = (await run(NVIDIA_SMI, ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'])).trim().split(/\r?\n/)
    .map((l) => l.split(',')).filter((p) => Number(p[1])).map(([name, mib]) => ({ gpu: name.trim(), vramGb: (Number(mib) * 1048576) / GB }));
  if (nvidia.length) return { ...nvidia.sort((a, b) => b.vramGb - a.vramGb)[0], ramGb };
  // Other makers: Windows stores the size in the registry. Small values are shared memory, not a real card.
  const other = (await run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command',
    'Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*" -ErrorAction SilentlyContinue | Where-Object "HardwareInformation.qwMemorySize" | ForEach-Object { "$($_.DriverDesc)|$($_."HardwareInformation.qwMemorySize")" }']))
    .trim().split(/\r?\n/).map((l) => l.split('|')).filter((p) => Number(p[1]) > 2 * GB).map(([gpu, bytes]) => ({ gpu, vramGb: Number(bytes) / GB }));
  const best = other.sort((a, b) => b.vramGb - a.vramGb)[0];
  return { gpu: best?.gpu, vramGb: best?.vramGb ?? 0, ramGb };
}

// Besides the file itself, a loaded model needs room for the conversation. Measured here with
// Qwen 3.5 4B at Cinderpanda's context size: a 3.3 GB file used about 5.2 GB.
const WORKING_GB = 1.9;
const WINDOWS_GB = 6;

export function fitOf(sizeGb: number, hw: Hardware): Fit {
  const needsGb = sizeGb + WORKING_GB;
  if (needsGb <= hw.vramGb * 0.93) return { level: 'good', needsGb, text: 'Fits on your graphics card' };
  if (needsGb <= hw.vramGb * 1.06) return { level: 'tight', needsGb, text: 'Only just fits. Close games and other heavy apps first' };
  if (needsGb <= hw.vramGb + hw.ramGb - WINDOWS_GB) return { level: 'slow', needsGb, text: 'Too big for the graphics card alone, so it will be slow' };
  return { level: 'no', needsGb, text: 'Too big for this PC' };
}
