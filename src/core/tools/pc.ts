// Tools of the PC helper. Fixed scripts that only read, so nothing from the model ends up in them.
// Changing something stays the user's own step, or goes through run_powershell and its checks.
import { runPowerShell } from './shell.ts';
import type { Tool } from './types.ts';

const HEALTH = `
$ErrorActionPreference = 'SilentlyContinue'
$cores = [Environment]::ProcessorCount
$os = Get-CimInstance Win32_OperatingSystem
$before = @{}; foreach ($p in Get-Process) { $before[$p.Id] = $p.CPU }
$clock = [Diagnostics.Stopwatch]::StartNew(); Start-Sleep -Seconds 3; $now = Get-Process; $seconds = $clock.Elapsed.TotalSeconds
$busy = $now | Where-Object { $_.Id -ne $PID -and $before.ContainsKey($_.Id) } | Group-Object ProcessName | ForEach-Object {
  $sum = 0; foreach ($p in $_.Group) { $sum += $p.CPU - $before[$p.Id] }
  [pscustomobject]@{ Name = $_.Name; Percent = 100 * $sum / $seconds / $cores; MB = ($_.Group | Measure-Object WorkingSet64 -Sum).Sum / 1MB; Count = $_.Count } }
$up = (Get-Date) - $os.LastBootUpTime
"Running since: {0} days and {1} hours. Windows 'Shut down' often does not reset this, 'Restart' does." -f $up.Days, $up.Hours
$restart = (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired') -or (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending')
"Windows waits for a restart: $(if ($restart) { 'yes' } else { 'no' })"
''
"Processor in the last 3 seconds: {0:N0}% of all $cores threads. Heaviest programs:" -f ($busy | Measure-Object Percent -Sum).Sum
$busy | Sort-Object Percent -Descending | Select-Object -First 6 | Where-Object { $_.Percent -ge 0.5 } | ForEach-Object { '- {0}: {1:N1}%' -f $_.Name, $_.Percent }
''
$free = $os.FreePhysicalMemory / 1MB; $all = $os.TotalVisibleMemorySize / 1MB
"Memory: {0:N1} GB free of {1:N1} GB ({2:N0}% used). Most used by:" -f $free, $all, (100 - 100 * $free / $all)
$busy | Sort-Object MB -Descending | Select-Object -First 8 | ForEach-Object { '- {0}: {1:N0} MB in {2} processes' -f $_.Name, $_.MB, $_.Count }
''
'Drives:'
Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { '- {0} {1:N0} GB free of {2:N0} GB ({3:N0}% free)' -f $_.DeviceID, ($_.FreeSpace / 1GB), ($_.Size / 1GB), (100 * $_.FreeSpace / $_.Size) }
Get-PhysicalDisk | ForEach-Object { "- $($_.FriendlyName): $($_.MediaType), Windows calls its health: $($_.HealthStatus)" }
Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name<>'_Total'" | ForEach-Object { '- Disk {0}: busy {1}% right now' -f $_.Name, [math]::Min(100, $_.PercentDiskTime) }
$guards = @(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct | ForEach-Object { "$($_.displayName) ($(if ((($_.productState -shr 12) -band 15) -eq 1) { 'on' } else { 'off' }))" } | Select-Object -Unique)
if ($guards) { ''; "Virus protection: $($guards -join ', ')" }
$battery = Get-CimInstance Win32_Battery | Select-Object -First 1
if ($battery) { "Battery: $($battery.EstimatedChargeRemaining)%, $(if ($battery.BatteryStatus -eq 1) { 'not plugged in, so Windows may run slower' } else { 'plugged in' })" }
''
'Problems in the last 14 days, from the Windows event log:'
$since = (Get-Date).AddDays(-14); $said = 0
$apps = Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = 'Application Error', 'Application Hang'; StartTime = $since } -MaxEvents 300
foreach ($g in ($apps | Group-Object { $_.Properties[0].Value } | Sort-Object Count -Descending | Select-Object -First 8)) { $said++; '- {0} crashed or froze {1} times, last on {2:yyyy-MM-dd HH:mm}' -f $g.Name, $g.Count, $g.Group[0].TimeCreated }
foreach ($x in @(
  @('Microsoft-Windows-Kernel-Power', 41, 'The PC went off without shutting down (power loss, crash or the power button)'),
  @('Microsoft-Windows-WER-SystemErrorReporting', 1001, 'Blue screen'),
  @('disk', (7, 51, 153), 'Windows had trouble reading or writing a drive'))) {
  $e = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = $x[0]; Id = $x[1]; StartTime = $since } -MaxEvents 100)
  if ($e.Count) { $said++; '- {0}: {1} times, last on {2:yyyy-MM-dd HH:mm}' -f $x[2], $e.Count, $e[0].TimeCreated } }
if (-not $said) { '- none' }`;

// Only the program, never its arguments: those can hold keys.
const STARTUP = `
$ErrorActionPreference = 'SilentlyContinue'
function Get-Exe($c) { if ($c -match '^\\s*"([^"]+)"') { $matches[1] } elseif ($c -match '^\\s*(.+?\\.(exe|cmd|bat|vbs|js|lnk|com))(\\s|$)') { $matches[1] } else { ("$c".Trim() -split '\\s')[0] } }
function Get-State($key, $name) { $v = (Get-Item $key).GetValue($name); if ($v -and ($v[0] % 2)) { 'off' } else { 'on' } }
$approved = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved'
$list = @(
  foreach ($k in @(
    @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', "HKCU:\\$approved\\Run"),
    @('HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', "HKLM:\\$approved\\Run"),
    @('HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run', "HKLM:\\$approved\\Run32"))) {
    $item = Get-Item $k[0]
    foreach ($n in $item.GetValueNames()) { if ($n) { [pscustomobject]@{ State = Get-State $k[1] $n; Name = $n; What = Get-Exe $item.GetValue($n) } } } }
  foreach ($f in @(@([Environment]::GetFolderPath('Startup'), "HKCU:\\$approved\\StartupFolder"), @([Environment]::GetFolderPath('CommonStartup'), "HKLM:\\$approved\\StartupFolder"))) {
    Get-ChildItem -LiteralPath $f[0] -File | Where-Object { $_.Name -ne 'desktop.ini' } | ForEach-Object { [pscustomobject]@{ State = Get-State $f[1] $_.Name; Name = $_.BaseName; What = 'in the Startup folder' } } }
  Get-ChildItem 'HKCU:\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\SystemAppData' | ForEach-Object {
    $app = ($_.PSChildName -split '_')[0]
    Get-ChildItem $_.PSPath | ForEach-Object { $s = $_.GetValue('State'); if ($null -ne $s) { [pscustomobject]@{ State = $(if ($s -in 2, 4) { 'on' } else { 'off' }); Name = $app; What = 'Microsoft Store app' } } } }
)
"Starts when the user signs in ($(@($list | Where-Object State -eq 'on').Count) on, $(@($list | Where-Object State -eq 'off').Count) switched off):"
$list | Sort-Object @{ e = 'State'; Descending = $true }, Name | ForEach-Object { "- $($_.State): $($_.Name) ($($_.What))" }
$tasks = Get-ScheduledTask | Where-Object { $_.State -ne 'Disabled' -and $_.TaskPath -notlike '\\Microsoft\\*' -and ($_.Triggers | Where-Object { $_.CimClass.CimClassName -in 'MSFT_TaskLogonTrigger', 'MSFT_TaskBootTrigger' }) }
if ($tasks) { ''; 'Tasks from other programs that also run at sign-in or at the start of Windows:'; $tasks | ForEach-Object { "- $($_.TaskName)" } }`;

const tool = (name: string, title: string, what: string, script: string, description: string): Tool => ({
  name, kind: 'system', doing: 'reading', params: {}, description,
  plan: () => ({
    title, ops: [{ op: 'system.read', target: what }], show: { note: 'Cinderpanda wants to look this up on your PC.', preview: what, previewKind: 'text' },
    run: (signal) => runPowerShell(script, { timeoutMs: 90_000, signal }),
  }),
});

export const pcTools: Tool[] = [
  tool('check_pc', 'Checking how this PC is doing', 'Processor and memory use, drives, virus protection, and crashes in the last 14 days', HEALTH,
    'How the PC is doing right now: which programs use the processor and memory, free space and health of the drives, pending restart, and crashes of the last 14 days. Takes a few seconds. Changes nothing.'),
  tool('startup_programs', 'Checking what starts with Windows', 'The programs that start by themselves', STARTUP,
    'Everything that starts by itself when the user signs in, and whether it is switched on. Changes nothing.'),
];
