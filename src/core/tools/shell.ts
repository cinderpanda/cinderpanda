import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { POWERSHELL, TASKKILL } from '../windows.ts';
import { ToolError } from './types.ts';

const MAX_CAPTURE = 2_000_000;

export interface ShellOptions { timeoutMs: number; signal: AbortSignal; cwd?: string; onOutput?(text: string): void }

// Runs a script in its own hidden Windows PowerShell process. The whole process tree is
// stopped on cancel or timeout, and the interface is never blocked.
export async function runPowerShell(script: string, { timeoutMs, signal, cwd, onOutput }: ShellOptions): Promise<string> {
  signal.throwIfAborted();
  const file = join(tmpdir(), `ember-${randomUUID()}.ps1`);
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
    return await new Promise<string>((resolve, reject) => {
      const child = spawn(POWERSHELL, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file],
        { windowsHide: true, cwd, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      let stopped: Error | undefined;
      const collect = (chunk: string) => {
        if (out.length >= MAX_CAPTURE) return;
        out += chunk;
        onOutput?.(out);
      };
      child.stdout.setEncoding('utf8').on('data', collect);
      child.stderr.setEncoding('utf8').on('data', collect);
      const stop = (why: Error) => {
        if (stopped) return;
        stopped = why;
        if (child.pid) spawn(TASKKILL, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
        // Never wait forever for a process that refuses to close.
        setTimeout(() => finish(null), 5000).unref();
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
