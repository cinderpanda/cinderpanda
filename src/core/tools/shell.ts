import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { POWERSHELL } from '../windows.ts';
import { ToolError } from './types.ts';

const MAX_CAPTURE = 2_000_000;

export interface ShellOptions { timeoutMs: number; signal: AbortSignal; cwd?: string; onOutput?(text: string): void; id?: string; endOnly?: boolean } // endOnly: of a long output, the end is kept, not the start

// Ends a process and everything it started. The process itself goes first and at once, so it can't
// start anything more. What it left behind is then looked up and ended from the top down, again and
// again until nothing is found. Not with taskkill /T: it ends the innermost program first, and a
// batch file then goes on with its next command. On a busy PC that happened after one Stop in five.
function endTree(child: ChildProcess, started: number): Promise<void> {
  child.kill();
  return sweep(`$ended = @{ ${Number(child.pid)} = 1 }`, started);
}
// Scripts that outlived a crash of Cinderpanda. They are known by their file, whose name is used only once.
export async function endLeftovers(jobs: { id: string; startedAt: number }[]): Promise<void> {
  const safe = jobs.filter((j) => /^[\da-f-]{36}$/.test(j.id));
  if (!safe.length) return;
  await sweep(`$ended = @{}
$files = @(${safe.map((j) => `'cinderpanda-${j.id}.ps1'`).join(', ')})
foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'")) {
  if ($p.ProcessId -eq $PID) { continue }
  foreach ($f in $files) { if ("$($p.CommandLine)".Contains($f)) { $ended[[int]$p.ProcessId] = 1; Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } }
}`, Math.min(...safe.map((j) => j.startedAt)));
  await Promise.all(safe.map((j) => rm(join(tmpdir(), `cinderpanda-${j.id}.ps1`), { force: true }).catch(() => {})));
}
function sweep(roots: string, started: number): Promise<void> {
  return new Promise((resolve) => {
    const look = spawn(POWERSHELL, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `$from = [DateTimeOffset]::FromUnixTimeMilliseconds(${started - 1000}).LocalDateTime
${roots}
for ($i = 0; $i -lt 10; $i++) {
  $found = $false
  $all = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, CreationDate)
  do {
    $more = $false
    foreach ($p in $all) {
      if ($ended[[int]$p.ParentProcessId] -and -not $ended[[int]$p.ProcessId] -and $p.CreationDate -ge $from) {
        $ended[[int]$p.ProcessId] = 1; $more = $found = $true
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
      }
    }
  } while ($more)
  if (-not $found) { break }
}`], { windowsHide: true, stdio: 'ignore' });
    look.on('error', () => resolve()).on('close', () => resolve());
  });
}

// Runs a script in its own hidden Windows PowerShell process. The whole process tree is
// stopped on cancel or timeout, and the interface is never blocked.
export async function runPowerShell(script: string, { timeoutMs, signal, cwd, onOutput, id = randomUUID(), endOnly }: ShellOptions): Promise<string> {
  signal.throwIfAborted();
  const file = join(tmpdir(), `cinderpanda-${id}.ps1`);
  // The byte order mark makes Windows PowerShell read the file as UTF-8.
  await writeFile(file, '\ufeff' + `[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$OutputEncoding = [Console]::OutputEncoding
$ProgressPreference = 'SilentlyContinue'
$PSDefaultParameterValues['Out-String:Width'] = 180
. {
${script}
} *>&1 | Out-String -Stream
if ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }
`, 'utf8');
  try {
    signal.throwIfAborted(); // stopped while the file was written
    return await new Promise<string>((resolve, reject) => {
      const started = Date.now();
      const child = spawn(POWERSHELL, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file],
        { windowsHide: true, cwd, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      let stopped: Error | undefined;
      const collect = (chunk: string) => {
        if (out.length >= MAX_CAPTURE && !endOnly) return;
        out += chunk;
        if (out.length > MAX_CAPTURE && endOnly) out = out.slice(-MAX_CAPTURE / 2);
        onOutput?.(out);
      };
      child.stdout.setEncoding('utf8').on('data', collect);
      child.stderr.setEncoding('utf8').on('data', collect);
      const stop = (why: Error) => {
        if (stopped) return;
        stopped = why;
        // It only counts as stopped once nothing of it is running any more.
        const ended = child.pid ? endTree(child, started) : Promise.resolve();
        child.off('close', finish).on('close', () => ended.then(() => finish(null)));
        // Never wait forever for a process that refuses to close.
        setTimeout(() => finish(null), 10_000).unref();
      };
      const timer = setTimeout(() => stop(new ToolError(`Stopped after ${Math.round(timeoutMs / 1000)} seconds.`)), timeoutMs);
      const onAbort = () => stop(new Error('Cancelled'));
      signal.addEventListener('abort', onAbort, { once: true });
      let done = false;
      const finish = (code: number | null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        const text = out.trim();
        if (stopped) reject(new ToolError([stopped.message, text && `Output so far:\n${text}`].filter(Boolean).join('\n')));
        else if (code) reject(new ToolError(`Exit code ${code}.\n${text}`));
        else resolve(text);
      };
      child.on('error', (e) => { stopped ??= new ToolError(`PowerShell could not start: ${e.message}`); finish(null); });
      child.on('close', finish);
    });
  } finally {
    await rm(file, { force: true, maxRetries: 3 }).catch(() => {});
  }
}
