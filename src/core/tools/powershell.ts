import { homedir } from 'node:os';
import { parseScript } from '../guard/parse.ts';
import { analyzeScript } from '../guard/script.ts';
import type { Job } from '../../shared/types.ts';
import { runPowerShell } from './shell.ts';
import { ToolError, type Tool } from './types.ts';

interface Beside { room(): void; start(title: string, script: string): Job } // runs a script beside the chat

export const powershellTool = (beside?: Beside): Tool => ({
  name: 'run_powershell',
  kind: 'powershell',
  doing: 'executing',
  description: 'Run a Windows PowerShell 5.1 script on the user\'s PC. Cinderpanda checks each script and may ask the user or block it, so prefer the other tools when one fits. Write plain commands with full paths: Cinderpanda can check those, and hidden or encoded code is blocked. Each script starts fresh in the user\'s home folder. No prompts, no administrator rights.',
  params: {
    reason: { type: 'string', required: true, description: 'What the script does, in plain words, under 12 words' },
    script: { type: 'string', required: true, description: 'The PowerShell code' },
    timeout_seconds: { type: 'integer', description: 'Default 120, at most 1800' },
    ...(beside ? { background: { type: 'boolean' as const, description: 'true: runs beside the chat and returns at once. For what takes many minutes or never ends, such as big downloads, builds, renders or a server' } } : {}),
  },
  async plan({ reason, script, timeout_seconds = 120, background }, signal) {
    const timeoutMs = Math.min(Math.max(timeout_seconds, 1), 1800) * 1000;
    const parsed = await parseScript(script, signal);
    if (parsed.errors.length) throw new ToolError(`The script has a mistake, so it was not run. ${parsed.errors.slice(0, 3).join(' ')}`);
    const title = reason.trim().replace(/\s+/g, ' ').slice(0, 120);
    const ops = await analyzeScript(parsed);
    if (background && beside) {
      beside.room();
      // Without `script`: allowing a script for good was never about letting it run for hours.
      return {
        title, input: script, ops,
        show: {
          note: 'Cinderpanda wants to run this PowerShell script in the background. The line above is the model\'s own description.', preview: script, previewKind: 'script',
          caution: 'It runs with your Windows rights, beside the chat, until it ends, you stop it, or Cinderpanda is closed. Read it, and reject it if anything looks odd.',
        },
        run: async () => { const j = beside.start(title, script); return `Started as background job ${j.number}. It is running now and has not finished. You are told when it ends. Go on with other work, or tell the user that it is running. To get its result in this answer, use background_job with action wait.`; },
      };
    }
    return {
      title,
      input: script, script,
      ops,
      show: {
        note: 'Cinderpanda wants to run this PowerShell script. The line above is the model\'s own description.', preview: script, previewKind: 'script',
        caution: 'It runs with your Windows rights. Read it, and reject it if anything looks odd.',
      },
      run: (signal, onOutput) => runPowerShell(script, { timeoutMs, signal, cwd: homedir(), onOutput }),
    };
  },
});
export const runPowershellTool = powershellTool();
