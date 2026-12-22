import { runPowerShell } from './shell.ts';
import type { Plan, Tool } from './types.ts';

// Fixed, read-only scripts. Nothing from the model ends up inside them, so they need no approval.
const fixed = (script: string) => (signal: AbortSignal) => runPowerShell(script, { timeoutMs: 60_000, signal });

const looking = (what: string): Pick<Plan, 'ops' | 'show'> => ({
  ops: [{ op: 'system.read', target: what }], show: { note: 'Cinderpanda wants to look this up on your PC.', preview: what, previewKind: 'text' },
});

const INFO = `
$os = Get-CimInstance Win32_OperatingSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
[pscustomobject]@{
  Computer = $env:COMPUTERNAME
  Windows = "$($os.Caption) (build $($os.BuildNumber))"
  Time = '{0:yyyy-MM-dd HH:mm}, time zone {1}, UTC{0:zzz}' -f (Get-Date), [TimeZoneInfo]::Local.Id
  Uptime = ((Get-Date) - $os.LastBootUpTime).ToString('d\\.hh\\:mm')
  CPU = "$($cpu.Name.Trim()), $($cpu.NumberOfLogicalProcessors) threads, $($cpu.LoadPercentage)% load"
  Memory = "{0:N1} GB free of {1:N1} GB" -f ($os.FreePhysicalMemory / 1MB), ($os.TotalVisibleMemorySize / 1MB)
  Graphics = (Get-CimInstance Win32_VideoController).Name -join '; '
} | Format-List
Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
  "Drive {0} {1:N0} GB free of {2:N0} GB" -f $_.DeviceID, ($_.FreeSpace / 1GB), ($_.Size / 1GB) }`;

const APPS = `
$keys = 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -and -not $_.SystemComponent } |
  Sort-Object DisplayName -Unique | ForEach-Object { "$($_.DisplayName) | $($_.DisplayVersion)" }`;

const processes = (by: 'WS' | 'CPU') => `
Get-Process | Group-Object ProcessName | ForEach-Object {
  [pscustomobject]@{ Name = $_.Name; Count = $_.Count
    WS = ($_.Group | Measure-Object WorkingSet64 -Sum).Sum; CPU = ($_.Group | Measure-Object CPU -Sum).Sum } } |
  Sort-Object ${by} -Descending | Select-Object -First 30 Name, Count,
    @{n='MemoryMB';e={[math]::Round($_.WS / 1MB)}}, @{n='CpuSeconds';e={[math]::Round($_.CPU)}} | Format-Table -AutoSize`;

export const systemTools: Tool[] = [
  {
    name: 'get_system_info', kind: 'system', doing: 'reading', params: {},
    description: 'Windows version, uptime, time and time zone, CPU load, memory, graphics and free disk space.',
    plan: () => ({ title: 'Checking system information', ...looking('Windows version, computer name, time zone, memory, processor, graphics and disk space'), run: fixed(INFO) }),
  },
  {
    name: 'list_installed_apps', kind: 'system', doing: 'searching',
    description: 'List the desktop programs installed on this PC with their versions. Microsoft Store apps are not included.',
    params: { filter: { type: 'string', description: 'Only names containing this text' } },
    plan: ({ filter }) => ({
      title: filter ? `Looking for installed apps matching "${filter}"` : 'Checking installed apps',
      ...looking('The list of installed programs'),
      async run(signal) {
        const lines = (await fixed(APPS)(signal)).split(/\r?\n/).filter((l) => !filter || l.toLowerCase().includes(filter.toLowerCase()));
        return lines.length ? `${lines.length} apps (name | version)\n${lines.join('\n')}` : 'No matching apps.';
      },
    }),
  },
  {
    name: 'list_processes', kind: 'system', doing: 'reading',
    description: 'The 30 heaviest running programs, grouped by name. CpuSeconds is total time since each started, not current load.',
    params: { sort_by: { type: 'string', description: '"memory" (default) or "cpu"' } },
    plan: ({ sort_by }) => {
      const cpu = /cpu/i.test(sort_by ?? '');
      return { title: `Checking running programs by ${cpu ? 'processor time' : 'memory'}`, ...looking('The list of running programs'), run: fixed(processes(cpu ? 'CPU' : 'WS')) };
    },
  },
];
