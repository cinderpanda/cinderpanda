// Reads a PowerShell script with PowerShell's own parser and reports what it would do: which real
// commands it calls, with which parameters, which files it redirects to, which methods it uses.
// The script is only parsed. Nothing in it runs.
import { ToolError } from '../tools/types.ts';
import { runPowerShell } from '../tools/shell.ts';

export interface Cmd {
  name: string | null; // null: worked out while the script runs
  text: string;
  kind: string; // Cmdlet, Function, Application, Local (defined in the script), Unknown
  params: { n: string; v: string[] | null }[]; // v is null when the value is only known at run time
  args: (string | null)[]; // for programs
  piped: boolean;
  splat: boolean;
  bad: boolean; // parameters that don't fit the command
}
export interface Method { type: string | null; name: string | null; args: (string | null)[] }
export interface Parsed {
  errors: string[]; commands: Cmd[]; methods: Method[]; redirects: (string | null)[];
  assigns: string[]; types: string[]; variables: string[]; nodes: string[];
}

const PARSER = String.raw`
$L = 'System.Management.Automation.Language.'
$tok = $null; $err = $null
$ast = [System.Management.Automation.Language.Parser]::ParseInput($src, [ref]$tok, [ref]$err)
$all = @($ast.FindAll({ $true }, $true))
function Kind($n) { $n.GetType().Name }
$set = @{}
function Mark($name, $value) { $k = "$name".ToLower(); if ($set.ContainsKey($k)) { $set[$k] = $null } else { $set[$k] = $value } }
foreach ($n in $all) {
  switch (Kind $n) {
    'AssignmentStatementAst' {
      $left = $n.Left
      if ((Kind $left) -eq 'VariableExpressionAst') {
        $top = $n.Parent -and (Kind $n.Parent) -eq 'NamedBlockAst' -and $n.Parent.Parent -eq $ast
        if ($top -and "$($n.Operator)" -eq 'Equals') { Mark $left.VariablePath.UserPath $n.Right } else { Mark $left.VariablePath.UserPath $null; Mark $left.VariablePath.UserPath $null }
      }
    }
    'ForEachStatementAst' { Mark $n.Variable.VariablePath.UserPath $null }
    'ParameterAst' { Mark $n.Name.VariablePath.UserPath $null }
    'UnaryExpressionAst' { if ("$($n.TokenKind)" -match 'PlusPlus|MinusMinus' -and (Kind $n.Child) -eq 'VariableExpressionAst') { Mark $n.Child.VariablePath.UserPath $null; Mark $n.Child.VariablePath.UserPath $null } }
  }
}
# The value of an expression if it is fixed in the script, as a list. Otherwise nothing.
function Fixed($x, $depth = 0) {
  if ($null -eq $x -or $depth -gt 12) { return $null }
  $d = $depth + 1
  switch (Kind $x) {
    'StringConstantExpressionAst' { return ,@("$($x.Value)") }
    'ConstantExpressionAst' { return ,@("$($x.Value)") }
    'VariableExpressionAst' {
      $u = $x.VariablePath.UserPath
      if ($u -eq 'HOME') { return ,@($HOME) }
      if ($u -in 'true', 'false') { return ,@($u) }
      if ($x.VariablePath.IsDriveQualified) {
        if ($u -like 'env:*') { $v = [Environment]::GetEnvironmentVariable($u.Substring(4)); if ($v) { return ,@($v) } }
        return $null
      }
      if ($set.ContainsKey($u.ToLower()) -and $set[$u.ToLower()]) { return ,(Fixed $set[$u.ToLower()] $d) }
      return $null
    }
    'ExpandableStringExpressionAst' {
      $s = $x.Value
      foreach ($n in $x.NestedExpressions) { $v = Fixed $n $d; if ($null -eq $v -or @($v).Count -ne 1) { return $null }; $s = $s.Replace($n.Extent.Text, "$(@($v)[0])") }
      return ,@($s)
    }
    'CommandExpressionAst' { if ($x.Redirections.Count) { return $null }; return ,(Fixed $x.Expression $d) }
    'PipelineAst' { if ($x.PipelineElements.Count -ne 1) { return $null }; return ,(Fixed $x.PipelineElements[0] $d) }
    'ParenExpressionAst' { return ,(Fixed $x.Pipeline $d) }
    'ArrayExpressionAst' { $r = @(); foreach ($s in $x.SubExpression.Statements) { $v = Fixed $s $d; if ($null -eq $v) { return $null }; $r += @($v) }; return ,$r }
    'ArrayLiteralAst' { $r = @(); foreach ($s in $x.Elements) { $v = Fixed $s $d; if ($null -eq $v) { return $null }; $r += @($v) }; return ,$r }
    'BinaryExpressionAst' {
      if ("$($x.Operator)" -ne 'Plus') { return $null }
      $a = Fixed $x.Left $d; $b = Fixed $x.Right $d
      if ($null -eq $a -or $null -eq $b -or @($a).Count -ne 1 -or @($b).Count -ne 1) { return $null }
      return ,@("$(@($a)[0])$(@($b)[0])")
    }
    'CommandAst' {
      if ($x.GetCommandName() -ne 'Join-Path' -or $x.CommandElements.Count -ne 3) { return $null }
      $a = Fixed $x.CommandElements[1] $d; $b = Fixed $x.CommandElements[2] $d
      if ($null -eq $a -or $null -eq $b -or @($a).Count -ne 1 -or @($b).Count -ne 1) { return $null }
      return ,@([IO.Path]::Combine("$(@($a)[0])", "$(@($b)[0])".TrimStart('\', '/')))
    }
  }
  return $null
}
function One($x) { $v = Fixed $x; if ($null -ne $v -and @($v).Count -eq 1) { "$(@($v)[0])" } else { $null } }
$local = @($all | Where-Object { (Kind $_) -eq 'FunctionDefinitionAst' } | ForEach-Object { $_.Name })
$commands = @(foreach ($c in $all) {
  if ((Kind $c) -ne 'CommandAst') { continue }
  $name = $c.GetCommandName(); $kind = 'Unknown'; $params = @(); $args_ = @(); $bad = $false
  $splat = @($c.CommandElements | Where-Object { (Kind $_) -eq 'VariableExpressionAst' -and $_.Splatted }).Count -gt 0
  if ($name) {
    if ($local -contains $name) { $kind = 'Local' } else {
      $cmd = Get-Command -Name ([WildcardPattern]::Escape($name)) -ErrorAction SilentlyContinue | Select-Object -First 1
      for ($hop = 0; $hop -lt 5 -and $cmd -and $cmd.CommandType -eq 'Alias'; $hop++) {
        $name = $cmd.Definition # ResolvedCommand stays empty until the module is loaded
        $cmd = Get-Command -Name ([WildcardPattern]::Escape($name)) -ErrorAction SilentlyContinue | Select-Object -First 1
      }
      if ($cmd) { $kind = "$($cmd.CommandType)"; $name = if ($kind -eq 'Application') { $cmd.Source } else { $cmd.Name } }
    }
  }
  if ($kind -in 'Cmdlet', 'Function') {
    $b = [System.Management.Automation.Language.StaticParameterBinder]::BindCommand($c, $true)
    $bad = $b.BindingExceptions.Count -gt 0
    $params = @(foreach ($k in $b.BoundParameters.Keys) {
      $r = $b.BoundParameters[$k]
      $v = if ($r.Value) { Fixed $r.Value } elseif ($null -ne $r.ConstantValue) { ,@("$($r.ConstantValue)") } else { $null }
      @{ n = $k; v = $v }
    })
  } else {
    $args_ = @(for ($i = 1; $i -lt $c.CommandElements.Count; $i++) {
      $el = $c.CommandElements[$i]
      if ((Kind $el) -eq 'CommandParameterAst') { if ($el.Argument) { $q = One $el.Argument; if ($null -eq $q) { $null } else { "-$($el.ParameterName):$q" } } else { $el.Extent.Text } } else { One $el }
    })
  }
  $at = if ((Kind $c.Parent) -eq 'PipelineAst') { $c.Parent.PipelineElements.IndexOf($c) } else { 0 }
  @{ name = $name; text = $c.Extent.Text; kind = $kind; params = $params; args = $args_; piped = $at -gt 0; splat = $splat; bad = $bad }
})
$methods = @(foreach ($m in $all) {
  if ((Kind $m) -ne 'InvokeMemberExpressionAst') { continue }
  $type = $null
  if ($m.Static -and (Kind $m.Expression) -eq 'TypeExpressionAst') { $rt = $m.Expression.TypeName.GetReflectionType(); $type = if ($rt) { $rt.FullName } else { $m.Expression.TypeName.FullName } }
  $a = @(foreach ($q in $m.Arguments) { One $q })
  @{ type = $type; name = (One $m.Member); args = $a }
})
$out = @{
  errors = @($err | ForEach-Object { "line $($_.Extent.StartLineNumber): $($_.Message)" })
  commands = $commands
  methods = $methods
  redirects = @($all | Where-Object { (Kind $_) -eq 'FileRedirectionAst' } | ForEach-Object { , (One $_.Location) })
  assigns = @($all | Where-Object { (Kind $_) -eq 'AssignmentStatementAst' } | ForEach-Object { if ((Kind $_.Left) -eq 'VariableExpressionAst') { $_.Left.VariablePath.UserPath } elseif ((Kind $_.Left) -eq 'ConvertExpressionAst' -and (Kind $_.Left.Child) -eq 'VariableExpressionAst') { $_.Left.Child.VariablePath.UserPath } else { '*' } })
  types = @($all | Where-Object { (Kind $_) -in 'TypeExpressionAst', 'TypeConstraintAst' } | ForEach-Object { $rt = $_.TypeName.GetReflectionType(); if ($rt) { $rt.FullName } else { $_.TypeName.FullName } } | Select-Object -Unique)
  variables = @($all | Where-Object { (Kind $_) -eq 'VariableExpressionAst' } | ForEach-Object { $_.VariablePath.UserPath } | Select-Object -Unique)
  nodes = @($all | ForEach-Object { Kind $_ } | Select-Object -Unique)
}
'<<<' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $out -Depth 8 -Compress))) + '>>>'
`;

const list = <T>(v: T | T[] | null | undefined): T[] => (Array.isArray(v) ? v : v === null || v === undefined ? [] : [v]);

export async function parseScript(script: string, signal: AbortSignal = AbortSignal.timeout(60_000)): Promise<Parsed> {
  const src = `$src = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(script, 'utf8').toString('base64')}'))`;
  const out = await runPowerShell(`${src}\n${PARSER}`, { timeoutMs: 30_000, signal });
  const data = /<<<([A-Za-z0-9+/=\s]+)>>>/.exec(out)?.[1];
  if (!data) throw new ToolError('Cinderpanda could not check this script, so it was not run.');
  const raw = JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
  return {
    errors: list(raw.errors), redirects: list(raw.redirects), assigns: list(raw.assigns), types: list(raw.types), variables: list(raw.variables), nodes: list(raw.nodes),
    commands: list<any>(raw.commands).map((c) => ({ ...c, args: list(c.args), params: list<any>(c.params).map((p) => ({ n: p.n, v: p.v === null || p.v === undefined ? null : list(p.v).map(String) })) })),
    methods: list<any>(raw.methods).map((m) => ({ ...m, args: list(m.args) })),
  };
}
