import { homedir } from 'node:os';
import { parseScript } from '../guard/parse.ts';
import { analyzeScript } from '../guard/script.ts';
import { runPowerShell } from './shell.ts';
import { ToolError, type Tool } from './types.ts';

export const runPowershellTool: Tool = {
  name: 'run_powershell',
  kind: 'powershell',
  doing: 'executing',
  description: 'Run a Windows PowerShell 5.1 script on the user\'s PC. Cinderpanda checks each script and may ask the user or block it, so prefer the other tools when one fits. Write plain commands with full paths: Cinderpanda can check those, and hidden or encoded code is blocked. Each script starts fresh in the user\'s home folder. No prompts, no administrator rights.',
  params: {
    reason: { type: 'string', required: true, description: 'What the script does, in plain words, under 12 words' },
    script: { type: 'string', required: true, description: 'The PowerShell code' },
    timeout_seconds: { type: 'integer', description: 'Default 120, at most 1800' },
  },
  async plan({ reason, script, timeout_seconds = 120 }, signal) {
    const timeoutMs = Math.min(Math.max(timeout_seconds, 1), 1800) * 1000;
    const parsed = await parseScript(script, signal);
    if (parsed.errors.length) throw new ToolError(`The script has a mistake, so it was not run. ${parsed.errors.slice(0, 3).join(' ')}`);
    return {
      title: reason.trim().replace(/\s+/g, ' ').slice(0, 120),
      input: script, script,
      ops: await analyzeScript(parsed),
      show: {
        note: 'Cinderpanda wants to run this PowerShell script. The line above is the model\'s own description.', preview: script, previewKind: 'script',
        caution: 'It runs with your Windows rights. Read it, and reject it if anything looks odd.',
      },
      run: (signal, onOutput) => runPowerShell(script, { timeoutMs, signal, cwd: homedir(), onOutput }),
    };
  },
};
