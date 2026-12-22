// Decides what a PowerShell script would do, from its parsed structure.
//
// Commands Cinderpanda knows are turned into operations with real targets. Everything else (unknown
// programs, values worked out while running, code built from text) makes the script "unclear", and
// unclear scripts always need the user. So a trick this file misses leads to a question, not to
// something running by itself.
import { homedir, hostname } from 'node:os';
import { SECRET_NAME } from '../redact.ts';
import { resolvePath } from '../tools/paths.ts';
import type { Operation } from './guard.ts';
import type { Cmd, Method, Parsed } from './parse.ts';

const set = (words: string) => new Set(words.split(/\s+/));

// Only look at things. Any parameters are fine: scripts inside them are checked too.
const LOOK = set(`get-date get-process get-service get-computerinfo get-ciminstance get-cimclass get-wmiobject get-host get-culture get-uiculture get-timezone
get-volume get-disk get-partition get-physicaldisk get-storagepool get-psdrive get-netadapter get-netadapterstatistics get-netipaddress get-netipconfiguration get-nettcpconnection
get-netudpendpoint get-netroute get-dnsclientserveraddress get-hotfix get-localuser get-localgroup get-localgroupmember get-printer get-appxpackage get-package get-module
get-scheduledtask get-scheduledtaskinfo get-pnpdevice get-mpcomputerstatus get-counter get-executionpolicy get-startapps get-command get-help get-member get-location get-random get-unique
get-alias get-verb get-typedata get-formatdata get-winevent get-eventlog new-guid
measure-object measure-command select-object where-object sort-object group-object compare-object format-table format-list format-wide format-custom
out-string out-null out-host out-default write-output write-host write-warning write-verbose write-information write-error write-progress
convertto-json convertfrom-json convertto-csv convertfrom-csv convertto-html convertto-xml convertfrom-stringdata join-path split-path new-timespan start-sleep foreach-object set-strictmode`);
const LOOK_PROGRAMS = set('whoami.exe hostname.exe systeminfo.exe tasklist.exe ipconfig.exe getmac.exe nvidia-smi.exe where.exe driverquery.exe ping.exe nslookup.exe tracert.exe');

// Commands that read a place, and commands that write one: which parameters name the place.
const PATHS = ['Path', 'LiteralPath', 'FilePath', 'PSPath'];
const READ = set('get-childitem get-item get-content get-itemproperty get-itempropertyvalue test-path resolve-path select-string get-filehash get-acl import-csv convert-path get-authenticodesignature');
const WRITE: Record<string, string[]> = {
  'set-content': PATHS, 'add-content': PATHS, 'clear-content': PATHS, 'out-file': PATHS, 'new-item': ['Path', 'Name'], 'export-csv': PATHS, 'export-clixml': PATHS,
  'copy-item': ['Destination'], 'move-item': ['Destination'], 'rename-item': PATHS, 'compress-archive': ['DestinationPath'], 'expand-archive': ['DestinationPath'],
  'set-itemproperty': PATHS, 'new-itemproperty': PATHS, 'remove-itemproperty': PATHS, 'clear-itemproperty': PATHS, 'set-item': PATHS,
};
const REPLACES = set('set-content clear-content out-file export-csv export-clixml');

const SETTINGS = new RegExp('^(' + [
  '(start|stop|restart|suspend|resume|set|new|remove)-service', '(stop|restart|rename|checkpoint|restore)-computer', '(stop|debug)-process',
  'set-(date|timezone|culture|winuserlanguagelist|winsystemlocale|executionpolicy|acl|localuser|netconnectionprofile|netipaddress|netipinterface|dnsclientserveraddress|netfirewallprofile|netfirewallrule|scheduledtask|printer)',
  '(new|remove|enable|disable|rename|register|unregister|add|start|stop)-(local\\w+|netfirewallrule|netadapter|netipaddress|scheduledtask|windowsoptionalfeature|windowscapability|printer|psdrive|computerrestore|pnpdevice|vm\\w*)',
].join('|') + ')$');
const SETTING_PROGRAMS = set(`reg.exe regedit.exe sc.exe net.exe net1.exe netsh.exe schtasks.exe icacls.exe cacls.exe takeown.exe attrib.exe powercfg.exe setx.exe taskkill.exe shutdown.exe logoff.exe wmic.exe
dism.exe sfc.exe gpupdate.exe secedit.exe auditpol.exe fsutil.exe manage-bde.exe route.exe chkdsk.exe defrag.exe mountvol.exe subst.exe`);
const SOFTWARE = /^((un)?install-(module|package|script|psresource|packageprovider)|(add|remove|update)-(appx\w*|provisionedappx\w*)|update-(module|script)|register-psrepository)$/;
const NPM = /^(i|install|ci|add|uninstall|remove|update|exec)$/i;
const PIP = /^(install|uninstall)$/i;
const SOFTWARE_PROGRAMS: Record<string, RegExp> = {
  'msiexec.exe': /./, 'pnputil.exe': /./, 'winget.exe': /^(install|uninstall|upgrade|update|import|remove|rm|add)$/i, 'choco.exe': /^(install|uninstall|upgrade)$/i,
  'scoop.cmd': /^(install|uninstall|update)$/i, 'pip.exe': PIP, 'pip3.exe': PIP, 'npm.cmd': NPM, 'npm.ps1': NPM, 'ollama.exe': /^(pull|rm|create)$/i,
};
const NET = /^(invoke-webrequest|invoke-restmethod|start-bitstransfer|test-netconnection|send-mailmessage|connect-\w+|new-webserviceproxy)$/;
const NET_PROGRAMS = set('curl.exe wget.exe ssh.exe scp.exe sftp.exe ftp.exe bitsadmin.exe certutil.exe telnet.exe');
const SHELLS = set('powershell.exe pwsh.exe cmd.exe wscript.exe cscript.exe mshta.exe rundll32.exe regsvr32.exe bash.exe wsl.exe installutil.exe msbuild.exe');

// Never allowed, whatever the mode.
const DISK = /^(format-volume|clear-disk|initialize-disk|remove-partition|set-partition|resize-partition|set-disk|reset-physicaldisk|remove-volume|diskpart\.exe|format\.com|bcdedit\.exe|bootrec\.exe|bootsect\.exe|bcdboot\.exe|reagentc\.exe)$/;
const LOGS = /^(clear-eventlog|remove-eventlog|limit-eventlog|clear-history)$/;
const GUARDS = /^(windefend|wdnissvc|sense|wscsvc|securityhealthservice|mpssvc|bfe|eventlog|wuauserv)$/i;
const SECURITY_KEYS = /windows defender|\\policies\\system(\\|$)|\\control\\(lsa|securityproviders|safeboot|deviceguard)|\\windowsfirewall|image file execution options|\\winlogon(\\|$)|\\(sam|security)(\\|\s|"|$)/i;
const BLOCKED = {
  disk: 'This can wipe a disk or stop Windows from starting.', guard: 'This would turn off or weaken Windows\' protection.', backups: 'This removes backups and restore points.', logs: 'This erases logs.',
  admin: 'This asks for administrator rights. Cinderpanda never runs anything as administrator.', hidden: 'This hides what it runs, so nobody can check it first.',
};
const BY_HAND = 'The user can do it in an administrator window. Or find a way that needs no such rights.';

// Where the registry keeps environment variables, or a key above it, whose listing shows them too.
const ENVIRONMENT = /[\\/]environment([\\/\s"']|$)/i;
const ABOVE_IT = /^(registry::)?(hk(cu|lm|u)|hkey_(current_user|local_machine|users)):?[\\/]*(s-1-[\d-]+|system([\\/][^\\/]+([\\/]control([\\/]session manager)?)?)?)?[\\/]*$/i;
const showsEnvironment = (key: string) => ENVIRONMENT.test(key) || ABOVE_IT.test(key.replace(/[\\/][^\\/]*[*?[].*$/, '\\'));

// Other ways to write a place on this PC, such as \\?\C:\x, \\localhost\C$\x and C:\x::$DATA, so
// that they meet the same rules as C:\x.
function onThisPc(file: string): string {
  const plain = file.replace(/^[\\/]{2}[?.][\\/](?=[a-z]:)/i, '').replace(/^[\\/]{2}[?.][\\/]unc[\\/]/i, '\\\\').replace(/::?\$data$/i, '');
  const shared = /^[\\/]{2}([^\\/]+)[\\/]([a-z])\$(.*)$/i.exec(plain);
  const here = shared && (/^(localhost|127\.[\d.]+|0--1\.ipv6-literal\.net)$/i.test(shared[1]) || shared[1].toLowerCase() === hostname().toLowerCase());
  return here ? `${shared[2]}:${shared[3]}` : plain;
}

// What a script may be made of and still count as fully understood.
const PLAIN = set(`ScriptBlockAst NamedBlockAst StatementBlockAst PipelineAst CommandAst CommandExpressionAst CommandParameterAst AssignmentStatementAst VariableExpressionAst
StringConstantExpressionAst ExpandableStringExpressionAst ConstantExpressionAst MemberExpressionAst InvokeMemberExpressionAst TypeExpressionAst ConvertExpressionAst TypeConstraintAst IndexExpressionAst
ArrayLiteralAst ArrayExpressionAst HashtableAst ParenExpressionAst SubExpressionAst BinaryExpressionAst UnaryExpressionAst ScriptBlockExpressionAst IfStatementAst ForEachStatementAst ForStatementAst
WhileStatementAst SwitchStatementAst TryStatementAst CatchClauseAst BreakStatementAst ContinueStatementAst ReturnStatementAst ThrowStatementAst FileRedirectionAst MergingRedirectionAst
FunctionDefinitionAst ParamBlockAst ParameterAst`);
const SAFE_TYPES = new RegExp('^(System\\.(' + [
  'String|Char|Boolean|S?Byte|U?Int(16|32|64)|Single|Double|Decimal|Math|DateTime|DateTimeOffset|TimeSpan|TimeZoneInfo|Guid|Version|Uri|Array|Object|Void|Convert|BitConverter|Environment|StringComparison|StringSplitOptions|DayOfWeek',
  'Text\\.(Encoding|StringBuilder|UTF8Encoding|RegularExpressions\\.\\w+)', 'Globalization\\.\\w+', 'Collections\\.(ArrayList|Hashtable|Specialized\\.OrderedDictionary|Generic\\..+)',
  'IO\\.(Path|File|Directory|FileInfo|DirectoryInfo)', 'Management\\.Automation\\.(PSObject|PSCustomObject|SwitchParameter)',
].join('|') + ')(\\[\\])?|ordered|pscustomobject)$', 'i');
const SAFE_METHODS = set(`tostring trim trimstart trimend split replace substring startswith endswith contains containskey tolower toupper tolowerinvariant toupperinvariant indexof lastindexof
padleft padright compareto equals gettype adddays addhours addminutes addseconds addmonths addyears tolocaltime touniversaltime toshortdatestring tolongdatestring subtract getenumerator insert append
appendline toarray add count`);
const SAFE_STATIC = /^System\.(String|Char|Math|DateTime|DateTimeOffset|TimeSpan|Guid|Version|Array|U?Int(16|32|64)|Double|Decimal|IO\.Path|Text\.RegularExpressions\.Regex|BitConverter)$/;
const IO_READ = /^(readalltext|readalllines|readallbytes|readlines|exists|getfiles|getdirectories|getfilesystementries|enumeratefiles|enumeratedirectories|getlastwritetime|getcreationtime|getattributes)$/;
const IO_WRITE = /^(writealltext|writealllines|writeallbytes|appendalltext|appendalllines|create|createdirectory|copy|move|createtext|setattributes|setlastwritetime|replace)$/;

type FileOp = 'files.read' | 'files.write' | 'files.delete';
type Undo = Operation['undo'];
const VERB: Record<FileOp, string> = { 'files.read': 'reads', 'files.write': 'changes', 'files.delete': 'deletes' };

export async function analyzeScript(script: Parsed, cwd = homedir()): Promise<Operation[]> {
  const a = new Analysis(script, cwd);
  await a.run();
  return a.result();
}

class Analysis {
  private ops: Operation[] = [];
  private p: Parsed;
  private cwd: string;
  private moves: boolean; // the script changes its folder, so relative paths can't be trusted
  private downloads: boolean;
  private decodes: boolean;

  constructor(p: Parsed, cwd: string) {
    this.p = p;
    this.cwd = cwd;
    const names = p.commands.map((c) => c.name?.toLowerCase() ?? '');
    this.moves = names.some((n) => /^(set|push|pop)-location$/.test(n));
    this.downloads = names.some((n) => NET.test(n) || NET_PROGRAMS.has(n)) || p.types.some((t) => /System\.Net\./i.test(t));
    this.decodes = p.methods.some((m) => /^frombase64string$/i.test(m.name ?? ''));
  }

  private add(op: Operation) { this.ops.push(op); }
  private block(why: string, more: Partial<Operation> = {}) { this.add({ op: 'powershell.run', risk: 'blocked', why, ...more }); }
  private unclear(why: string) { if (!this.ops.some((o) => o.why === why)) this.add({ op: 'powershell.run', risk: 'moderate', unclear: true, why }); }

  async run() {
    const { p } = this;
    for (const c of p.commands) {
      const name = c.name?.toLowerCase();
      if (!name) this.unclear('It runs a command that is only decided while it runs.');
      else if (c.kind === 'Local') continue; // its body is checked like the rest
      else if (c.kind === 'Cmdlet' || c.kind === 'Function') await this.cmdlet(c, name);
      else { const file = name.replace(/^.*[\\/]/, ''); this.program(c, file.includes('.') ? file : `${file}.exe`); }
    }
    for (const m of p.methods) await this.method(m);
    for (const r of p.redirects) if (r === null || !/^(\$null|nul)$/i.test(r)) await this.place('files.write', r, 'no');
    for (const a of p.assigns) if (a === '*' || a.includes(':') || /^(PSDefaultParameterValues|OutputEncoding|ExecutionContext|PSModuleAutoLoadingPreference)$/i.test(a)) this.unclear('It changes settings or objects in a way Cinderpanda can\'t follow.');
    for (const t of p.types) if (!SAFE_TYPES.test(t)) this.unclear(`It uses ${t}, which Cinderpanda has no safety rule for.`);
    for (const v of p.variables) {
      if (/^(ExecutionContext|PSCmdlet|Host|PSDefaultParameterValues)$/i.test(v)) this.unclear(`It uses $${v}.`);
      if (/^env:/i.test(v) && SECRET_NAME.test(v)) this.add({ op: 'secrets', risk: 'restricted', target: `$${v}`, why: 'This variable looks like a password or key.' });
    }
    if (p.nodes.some((n) => !PLAIN.has(n))) this.unclear('It uses parts of PowerShell that Cinderpanda has no safety rule for.');
  }

  // A script that does nothing but look is its own, harmless kind of action.
  result(): Operation[] {
    const looks = this.ops.every((o) => !o.unclear && o.risk !== 'blocked' && (o.op === 'files.read' || o.op === 'powershell.read' || (o.op === 'network' && o.risk === 'low')));
    return [{ op: looks ? 'powershell.read' : 'powershell.run', risk: looks ? 'read-only' : 'low', why: looks ? 'Every command in it only looks at things.' : undefined }, ...this.ops];
  }

  // ---- places ----

  // One place named in the script, as an operation on the real location.
  private async place(op: FileOp, value: string | null, undo?: Undo): Promise<void> {
    const risk = op === 'files.delete' ? 'high' : 'moderate';
    if (value === null) return this.add({ op, risk, unclear: true, undo, why: `It ${VERB[op]} something that is only decided while it runs.` });
    const drive = /^(?:microsoft\.powershell\.core\\)?(registry|[a-z]{2,})::?/i.exec(value);
    if (drive && !/^filesystem$/i.test(drive[1])) return this.drive(drive[1].toLowerCase(), value, op);
    let file = onThisPc(value.replace(/^.*filesystem::/i, ''));
    if (!/^([a-z]:[\\/]|[a-z]:$|~|%|[\\/]{2})/i.test(file)) {
      if (this.moves || /^[a-z]:|^[\\/]/i.test(file)) return this.add({ op, risk, unclear: true, undo, why: `It ${VERB[op]} "${file}", and which folder that is in is only decided while it runs.` });
      file = `${this.cwd}\\${file}`;
    }
    const wild = file.search(/[*?[]/);
    if (wild >= 0) file = file.slice(0, Math.max(file.lastIndexOf('\\', wild), file.lastIndexOf('/', wild)) + 1);
    if (/^[a-z]:$/i.test(file)) file += '\\';
    try { this.add({ op, path: await resolvePath(file), undo }); } catch (e) {
      this.add({ op, risk: 'high', unclear: true, undo, target: value, why: e instanceof Error ? e.message : 'That path could not be checked.' });
    }
  }

  // Places that are not files: the registry, certificates, environment variables.
  private drive(drive: string, value: string, op: FileOp) {
    const looking = op === 'files.read';
    if (drive === 'env') return looking ? this.add({ op: 'secrets', risk: 'restricted', target: value, why: 'Environment variables can hold keys and tokens.' }) : this.unclear('It changes environment variables.');
    if (/^(hk|registry)/.test(drive)) {
      if (SECURITY_KEYS.test(value)) return this.block(looking ? 'This part of the registry holds security data.' : BLOCKED.guard, { target: value });
      if (looking && showsEnvironment(value)) return this.add({ op: 'secrets', risk: 'restricted', target: value, why: 'Environment variables can hold keys and tokens.' });
      return this.add(looking ? { op: 'powershell.read', target: value } : { op: 'system.change', risk: 'high', target: value, undo: 'partly', why: 'Changes the Windows registry.' });
    }
    if (drive === 'cert') return this.add({ op: 'secrets', risk: 'restricted', target: value, why: 'This is where certificates and their keys are kept.' });
    this.unclear(`It uses the PowerShell drive ${drive}:.`);
  }

  private async places(c: Cmd, op: FileOp, names: string[], undo?: Undo): Promise<void> {
    const hit = param(c, names);
    if (!hit) {
      // Reading commands get their input from the pipe, or look in the current folder.
      if (op === 'files.read' && c.piped) return /^(select-string|get-content|get-item|get-childitem|get-filehash|get-itemproperty|import-csv|copy-item|move-item)$/i.test(c.name!) ? this.piped(c, op, undo) : undefined;
      return this.place(op, op === 'files.read' ? '.' : null, undo);
    }
    if (!hit.v) return this.place(op, null, undo);
    for (const v of hit.v) await this.place(op, v, undo);
  }
  private piped(c: Cmd, op: FileOp, undo: Undo) {
    if (/^select-string$/i.test(c.name!)) return; // usually text from the command before it, which is checked itself
    return this.place(op, null, undo);
  }

  // ---- commands ----

  private async cmdlet(c: Cmd, name: string): Promise<void> {
    const names = (...n: string[]) => param(c, n)?.v?.join(', ');
    if (DISK.test(name)) return this.block(BLOCKED.disk, { target: c.text });
    if (LOGS.test(name)) return this.block(BLOCKED.logs);
    if (/^(set|add)-mppreference$/.test(name)) return this.block(BLOCKED.guard, { instead: 'The user can change this in the Windows Security app.' });
    if (name === 'get-credential' || name === 'convertfrom-securestring') return this.block('Cinderpanda never asks for or unlocks passwords.');
    if (c.splat) this.unclear(`The options of ${c.name} are only decided while it runs.`);
    if (c.bad) this.unclear(`Cinderpanda could not match the options of ${c.name}.`);
    if (param(c, ['OutVariable', 'ErrorVariable', 'WarningVariable', 'InformationVariable', 'PipelineVariable'])) this.unclear('It stores results in a way Cinderpanda can\'t follow.');
    if (param(c, ['CimSession', 'Session']) || (param(c, ['ComputerName']) && !NET.test(name) && name !== 'test-connection')) this.add({ op: 'network', risk: 'high', target: names('ComputerName'), why: 'Works on another computer.' });

    if (name === 'set-netfirewallprofile' && param(c, ['Enabled']) && !/^(true|1)$/i.test(names('Enabled') ?? '')) return this.block(BLOCKED.guard, { instead: 'Allow one program through the firewall instead of turning it off.' });
    if (/-service$/.test(name) && !LOOK.has(name) && param(c, ['Name', 'DisplayName', 'InputObject'])?.v?.some((n) => GUARDS.test(n))) return this.block(BLOCKED.guard);
    if (name === 'start-process') {
      if (param(c, ['Verb']) && !/^(open|print|edit)$/i.test(names('Verb') ?? '')) return this.block(BLOCKED.admin, { instead: BY_HAND });
      return this.add({ op: 'powershell.run', risk: 'moderate', unclear: true, target: names('FilePath'), why: 'It starts another program, and Cinderpanda can\'t see what that program does.' });
    }
    if (name === 'invoke-expression') {
      if (this.downloads) return this.block('This downloads code and runs it at once, so nobody can look at it first.', { instead: 'Save the download to a file and read it. Then ask to run that file.' });
      if (this.decodes) return this.block(BLOCKED.hidden, { instead: 'Write the script in plain text.' });
      return this.unclear('It builds code from text and runs it.');
    }
    if (name === 'add-type') return this.unclear('It compiles and loads program code.');
    if (name === 'get-clipboard') return this.add({ op: 'clipboard.read', risk: 'restricted', target: 'Your clipboard', why: 'The clipboard can hold passwords.' });
    if (name === 'set-clipboard') return this.add({ op: 'clipboard.write', risk: 'moderate', target: 'Your clipboard', undo: 'no', why: 'Replaces what you copied last.' });
    if (name === 'clear-recyclebin') return this.add({ op: 'files.delete', risk: 'high', target: 'The Recycle Bin', undo: 'no', why: 'Empties the Recycle Bin for good.' });
    if (SOFTWARE.test(name)) return this.add({ op: 'software', risk: 'high', target: names('Name', 'Package', 'Path'), undo: 'partly', why: 'Installs or removes software.' });
    if (name === 'test-connection' || name === 'resolve-dnsname') return this.contact(param(c, ['TargetName', 'ComputerName', 'Name'])?.v ?? [null]);
    if (NET.test(name)) return this.net(c, name);
    if (name === 'remove-item') return this.places(c, 'files.delete', PATHS, 'no');
    if (name === 'new-item') {
      if (/link|junction/i.test(names('ItemType') ?? '')) this.unclear('It creates a link to another place.');
      const [path, item] = [param(c, ['Path']), param(c, ['Name'])];
      const known = (path || item) && (!path || path.v) && (!item || item.v);
      return this.place('files.write', known ? [path?.v?.[0], item?.v?.[0]].filter(Boolean).join('\\') : null, 'yes');
    }
    if (WRITE[name]) {
      if (name === 'move-item') await this.places(c, 'files.write', PATHS, 'partly');
      else if (/^copy-item$|-archive$/.test(name)) await this.places(c, 'files.read', PATHS);
      return this.places(c, 'files.write', WRITE[name], REPLACES.has(name) || param(c, ['Force']) ? 'no' : 'partly');
    }
    if (SETTINGS.test(name)) {
      return this.add({ op: 'system.change', risk: 'high', target: names('Name', 'DisplayName', 'TaskName', 'Id', 'InputObject'), undo: 'partly', why: name === 'stop-process' ? 'Closes programs. Unsaved work in them is lost.' : 'Changes how Windows is set up.' });
    }
    if (/^get-(ciminstance|wmiobject)$/.test(name)) {
      const what = param(c, ['ClassName', 'Class', 'Query']);
      if (!what?.v) return this.unclear('It looks something up that is only decided while it runs.');
      if (/win32_environment/i.test(what.v.join())) return this.add({ op: 'secrets', risk: 'restricted', target: what.v.join(), why: 'Environment variables can hold keys and tokens.' });
    }
    if (READ.has(name)) return this.places(c, 'files.read', PATHS);
    if (/^(set|push|pop)-location$/.test(name)) return; // harmless itself; see `moves`
    if (name === 'new-object') {
      const type = names('TypeName');
      if (!type || !/^(system\.)?(collections\.\S+|text\.(stringbuilder|utf8encoding)|psobject|pscustomobject|datetime|timespan|object)$/i.test(type)) this.unclear(`It creates ${type ?? 'something'}, which Cinderpanda has no safety rule for.`);
      return;
    }
    if (name === 'foreach-object' && param(c, ['MemberName'])) return this.method({ type: null, name: names('MemberName') ?? null, args: [] });
    if (name === 'tee-object') return param(c, PATHS) ? this.places(c, 'files.write', PATHS, 'no') : param(c, ['Variable']) ? this.unclear('It stores results in a way Cinderpanda can\'t follow.') : undefined;
    if (!LOOK.has(name)) this.unclear(`Cinderpanda has no safety rule for ${c.name}.`);
  }

  // Just asking for a name can carry something out, hidden in the name. A short, fixed one can't.
  private contact(names: (string | null)[]) {
    if (this.p.variables.some((v) => /^(env:|home$)/i.test(v))) names = [null]; // facts about this PC could be in the name
    const plain = names.every((n) => n !== null && n.length <= 60 && n.split('.').every((x) => x.length <= 24));
    this.add(plain ? { op: 'network', risk: 'low', target: names.join(' '), why: 'Contacts another computer.' } : { op: 'network', risk: 'moderate', target: names.map((n) => n ?? '?').join(' '), unclear: names.includes(null), why: names.includes(null) ? 'It contacts an address that is only decided while it runs.' : 'Connects to the internet and could send or download data.' });
  }

  private async net(c: Cmd, name: string): Promise<void> {
    const where = param(c, ['Uri', 'Source', 'ComputerName'])?.v?.join(', ');
    const how = param(c, ['Method', 'CustomMethod']);
    const sends = !!param(c, ['Body', 'InFile', 'Form', 'Credential', 'Headers']) || (!!how && !/^(get|head)$/i.test(how.v?.[0] ?? '')) || name === 'send-mailmessage';
    this.add({
      op: 'network', risk: sends ? 'high' : 'moderate', target: where, unclear: !where, undo: sends ? 'no' : undefined,
      why: sends ? 'Sends data to the internet.' : where ? 'Loads something from the internet.' : 'It contacts an address that is only decided while it runs.',
    });
    const file = param(c, ['OutFile', 'Destination']);
    if (file) for (const v of file.v ?? [null]) await this.place('files.write', v, 'no');
  }

  private program(c: Cmd, name: string): void {
    const [first = null] = c.args;
    const line = c.args.map((a) => a ?? '?').join(' ');
    const shown = `${line} ${c.text}`; // some arguments only show in the text of the command
    const real = /^[a-z]:\\windows\\(system32|syswow64)\\[^\\]+$/i.test(c.name ?? ''); // and not a file with the same name somewhere else
    const label = (c.name ?? name).replace(/^.*[\\/]/, '');
    const has = (re: RegExp) => c.args.some((a) => a !== null && re.test(a));
    if (DISK.test(name) || (name === 'cipher.exe' && /\/w/i.test(shown))) return this.block(BLOCKED.disk, { target: c.text });
    if ((/^(vssadmin|wbadmin)\.exe$/.test(name) && !/^(list|get)$/i.test(first ?? '')) || (name === 'wmic.exe' && /shadowcopy/i.test(shown))) return this.block(BLOCKED.backups);
    if (name === 'wevtutil.exe' && !/^(el|gl|qe|gli|enum-logs|query-events)$/i.test(first ?? '')) return this.block(BLOCKED.logs);
    if (/^(runas|sudo|psexec)\.exe$/.test(name)) return this.block(BLOCKED.admin, { instead: BY_HAND });
    if (/^(cmdkey|vaultcmd)\.exe$/.test(name)) return this.block('This opens the passwords Windows has saved.');
    if (name === 'rundll32.exe' && /comsvcs|minidump/i.test(shown)) return this.block('This copies passwords out of memory.');
    if (name === 'netsh.exe' && /firewall/i.test(shown) && /\boff\b|disable/i.test(shown)) return this.block(BLOCKED.guard);
    if (/^(sc|net|net1)\.exe$/.test(name) && has(/^(stop|delete|config|pause)$/i) && has(GUARDS)) return this.block(BLOCKED.guard);
    if (name === 'reg.exe' && SECURITY_KEYS.test(shown)) return this.block(/^query$/i.test(first ?? '') ? 'This part of the registry holds security data.' : BLOCKED.guard);
    if (name === 'reg.exe' && /^(query|export|save)$/i.test(first ?? '') && (ENVIRONMENT.test(shown) || (ABOVE_IT.test(c.args[1] ?? '') && (has(/^\/s$/i) || !/^query$/i.test(first ?? ''))))) return this.add({ op: 'secrets', risk: 'restricted', target: line, why: 'Environment variables can hold keys and tokens.' });
    if (SHELLS.has(name)) {
      if (/^(powershell|pwsh)\.exe$/.test(name) && has(/^[-/]e(c|n|nc\w*)?$/i)) return this.block(BLOCKED.hidden, { instead: 'Write the script in plain text.' });
      return this.unclear(`It starts ${label} with commands of its own.`);
    }
    if (LOOK_PROGRAMS.has(name) && real) return /^(ping|nslookup|tracert)/.test(name) ? this.contact(c.args) : this.add({ op: 'powershell.read' });
    if (SOFTWARE_PROGRAMS[name]?.test(first ?? 'install')) return this.add({ op: 'software', risk: 'high', target: line, undo: 'partly', why: 'Installs, updates or removes software.' });
    if (name === 'winget.exe' && /^(list|search|show|--version)$/i.test(first ?? '')) return this.add({ op: 'network', risk: 'low', why: 'Asks Windows\' app catalogue.' });
    if (real && ((name === 'reg.exe' && /^query$/i.test(first ?? '')) || (name === 'sc.exe' && /^(query|queryex|qc)$/i.test(first ?? '')))) return this.add({ op: 'powershell.read', target: line });
    if (SETTING_PROGRAMS.has(name)) return this.add({ op: 'system.change', risk: 'high', target: line, undo: 'partly', why: 'Changes how Windows is set up.' });
    if (NET_PROGRAMS.has(name)) return this.add({ op: 'network', risk: 'high', target: line, why: 'Connects to the internet and could send or download data.' });
    this.unclear(`It starts ${label}. Cinderpanda can't see what that program does.`);
  }

  private async method(m: Method): Promise<void> {
    const name = (m.name ?? '').toLowerCase();
    const [from = null, to = null] = m.args;
    if (!m.name) return this.unclear('It uses a method that is only decided while it runs.');
    if (/^System\.IO\.(File|Directory)$/.test(m.type ?? '')) {
      if (IO_READ.test(name)) return this.place('files.read', from);
      if (name === 'delete') return this.place('files.delete', from, 'no');
      if (/^(copy|move|replace)$/.test(name)) { await this.place(name === 'move' ? 'files.write' : 'files.read', from); return this.place('files.write', to, 'partly'); }
      if (IO_WRITE.test(name)) return this.place('files.write', from, /^(create|writeall)/.test(name) ? 'no' : 'partly');
    } else if (m.type === 'System.Environment') {
      if (/^(getfolderpath|getenvironmentvariable|expandenvironmentvariables)$/.test(name) && from !== null && !SECRET_NAME.test(from)) return;
    } else if (m.type === 'System.Convert') {
      if (name !== 'frombase64string') return;
      return this.unclear('It unpacks encoded data.');
    } else if (m.type ? SAFE_STATIC.test(m.type) : SAFE_METHODS.has(name)) return;
    else if (!m.type && /^(delete|remove|kill|movetodirectory|moveto)/.test(name)) return this.add({ op: 'files.delete', risk: 'high', unclear: true, undo: 'no', why: `It calls ${m.name}() on something that is only decided while it runs.` });
    this.unclear(`It calls ${m.type ? `${m.type}.` : ''}${m.name}(), which Cinderpanda has no safety rule for.`);
  }
}

function param(c: Cmd, names: string[]) { return c.params.find((x) => names.some((n) => n.toLowerCase() === x.n.toLowerCase())); }
