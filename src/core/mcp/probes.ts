// Cinderpanda's own pieces of Luau. They are fixed, so what they do is known: all but `wrap` and
// `switchOff` only look. Values go in as Luau strings, never as code.

// A Luau string that can hold anything without ending too early.
export function quoted(text: string): string {
  let n = 1;
  while (text.includes(`]${'='.repeat(n)}]`) || text.endsWith(`]${'='.repeat(n)}`)) n++;
  return `[${'='.repeat(n)}[\n${text.replace(/\r\n?/g, '\n')}]${'='.repeat(n)}]`;
}

// Finds an object by its path, also when a name in it has a dot.
const FIND = `local function find(path)
  local parts = string.split(path, ".")
  if parts[1] == "game" or parts[1] == "Game" then table.remove(parts, 1) end
  if parts[1] == "workspace" then parts[1] = "Workspace" end
  local function walk(at, i)
    if i > #parts then return at end
    for j = i, #parts do
      local name = table.concat(parts, ".", i, j)
      local child = at:FindFirstChild(name)
      if not child and at == game then local ok, s = pcall(function() return game:GetService(name) end) child = ok and s or nil end
      if child then local found = walk(child, j + 1) if found then return found end end
    end
    return nil
  end
  return walk(game, 1)
end
local function source(s)
  local ok, text = pcall(function() return game:GetService("ScriptEditorService"):GetEditorSource(s) end)
  if ok and text then return text end
  ok, text = pcall(function() return s.Source end)
  return ok and text or nil
end
local function json(v) return game:GetService("HttpService"):JSONEncode(v) end
local PLACES = {"Workspace", "ReplicatedFirst", "ReplicatedStorage", "ServerScriptService", "ServerStorage", "StarterGui", "StarterPack", "StarterPlayer", "Lighting", "SoundService", "Teams", "MaterialService"}
`;

// Runs the model's code and hands back what it printed and returned. Studio only gives back the
// returned value, so without this nobody would see a print. The code starts on the first line, so
// line numbers in errors are right.
export const wrap = (code: string) => `local __said = {} local function print(...) local n, a = select("#", ...), {...} for i = 1, n do a[i] = tostring(a[i]) end __said[#__said + 1] = table.concat(a, " ", 1, n) end local warn = print local function __run() ${code}
end
local __r = table.pack(xpcall(__run, function(e) return tostring(e) end))
local __text = table.concat(__said, "\\n")
if not __r[1] then error((__text ~= "" and "Printed before it failed:\\n" .. __text .. "\\n" or "") .. __r[2], 0) end
for i = 2, __r.n do
  local v = __r[i]
  if type(v) == "table" then local ok, t = pcall(function() return game:GetService("HttpService"):JSONEncode(v) end) v = ok and t or tostring(v) end
  __text ..= (__text ~= "" and "\\n" or "") .. "Returned: " .. tostring(v)
end
return string.sub(__text, 1, 20000)`;

// Only reads the code to see whether it can be understood. Nothing of it runs.
export const syntax = (code: string) => `local f, e = loadstring(${quoted(code)}, "Code") return f and "ok" or tostring(e)`;

export const readScript = (path: string) => `${FIND}local s = find(${quoted(path)})
if not s then
  local path = ${quoted(path)}
  local last = string.lower(string.match(path, "([^%.]+)$") or path)
  local near = {}
  for _, p in PLACES do for _, x in game:GetService(p):GetDescendants() do if x:IsA("LuaSourceContainer") and (string.find(string.lower(x.Name), last, 1, true) or string.find(last, string.lower(x.Name), 1, true)) and #near < 8 then near[#near + 1] = x:GetFullName() end end end
  local up = string.match(path, "^(.+)%.[^%.]+$")
  return json({missing = true, near = near, parent = up and find(up) ~= nil or false})
end
if not s:IsA("LuaSourceContainer") then return json({other = s.ClassName}) end
return json({path = s:GetFullName(), class = s.ClassName, source = source(s)})`;

export const overview = `${FIND}local out = {name = game.Name, scripts = {}, remotes = {}, guis = {}, world = {}, counts = {}, selected = {}}
local function at(x) local ok, p = pcall(function() return x:IsA("Model") and x:GetPivot().Position or x:IsA("BasePart") and x.Position or nil end) return ok and p and {math.round(p.X), math.round(p.Y), math.round(p.Z)} or nil end
for _, name in PLACES do
  local all = game:GetService(name):GetDescendants()
  out.counts[name] = #all
  for i, x in all do
    if x:IsA("LuaSourceContainer") then
      local n = #out.scripts
      if n < 400 then local src = source(x) or "" local _, lines = string.gsub(src, "\\n", "") out.scripts[n + 1] = {path = x:GetFullName(), class = x.ClassName, lines = src == "" and 0 or lines + 1, off = x:IsA("BaseScript") and not x.Enabled or nil} end
    elseif (x:IsA("BaseRemoteEvent") or x:IsA("RemoteFunction")) and #out.remotes < 80 then out.remotes[#out.remotes + 1] = {path = x:GetFullName(), class = x.ClassName}
    elseif x:IsA("LayerCollector") and #out.guis < 40 then out.guis[#out.guis + 1] = {path = x:GetFullName(), children = #x:GetDescendants()} end
    if i % 5000 == 0 then task.wait() end
  end
end
for _, x in workspace:GetChildren() do if #out.world < 50 and not x:IsA("Camera") and not x:IsA("Terrain") then out.world[#out.world + 1] = {name = x.Name, class = x.ClassName, at = at(x), children = #x:GetChildren()} end end
out.worldAll = #workspace:GetChildren()
for _, x in game:GetService("Selection"):Get() do if #out.selected < 10 then out.selected[#out.selected + 1] = {path = x:GetFullName(), class = x.ClassName, at = at(x)} end end
local cam = workspace.CurrentCamera
if cam then
  local p, l = cam.CFrame.Position, cam.CFrame.LookVector
  local hit = workspace:Raycast(p, l * 500)
  out.camera = {at = {math.round(p.X), math.round(p.Y), math.round(p.Z)}, look = {math.round(l.X * 100) / 100, math.round(l.Y * 100) / 100, math.round(l.Z * 100) / 100}}
  if hit then out.camera.sees = {math.round(hit.Position.X), math.round(hit.Position.Y), math.round(hit.Position.Z)} out.camera.what = hit.Instance:GetFullName() end
end
return json(out)`;

// The scripts below one place, with their text and whether Studio understands it, and the names of
// everything in the place, so a missing reference can be told from a right one.
export const scripts = (path: string) => `${FIND}local list, names, remotes, room = {}, {}, {}, 600000
local from = ${quoted(path)}
local top = from ~= "" and find(from) or nil
if from ~= "" and not top then return json({missing = true}) end
local skipped = 0
for _, p in PLACES do
  for i, x in game:GetService(p):GetDescendants() do
    names[x.Name] = true
    if x:IsA("BaseRemoteEvent") or x:IsA("RemoteFunction") then remotes[#remotes + 1] = x.Name end
    if x:IsA("LuaSourceContainer") and (not top or x == top or x:IsDescendantOf(top)) then
      local src = source(x)
      if src and #src <= room and #list < 300 then
        room -= #src
        local f, e = loadstring(src, "Code")
        list[#list + 1] = {path = x:GetFullName(), class = x.ClassName, source = src, problem = not f and tostring(e) or nil, context = x:IsA("BaseScript") and x.RunContext.Name or nil, off = x:IsA("BaseScript") and not x.Enabled or nil}
      else skipped += 1 end
    end
    if i % 5000 == 0 then task.wait() end
  end
end
local all = {}
for n in names do all[#all + 1] = n end
return json({scripts = list, names = all, remotes = remotes, skipped = skipped})`;

// What Roblox itself says about assets. An id that nobody made has no entry.
export const assets = (ids: string[]) => `local out, left = {}, ${ids.length}
for _, id in {${ids.filter((i) => /^\d{1,20}$/.test(i)).join(', ')}} do
  task.spawn(function()
    local ok, info = pcall(function() return game:GetService("MarketplaceService"):GetProductInfo(id) end)
    local key = string.format("%.0f", id)
    if ok and info then out[key] = {name = info.Name, type = info.AssetTypeId, creator = info.Creator and info.Creator.Name, verified = info.Creator and info.Creator.HasVerifiedBadge, updated = info.Updated, created = info.Created}
    else out[key] = {missing = string.find(string.lower(tostring(info)), "not found", 1, true) ~= nil or string.find(tostring(info), "400", 1, true) ~= nil or string.find(tostring(info), "404", 1, true) ~= nil, problem = string.sub(tostring(info), 1, 160)} end
    left -= 1
  end)
end
local stop = os.clock() + 12
while left > 0 and os.clock() < stop do task.wait(0.05) end
return game:GetService("HttpService"):JSONEncode(out)`;

// Counts what is in a place now, to tell afterwards what is new. An id of Studio's own names each object.
export const children = (path: string) => `${FIND}local p = find(${quoted(path)})
if not p then return json({missing = true}) end
local ids, names = {}, {}
for _, x in p:GetChildren() do ids[#ids + 1] = x:GetDebugId(0) names[#names + 1] = x.Name end
return json({ids = ids, names = names})`;

export const arrived = (path: string, before: string[]) => `${FIND}local old = {}
for _, id in string.split(${quoted(before.join(' '))}, " ") do old[id] = true end
local p = find(${quoted(path)})
local out = {}
if p then for _, x in p:GetChildren() do if not old[x:GetDebugId(0)] then
  local one = {id = x:GetDebugId(0), path = x:GetFullName(), class = x.ClassName, parts = 0, scripts = {}}
  local all = x:GetDescendants() all[#all + 1] = x
  for _, d in all do
    if d:IsA("BasePart") then one.parts += 1 end
    if d:IsA("LuaSourceContainer") then one.scripts[#one.scripts + 1] = {id = d:GetDebugId(0), path = d:GetFullName(), class = d.ClassName, source = string.sub(source(d) or "", 1, 60000)} end
  end
  local ok, cf, size = pcall(function() if x:IsA("Model") then return x:GetBoundingBox() end return x.CFrame, x.Size end)
  if ok and cf and size then one.at = {math.round(cf.X), math.round(cf.Y), math.round(cf.Z)} one.size = {math.round(size.X * 10) / 10, math.round(size.Y * 10) / 10, math.round(size.Z * 10) / 10} end
  if #out < 10 then out[#out + 1] = one end
end end end
return json(out)`;

// Keeps scripts of strangers from running. Studio's Undo, or switching Enabled on, takes it back.
export const switchOff = (ids: string[]) => `local want, n = {}, 0
for _, id in string.split(${quoted(ids.join(' '))}, " ") do want[id] = true end
for _, x in game:GetDescendants() do local ok, id = pcall(function() return x:IsA("BaseScript") and x:GetDebugId(0) end) if ok and id and want[id] then x.Enabled = false n += 1 end end
return n`;

// Renames or moves one object. Nothing is overwritten: a name that is taken there is refused.
export const move = (path: string, name: string, parent: string) => `${FIND}local x = find(${quoted(path)})
if not x then return json({missing = true}) end
if x == game or x.Parent == game then return json({fixed = true}) end
local to = x.Parent
local where = ${quoted(parent)}
if where ~= "" then to = find(where) if not to then return json({noParent = true}) end end
if to == x or to:IsDescendantOf(x) then return json({inside = true}) end
local name = ${quoted(name)}
if name == "" then name = x.Name end
for _, c in to:GetChildren() do if c ~= x and c.Name == name then return json({taken = c:GetFullName()}) end end
local old, oldName = x:GetFullName(), x.Name
x.Name = name
x.Parent = to
return json({old = old, oldName = oldName, path = x:GetFullName(), ok = x.Name == name and x.Parent == to})`;
