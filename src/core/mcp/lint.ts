// Looks over Luau scripts without running them: things that can't work, names that lead nowhere,
// and parts that were never finished. Only what can be said with good reason is reported.
import { tokens, type Token } from '../guard/luau.ts';

export interface ScriptFacts { path: string; class: string; source: string; problem?: string; context?: string; off?: boolean }
export interface Finding { path: string; line: number; text: string; kind: 'error' | 'missing' | 'unfinished' | 'hint' }

// Objects that Roblox makes while the game runs, so they are not in the place yet.
const LATER = new Set(`Humanoid HumanoidRootPart Head Torso UpperTorso LowerTorso LeftHand RightHand LeftFoot RightFoot LeftArm RightArm LeftLeg RightLeg Animator Animate PlayerGui PlayerScripts PlayerModule ControlModule CameraModule Backpack StarterGear
  leaderstats Character Camera CurrentCamera RootJoint Motor6D Health HealthDisplay face Handle Terrain Sound Chat DefaultChatSystemChatEvents TextChannels RBXGeneral RBXSystem TouchInterest Status`.split(/\s+/));
const MCINDERPANDAS = new Set('Name Parent ClassName Archivable ChildAdded ChildRemoved DescendantAdded DescendantRemoving Changed Destroying AncestryChanged AttributeChanged UniqueId Capabilities Sandboxed ResetPlayerGuiOnSpawn ScreenOrientation ShowDevelopmentGui VirtualCursorMode LoadStringEnabled'.split(' '));
const HOLDERS = new Set(['ReplicatedStorage', 'ServerStorage', 'ServerScriptService', 'StarterGui']);

// The events that game scripts commonly wait for, to tell an invented one from a real one.
const EVENTS = `PlayerAdded PlayerRemoving PlayerMembershipChanged CharacterAdded CharacterRemoving CharacterAppearanceLoaded Chatted Idled OnTeleport Died HealthChanged StateChanged Running Jumping Climbing Swimming FreeFalling Seated MoveToFinished Touched TouchEnded TouchTap TouchPan TouchSwipe TouchPinch TouchRotate TouchLongPress TouchStarted TouchMoved
  ChildAdded ChildRemoved DescendantAdded DescendantRemoving AncestryChanged AttributeChanged Changed Destroying OnServerEvent OnClientEvent Event Activated Deactivated MouseButton1Click MouseButton1Down MouseButton1Up MouseButton2Click MouseButton2Down MouseButton2Up MouseEnter MouseLeave MouseMoved MouseWheelForward MouseWheelBackward
  InputBegan InputEnded InputChanged FocusLost Focused ReturnPressedFromOnScreenKeyboard SelectionGained SelectionLost SelectionChanged Equipped Unequipped Button1Down Button1Up Button2Down Button2Up Move Idle WheelForward WheelBackward KeyDown KeyUp MouseClick RightMouseClick MouseHoverEnter MouseHoverLeave Triggered TriggerEnded PromptShown PromptHidden PromptTriggered PromptButtonHoldBegan PromptButtonHoldEnded
  Heartbeat Stepped RenderStepped PreRender PreAnimation PreSimulation PostSimulation Completed Ended Loaded Played Paused Resumed Stopped DidLoop Looped KeyframeReached GetMarkerReachedSignal AnimationPlayed PromptProductPurchaseFinished PromptGamePassPurchaseFinished PromptPurchaseFinished PromptPremiumPurchaseFinished JumpRequest WindowFocused WindowFocusReleased GamepadConnected GamepadDisconnected LastInputTypeChanged TextBoxFocused TextBoxFocusReleased DeviceGravityChanged
  Hit Exploded OnServerInvoke ServiceAdded Close MessageOut Blocked Reached WaypointReached ItemAdded ItemRemoved ItemChanged TagAdded TagRemoved MessageReceived SendingMessage PlayerChatted DragStart DragContinue DragEnd DragBegin DragStopped PageEnter PageLeave Stopping Error Finished Fired LightingChanged TeamChanged GraphicsQualityChangeRequest MenuOpened MenuClosed`.split(/\s+/);
const EVENT_SET = new Set(EVENTS);
const MEANT: Record<string, string> = { PlayerJoined: 'PlayerAdded', PlayerJoin: 'PlayerAdded', PlayerJoining: 'PlayerAdded', PlayerConnected: 'PlayerAdded', PlayerEntered: 'PlayerAdded', PlayerLeft: 'PlayerRemoving', PlayerLeaving: 'PlayerRemoving', PlayerRemoved: 'PlayerRemoving', PlayerDisconnected: 'PlayerRemoving', CharacterSpawned: 'CharacterAdded', CharacterLoaded: 'CharacterAdded', Spawned: 'CharacterAdded', OnTouched: 'Touched', OnTouch: 'Touched', Collided: 'Touched', OnClick: 'Activated', Clicked: 'Activated', Click: 'Activated', OnDeath: 'Died', Death: 'Died', Update: 'Heartbeat' };

const side = (s: ScriptFacts) => (s.class === 'ModuleScript' ? 'both' : s.class === 'LocalScript' || s.context === 'Client' ? 'client' : 'server');
// Studio's words for a script it can't read: [string "Code"]:12: Expected ...
export function syntaxOf(problem: string): { line: number; text: string } {
  const m = /:(\d+):\s*([\s\S]+)/.exec(problem);
  return m ? { line: Number(m[1]), text: m[2]!.trim() } : { line: 1, text: problem.trim() };
}

export function lint(scripts: ScriptFacts[], names: string[], remotes: string[] = []): Finding[] {
  const out: Finding[] = [];
  const known = new Set(names);
  // A name that a script gives to something it makes will exist later.
  const spoken = new Map<string, number>();
  const parsed = scripts.map((s) => ({ s, t: tokens(s.source) }));
  for (const { t } of parsed) t.forEach((x, i) => { if (x.kind === 'text' && !isLookup(t, i)) spoken.set(x.text, 1); });
  const made = new Set(parsed.flatMap(({ t }) => t.filter((x, i) => x.kind === 'name' && t[i + 1]?.kind === 'sign' && t[i + 1]!.text === '=').map((x) => x.text)));
  for (const { s, t } of parsed) {
    const seen = new Set<string>();
    const add = (line: number, kind: Finding['kind'], text: string) => { if (!seen.has(`${kind}${text}`)) { seen.add(`${kind}${text}`); out.push({ path: s.path, line, kind, text }); } };
    if (s.problem) { const p = syntaxOf(s.problem); add(p.line, 'error', `Luau can't read this script: ${p.text}`); }
    const on = side(s);
    const is = (i: number, text: string) => t[i]?.kind !== 'text' && t[i]?.text === text;
    t.forEach((x, i) => {
      if (x.kind === 'text' && isLookup(t, i) && x.text && !known.has(x.text) && !spoken.has(x.text) && !LATER.has(x.text)) {
        add(x.line, 'missing', `${t[i - 2]!.text}("${x.text}"), but nothing in the place has that name${near(x.text, names)}`);
      }
      if (x.kind !== 'name') return;
      const member = is(i - 1, '.') || is(i - 1, ':');
      if (HOLDERS.has(x.text) && is(i + 1, '.') && t[i + 2]?.kind === 'name' && !is(i + 3, '(')) {
        const n = t[i + 2]!.text;
        if (!known.has(n) && !MCINDERPANDAS.has(n) && !spoken.has(n)) add(x.line, 'missing', `${x.text}.${n}, but nothing in the place is called ${n}${near(n, names)}`);
      }
      // A name some script sets itself, such as a signal in a table, is its own business.
      if (is(i - 1, '.') && is(i + 1, ':') && /^(Connect|Once|Wait)$/.test(t[i + 2]?.text ?? '') && /^[A-Z]/.test(x.text) && !EVENT_SET.has(x.text) && !known.has(x.text) && !spoken.has(x.text) && !made.has(x.text)) {
        add(x.line, 'error', `Roblox has no event called ${x.text}${MEANT[x.text] ? `. Did you mean ${MEANT[x.text]}?` : near(x.text, EVENTS)}`);
      }
      if (on === 'client') {
        if (/^(ServerStorage|ServerScriptService|DataStoreService)$/.test(x.text) && is(i - 1, '.')) add(x.line, 'error', `Uses ${x.text}, which a LocalScript can't reach. Only scripts on the server can.`);
        if (/^(FireClient|FireAllClients|OnServerEvent|OnServerInvoke)$/.test(x.text)) add(x.line, 'error', `Uses ${x.text}, which works only on the server.`);
      }
      if (on === 'server') {
        if (x.text === 'LocalPlayer' && member) add(x.line, 'error', 'Uses LocalPlayer, which is nil on the server. Use the player that the event hands over.');
        if (/^(FireServer|InvokeServer|OnClientEvent|OnClientInvoke)$/.test(x.text)) add(x.line, 'error', `Uses ${x.text}, which works only in a LocalScript.`);
      }
      if (!member && /^(wait|spawn|delay)$/.test(x.text) && is(i + 1, '(') && !is(i - 1, 'function')) add(x.line, 'hint', `Uses the old ${x.text}(). task.${x.text}() is more reliable.`);
      if (x.text === 'while' && is(i + 1, 'true') && is(i + 2, 'do') && !waits(t, i + 3)) add(x.line, 'error', 'A loop without end that never waits. It freezes the game. Put task.wait() in it.');
      if (x.text === 'function') {
        let k = i + 1; let name = '';
        while (t[k] && !is(k, '(') && k < i + 12) name += t[k++]!.text;
        while (t[k] && !is(k, ')')) k++;
        if (name && is(k + 1, 'end')) add(x.line, 'unfinished', `The function ${name} is empty`);
      }
      if (x.text === 'then' && is(i + 1, 'end')) add(x.line, 'unfinished', 'An if that does nothing');
    });
    for (const x of t) if (x.kind === 'text') {
      const service = /^(ServerStorage|ServerScriptService|DataStoreService)$/.exec(x.text);
      if (on === 'client' && service && /GetService\W{1,4}$/.test(before(t, x))) add(x.line, 'error', `Uses ${x.text}, which a LocalScript can't reach. Only scripts on the server can.`);
      if (/^leader[ _]?stats?$/i.test(x.text) && x.text !== 'leaderstats') add(x.line, 'error', `"${x.text}" has to be called exactly leaderstats, or no leaderboard is shown`);
      if (/not implemented|unimplemented/i.test(x.text)) add(x.line, 'unfinished', `"${x.text.slice(0, 80)}"`);
    }
    s.source.split('\n').forEach((l, n) => { const m = /--.*?\b(TODO|FIXME|XXX|HACK|WIP|not implemented|unfinished)\b(.*)/i.exec(l); if (m) add(n + 1, 'unfinished', l.trim().slice(0, 110)); });
    if (s.off) add(1, 'hint', 'This script is switched off (Enabled is false)');
  }
  if (remotes.length && scripts.length) {
    const all = scripts.map((s) => s.source).join('\n');
    for (const r of new Set(remotes)) if (!all.includes(r)) out.push({ path: r, line: 0, kind: 'hint', text: 'No script uses this remote' });
  }
  const order = { error: 0, missing: 1, unfinished: 2, hint: 3 };
  return out.sort((a, b) => order[a.kind] - order[b.kind]);
}

const before = (t: Token[], x: Token) => { const i = t.indexOf(x); return t.slice(Math.max(0, i - 2), i).map((y) => y.text).join(''); };
const isLookup = (t: Token[], i: number) => t[i - 1]?.text === '(' && t[i - 2]?.kind === 'name' && /^(WaitForChild|FindFirstChild)$/.test(t[i - 2]!.text);

// Whether a block waits, leaves or gives way anywhere before its end.
function waits(t: Token[], from: number): boolean {
  let deep = 1;
  for (let i = from; i < t.length && deep > 0; i++) {
    const x = t[i]!;
    if (x.kind !== 'name') continue;
    if (/^(wait|Wait|yield|break|return|WaitForChild|\w+Async)$/.test(x.text)) return true;
    // Something of its own that is called may wait as well.
    if (t[i + 1]?.text === '(' && !/^(print|warn|if|while|and|or|not|pairs|ipairs|tostring|tonumber|until|function)$/.test(x.text) && t[i - 1]?.text !== '.' && t[i - 1]?.text !== ':') return true;
    if (/^(do|then|function|repeat)$/.test(x.text)) deep++;
    if (/^(end|until)$/.test(x.text)) deep--;
    if (x.text === 'elseif') deep--; // its own "then" counts again
  }
  return false;
}

const distance = (a: string, b: string) => {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) row = row.reduce<number[]>((r, _, j) => [...r, j ? Math.min(r[j - 1]! + 1, row[j]! + 1, row[j - 1]! + Number(a[i - 1] !== b[j - 1])) : i], []);
  return row[b.length]!;
};
function near(name: string, names: string[]): string {
  const low = name.toLowerCase();
  const hit = names.filter((n) => Math.abs(n.length - name.length) <= 2).map((n) => ({ n, d: distance(low, n.toLowerCase()) })).filter((x) => x.d <= Math.min(2, Math.floor(name.length / 3))).sort((a, b) => a.d - b.d)[0];
  return hit ? `. Did you mean ${hit.n}?` : '';
}

export interface Trouble { path: string; line: number; text: string; times: number; calls: string[] }
const ROOT = '(?:Workspace|Players|ReplicatedFirst|ReplicatedStorage|ServerScriptService|ServerStorage|StarterGui|StarterPack|StarterPlayer|Lighting|SoundService|Teams|[\\w ]+\\.(?:Workspace|ServerScriptService|ReplicatedStorage))';

// Finds the errors in what the Output window shows, newest last, each with the calls that led to it.
export function troubles(output: string): Trouble[] {
  const found = new Map<string, Trouble>();
  let latest: Trouble | undefined;
  for (const raw of output.split(/\r?\n/)) {
    const call = /Script '([^']+)', Line (\d+)(?:\s*-\s*(.+))?/.exec(raw);
    if (call) { const c = `${call[1]}:${call[2]}${call[3] ? ` in ${call[3].replace(/^function\s+/, '').trim()}` : ''}`; if (latest && !latest.calls.includes(c) && latest.calls.length < 6) latest.calls.push(c); continue; }
    const m = new RegExp(`(${ROOT}\\.[^:]{1,200}):(\\d+):\\s*(.+)`).exec(raw);
    if (!m) continue;
    const key = `${m[1]}:${m[2]}:${m[3]}`;
    const old = found.get(key);
    latest = { path: m[1]!, line: Number(m[2]), text: m[3]!.trim().slice(0, 300), times: (old?.times ?? 0) + 1, calls: old?.calls ?? [] };
    found.delete(key); found.set(key, latest);
  }
  return [...found.values()];
}

// Scripts are copied to each player when the game runs. This is where the original is.
export function originals(path: string): string[] {
  const p = path.replace(/^game\./, '');
  const at = (re: RegExp, to: string) => (re.test(p) ? [p.replace(re, to)] : []);
  return [
    ...at(/^Players\.[^.]+\.PlayerScripts\./, 'StarterPlayer.StarterPlayerScripts.'), ...at(/^Players\.[^.]+\.PlayerGui\./, 'StarterGui.'), ...at(/^Players\.[^.]+\.Backpack\./, 'StarterPack.'),
    p, ...at(/^Workspace\.[^.]+\./, 'StarterPlayer.StarterCharacterScripts.'), ...at(/^Workspace\.[^.]+\./, 'StarterPack.'),
  ];
}

export function around(source: string, line: number, reach = 5): string {
  const all = source.split(/\r?\n/);
  const from = Math.max(1, line - reach);
  return all.slice(from - 1, line + reach).map((l, i) => `${from + i === line ? '>' : ' '} ${from + i}  ${l.slice(0, 200)}`).join('\n');
}
