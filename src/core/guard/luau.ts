// Judges Luau code before it runs in Roblox Studio. It reads the code, never what the model says
// about it. Only code made of known, ordinary building blocks counts as ordinary. Whatever deletes,
// reaches outside the place, or can't be followed is asked about, so a new or hidden way to do harm
// is not missed: it is simply not on the list.

export interface Token { kind: 'name' | 'text' | 'number' | 'sign'; text: string; line: number }

// Comments are left out, and the content of strings is kept apart from code.
export function tokens(code: string): Token[] {
  const out: Token[] = [];
  let line = 1;
  const rest = /--\[(=*)\[[\s\S]*?(?:\]\1\]|$)|--[^\n]*|\[(=*)\[([\s\S]*?)(?:\]\2\]|$)|"((?:[^"\\\n]|\\[\s\S])*)"?|'((?:[^'\\\n]|\\[\s\S])*)'?|`((?:[^`\\]|\\[\s\S])*)`?|([A-Za-z_]\w*)|(0[xXbB][\da-fA-F_]+|\d[\d_]*(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+)|(\.\.\.|\.\.=|\.\.|::|->|\/\/=?|[=~<>+\-*/%^]=|[^\s\w])|\s+/g;
  for (const m of code.matchAll(rest)) {
    const at = line;
    line += m[0].split('\n').length - 1;
    const text = m[3] ?? m[4] ?? m[5];
    if (m[6] !== undefined) {
      // The parts in braces of an interpolated string are code.
      out.push({ kind: 'text', text: m[6], line: at });
      for (const x of m[6].matchAll(/\{([^{}]*)\}/g)) out.push({ kind: 'sign', text: '(', line: at }, ...tokens(x[1]!).map((t) => ({ ...t, line: at })), { kind: 'sign', text: ')', line: at });
    } else if (text !== undefined) out.push({ kind: 'text', text, line: at });
    else if (m[7]) out.push({ kind: 'name', text: m[7], line: at });
    else if (m[8]) out.push({ kind: 'number', text: m[8], line: at });
    else if (m[9]) out.push({ kind: 'sign', text: m[9], line: at });
  }
  return out;
}

const words = (s: string) => new Set(s.trim().split(/\s+/));
const KEYWORDS = words('and break do else elseif end false for function if in local nil not or repeat return then true until while continue type export');
const GLOBALS = words(`print warn error assert pcall xpcall pairs ipairs next select type typeof tostring tonumber unpack rawget rawset rawequal rawlen setmetatable getmetatable tick time
  math string table task coroutine utf8 bit32 buffer os debug vector
  game workspace Instance Enum Vector3 Vector2 Vector3int16 Vector2int16 CFrame Color3 BrickColor UDim UDim2 Rect Ray Region3 Region3int16 NumberRange NumberSequence NumberSequenceKeypoint
  ColorSequence ColorSequenceKeypoint TweenInfo PhysicalProperties RaycastParams OverlapParams Font Random DateTime Faces Axes PathWaypoint Content self _`);
// The libraries among them, whose functions are called with a dot.
const LIBRARIES = words(`math string table task coroutine utf8 bit32 buffer os debug vector Instance Vector3 Vector2 Vector3int16 Vector2int16 CFrame Color3 BrickColor UDim UDim2 Rect Ray Region3 Region3int16
  NumberRange NumberSequence NumberSequenceKeypoint ColorSequence ColorSequenceKeypoint TweenInfo PhysicalProperties RaycastParams OverlapParams Font Random DateTime Faces Axes PathWaypoint Content`);
const SERVICES = words(`Workspace Players Lighting MaterialService ReplicatedFirst ReplicatedStorage ServerScriptService ServerStorage StarterGui StarterPack StarterPlayer StarterPlayerScripts StarterCharacterScripts
  SoundService Teams Chat TextChatService CollectionService RunService TweenService Selection ChangeHistoryService PhysicsService PathfindingService LogService Stats UserInputService GuiService
  ContextActionService ProximityPromptService Debris LocalizationService TextService KeyframeSequenceProvider`);
// Methods that look something up, build, or change an object in a way that Undo takes back.
const METHODS = words(`GetService FindService FindFirstChild FindFirstChildOfClass FindFirstChildWhichIsA FindFirstAncestor FindFirstAncestorOfClass FindFirstAncestorWhichIsA FindFirstDescendant WaitForChild GetChildren GetDescendants
  IsA IsDescendantOf IsAncestorOf GetFullName GetAttribute GetAttributes SetAttribute GetPropertyChangedSignal GetAttributeChangedSignal Clone GetDebugId GetStyled
  AddTag RemoveTag HasTag GetTags GetTagged GetAllTags GetPivot PivotTo GetBoundingBox GetExtentsSize GetModelCFrame GetModelSize GetPrimaryPartCFrame SetPrimaryPartCFrame MoveTo TranslateBy ScaleTo GetScale
  GetMass GetConnectedParts GetJoints GetTouchingParts MakeJoints ApplyImpulse ApplyAngularImpulse SetNetworkOwner SubstituteGeometry UnionAsync SubtractAsync IntersectAsync
  Raycast Spherecast Blockcast Shapecast GetPartBoundsInBox GetPartBoundsInRadius GetPartsInPart WorldToCell CellCenterToWorld CellCornerToWorld
  FillBlock FillBall FillCylinder FillWedge FillRegion WriteVoxels ReadVoxels ReplaceMaterial SetMaterialColor GetMaterialColor CountCells GetMaterialVariant SetBaseMaterialOverride
  WorldToViewportPoint WorldToScreenPoint ViewportPointToRay ScreenPointToRay ToHSV ToHex
  GetPlayers GetPlayerFromCharacter GetPlayerByUserId GetHumanoidDescriptionFromUserId GetTeams GetAnimator GetState ChangeState TakeDamage EquipTool UnequipTools AddAccessory GetAccessories ApplyDescription GetAppliedDescription GetPlayingAnimationTracks
  LoadAnimation Play Stop Pause Resume Emit Clear AdjustSpeed AdjustWeight GetLength GetKeyframeSequence
  Create Get Set IsStudio IsEdit IsRunning IsServer IsClient IsRunMode GetLogHistory GetTotalMemoryUsageMb GetMemoryUsageMbForTag SetWaypoint RegisterCollisionGroup CollisionGroupSetCollidable CollisionGroupsAreCollidable IsCollisionGroupRegistered GetRegisteredCollisionGroups CreatePath ComputeAsync GetWaypoints GetTextSize
  Connect Once Wait Disconnect Fire Invoke GetNetworkPing
  Lerp Dot Cross Angle FuzzyEq Max Min Inverse ToWorldSpace ToObjectSpace PointToWorldSpace PointToObjectSpace VectorToWorldSpace VectorToObjectSpace GetComponents ToEulerAnglesXYZ ToEulerAnglesYXZ ToOrientation ToAxisAngle Orthonormalize
  NextNumber NextInteger NextUnitVector Shuffle ToIsoDate FormatUniversalTime FormatLocalTime AddItem
  format sub gsub split rep lower upper find match gmatch len byte reverse`);
const DELETES = words('Destroy Remove remove destroy ClearAllChildren ClearTextureContent');
const OUTSIDE: Record<string, string> = {
  HttpService: 'It can send data to the internet.', DataStoreService: 'It can change what players have saved.', MemoryStoreService: 'It can reach the live game.', MessagingService: 'It can reach the live game.',
  TeleportService: 'It can move players to another place.', MarketplaceService: 'It can start purchases.', InsertService: 'It can load things made by strangers.', AssetService: 'It can upload things or make new places.',
  ScriptEditorService: 'It changes scripts past Cinderpanda\'s backup.', StudioService: 'It can open files on this PC.', BadgeService: 'It can change what players own.',
};
// Never harmless as a plain name either, because they can be handed on and called later.
const DANGER: Record<string, string> = {
  loadstring: 'It runs code that can\'t be seen here.', getfenv: 'It can get around checks.', setfenv: 'It can get around checks.', require: 'It runs a module, which can do anything.', newproxy: 'It can get around checks.',
  HttpGet: 'It opens a web address.', HttpGetAsync: 'It opens a web address.', RequestAsync: 'It can send data to the internet.', PostAsync: 'It can send data to the internet.', RequestInternal: 'It can send data to the internet.',
  PublishAsync: 'It can reach the live game.', SavePlaceAsync: 'It saves over a place.', LoadAsset: 'It can load things made by strangers.', GetObjects: 'It can load things made by strangers.',
  HttpEnabled: 'It weakens the safety of the game.', LoadStringEnabled: 'It weakens the safety of the game.', Shutdown: 'It ends the game or removes a player.', Kick: 'It ends the game or removes a player.', BanAsync: 'It ends the game or removes a player.',
  _G: 'It can reach into other programs of Studio.', shared: 'It can reach into other programs of Studio.', plugin: 'It can change Studio itself.', script: 'It can reach into other programs of Studio.',
};

export interface LuauVerdict { risk: 'low' | 'moderate' | 'high'; reasons: string[]; deletes: boolean; unclear: boolean; writesScript: boolean }

// mine: names directly in Workspace that stand for something Cinderpanda inserted itself in this session.
export function judgeLuau(code: string, mine: ReadonlySet<string> = new Set()): LuauVerdict {
  const t = tokens(code);
  const reasons = new Set<string>();
  let high = false; let deletes = false; let unclear = false; let writesScript = false;
  const alarm = (why: string) => { high = true; reasons.add(why); };
  const odd = (why: string) => { unclear = true; reasons.add(why); };
  const is = (i: number, text: string) => t[i]?.kind !== 'text' && t[i]?.text === text;

  // workspace["Orange"], workspace.Orange or workspace:FindFirstChild("Orange"), and nothing after it.
  const isMine = (i: number) => {
    if (!is(i, 'workspace') || is(i - 1, '.')) return false;
    const [name, end] = is(i + 1, '.') ? [t[i + 2], i + 3] : is(i + 1, '[') ? [t[i + 2], i + 4] : is(i + 1, ':') && (is(i + 2, 'FindFirstChild') || is(i + 2, 'WaitForChild')) && is(i + 3, '(') && is(i + 5, ')') ? [t[i + 4], i + 6] : [undefined, 0];
    return !!name && mine.has(name.text) && !/^[.:[(]$/.test(t[end]?.kind === 'sign' ? t[end]!.text : '') && (name.kind === 'text' || is(i + 1, '.'));
  };
  // Everything the code gives a name itself, and which of these names hold things it made itself.
  const own = new Set<string>(); const functions = new Set<string>(); const made = new Set<string>();
  for (let i = 0; i < t.length; i++) {
    const x = t[i]!;
    if (x.kind !== 'name') continue;
    if (x.text === 'local' || x.text === 'for') {
      for (let k = i + 1; t[k]?.kind === 'name' && !KEYWORDS.has(t[k]!.text); k++) {
        own.add(t[k]!.text);
        if (is(k + 1, ':')) while (k + 1 < t.length && !is(k + 1, ',') && !is(k + 1, '=') && !is(k + 1, 'in') && t[k + 1]!.line === t[k]!.line) k++; // a type
        if (!is(k + 1, ',')) break;
        k++;
      }
    }
    if (x.text === 'function') {
      let k = i + 1;
      if (t[k]?.kind === 'name') { while (t[k]?.kind === 'name' || is(k, '.') || is(k, ':')) { if (t[k]!.kind === 'name') { functions.add(t[k]!.text); own.add(t[k]!.text); } k++; } }
      if (is(k, '(')) for (k++; k < t.length && !is(k, ')'); k++) if (t[k]!.kind === 'name' && (is(k - 1, '(') || is(k - 1, ','))) own.add(t[k]!.text);
    }
    if (is(i + 1, '=') && !is(i - 1, '.') && !KEYWORDS.has(x.text)) {
      own.add(x.text);
      if (is(i + 2, 'function')) functions.add(x.text);
      if ((is(i + 2, 'Instance') && is(i + 4, 'new')) || (t[i + 2]?.kind === 'name' && is(i + 3, ':') && is(i + 4, 'Clone')) || isMine(i + 2)) made.add(x.text);
    }
  }
  // Given another value as well, a name no longer stands only for something new.
  for (let i = 0; i < t.length; i++) if (t[i]!.kind === 'name' && made.has(t[i]!.text) && is(i + 1, '=') && !is(i - 1, '.') && !(is(i + 2, 'Instance') || is(i + 4, 'Clone') || isMine(i + 2))) made.delete(t[i]!.text);

  for (let i = 0; i < t.length; i++) {
    const x = t[i]!;
    const before = t[i - 1]; const member = before?.kind === 'sign' && (before.text === '.' || before.text === ':');
    const called = is(i + 1, '(') || t[i + 1]?.kind === 'text' || (is(i + 1, '{') && x.kind === 'name');
    const danger = x.kind === 'number' ? undefined : Object.hasOwn(DANGER, x.text) ? DANGER[x.text] : undefined;
    if (x.kind === 'text') {
      // A name in brackets, like part["Destroy"], is the same as part.Destroy.
      if (is(i - 1, '[') && is(i + 1, ']')) { if (danger) alarm(danger); else if (DELETES.has(x.text)) deletes = true; else if (OUTSIDE[x.text]) alarm(OUTSIDE[x.text]!); else if (x.text === 'Source') writesScript = true; }
      continue;
    }
    if (x.kind === 'sign') {
      if (x.text === ']' && is(i + 1, '(')) odd('It calls something whose name is worked out while it runs.');
      if (x.text === ')' && is(i + 1, '(') && t[i + 1]!.line === x.line) odd('It calls something that another call returned.');
      continue;
    }
    if (x.kind !== 'name' || KEYWORDS.has(x.text)) continue;
    if (danger && !(own.has(x.text) && !member)) { alarm(danger); continue; }
    if (member) {
      if (DELETES.has(x.text) && !(is(i - 1, '.') && is(i - 2, 'table'))) { if (!(t[i - 2]?.kind === 'name' && made.has(t[i - 2]!.text) && !is(i - 3, '.'))) deletes = true; continue; }
      if (x.text === 'Parent' && is(i + 1, '=') && is(i + 2, 'nil')) deletes = true;
      if (x.text === 'Source' && is(i + 1, '=')) writesScript = true;
      if (Object.hasOwn(OUTSIDE, x.text)) { alarm(OUTSIDE[x.text]!); continue; }
      if (x.text === 'GetService' || x.text === 'FindService') {
        const name = is(i + 1, '(') ? t[i + 2] : t[i + 1];
        if (name?.kind !== 'text' || (is(i + 1, '(') && !is(i + 3, ')'))) odd('It opens a service whose name is worked out while it runs.');
        else if (Object.hasOwn(OUTSIDE, name.text)) alarm(OUTSIDE[name.text]!);
        else if (!SERVICES.has(name.text)) odd(`It uses ${name.text.slice(0, 40)}, which Cinderpanda has no rule for.`);
        continue;
      }
      if (!called) continue;
      if (before.text === ':') { if (!METHODS.has(x.text) && !functions.has(x.text)) odd(`It calls ${x.text}, which Cinderpanda has no rule for.`); }
      else if (!(t[i - 2]?.kind === 'name' && LIBRARIES.has(t[i - 2]!.text) && !own.has(t[i - 2]!.text)) && !functions.has(x.text) && !is(i - 2, 'game')) odd(`It calls ${x.text}, which Cinderpanda has no rule for.`);
      continue;
    }
    if (is(i + 1, '=') && (is(i - 1, '{') || is(i - 1, ',') || is(i - 1, ';'))) continue; // a key in a table
    if (!own.has(x.text) && !GLOBALS.has(x.text)) odd(`It uses ${x.text}, which Cinderpanda has no rule for.`);
    else if (called && is(i + 1, '(') && own.has(x.text) && !functions.has(x.text)) odd(`It calls ${x.text}, and what that is can't be worked out.`);
  }
  if (deletes) reasons.add('It deletes something in the place. Undo in Studio takes it back.');
  return { risk: high || unclear ? 'high' : deletes ? 'moderate' : 'low', reasons: [...reasons], deletes, unclear, writesScript };
}

// Code in things made by strangers. It can't run while a place is only being edited, so there is
// time to look at it after it was inserted and before the first playtest.
export function suspicious(source: string): string[] {
  const t = tokens(source);
  const found = new Set<string>();
  t.forEach((x, i) => {
    if (x.kind === 'text') return;
    const next = t[i + 1]; const arg = next?.text === '(' ? t[i + 2] : next;
    if (x.text === 'require' && arg?.kind === 'number') found.add(`loads outside code (require ${arg.text})`);
    if (x.text === 'require' && arg?.kind === 'name' && !/^(script|game|workspace|[A-Z]\w*|\w*[mM]odule\w*)$/.test(arg.text) && /tonumber|string\.(char|reverse)|\\x/.test(source)) found.add('loads code whose name is hidden');
    if (x.text === 'loadstring') found.add('runs code from text');
    if (x.text === 'getfenv' || x.text === 'setfenv') found.add('changes how code runs, a common way to hide something');
    if (/^(HttpGet|HttpGetAsync|PostAsync|RequestAsync)$/.test(x.text)) found.add('talks to the internet');
    if (/^(TeleportAsync|Teleport|TeleportToPlaceInstance)$/.test(x.text)) found.add('can send players to another game');
    if (/^Prompt\w*Purchase$/.test(x.text)) found.add('asks players to buy something');
    if (x.text === 'InsertService' || x.text === 'LoadAsset') found.add('loads more things from the store');
  });
  if (source.split('\n').some((l) => l.length > 2000) || (source.match(/\\x?\d{2,3}/g)?.length ?? 0) > 60 || (source.match(/string\.char/g)?.length ?? 0) > 5) found.add('is written so that nobody can read it');
  return [...found];
}
