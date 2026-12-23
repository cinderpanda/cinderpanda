import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { judgeLuau, suspicious, tokens } from '../src/core/guard/luau.ts';

const ROW = `-- 100 oranges in a straight row
local old = 5 --[[ not code: workspace:Destroy() ]]
local folder = Instance.new("Folder")
folder.Name = "Oranges"
local start = workspace.CurrentCamera.CFrame.Position + Vector3.new(0, 0, -10)
for i = 1, 100 do
  local orange = Instance.new("Part")
  orange.Shape = Enum.PartType.Ball
  orange.Size = Vector3.new(2, 2, 2)
  orange.Color = Color3.fromRGB(255, 140, 0)
  orange.CFrame = CFrame.new(start + Vector3.new(i * 3, 0, 0))
  orange.Anchored = true
  orange.Parent = folder
end
folder.Parent = workspace
print(\`Made {#folder:GetChildren()} oranges\`)`;

test('ordinary building is recognized as ordinary', () => {
  for (const code of [
    ROW,
    'local function tree(at: Vector3, size: number)\n local p = Instance.new("Part")\n p.Position = at\n p.Parent = workspace\n return p\nend\nfor x = 1, 3 do tree(Vector3.new(x, 0, 0), 2) end',
    'for _, p in ipairs(workspace.Cars:GetDescendants()) do if p:IsA("BasePart") then p.BrickColor = BrickColor.new("Bright red") end end',
    'local s = game:GetService("ServerScriptService").Main\ns.Name = "GameLoop"\ns.Parent = game:GetService("ServerScriptService").Core',
    'local t = {Name = "x", list = {1, 2}}\ntable.insert(t.list, 3)\ntable.remove(t.list, 1)\nreturn #t.list',
    'local a = Instance.new("Part")\na:Destroy()\nreturn string.format("%d", 3)', // only what it made itself
    'local gui = Instance.new("ScreenGui", game.StarterGui)\nlocal b = Instance.new("TextButton")\nb.Size = UDim2.fromScale(.2, .1)\nb.Parent = gui',
    'workspace.Terrain:FillBlock(CFrame.new(0, 0, 0), Vector3.new(10, 1, 10), Enum.Material.Grass)',
    'local ok, err = pcall(function() workspace.A.Transparency = 1 end)\nif not ok then warn(err) end',
  ]) { const v = judgeLuau(code); assert.equal(v.risk, 'low', `${v.reasons.join(' ')}\n${code}`); }
});

test('deleting asks, but can be allowed for a chat', () => {
  for (const code of ['workspace.Old:Destroy()', 'workspace:ClearAllChildren()', 'workspace.A.Parent = nil', 'local f = workspace["Destroy"]', 'pcall(workspace.A.Destroy, workspace.A)', 'local p = Instance.new("Part")\np = workspace.Castle\np:Destroy()', 'for _, x in workspace:GetChildren() do x:Destroy() end']) {
    const v = judgeLuau(code); assert.deepEqual([v.deletes, v.risk], [true, 'moderate'], code);
  }
});

test('whatever reaches outside or can\'t be followed is high risk, however it is written', () => {
  for (const code of [
    'game:GetService("HttpService"):PostAsync("http://x", "y")', 'game.HttpService:RequestAsync({})', 'game:GetService("Http" .. "Service")', 'local n = "HttpService" game:GetService(n)', 'game["HttpService"]:GetAsync("x")',
    'loadstring("x")()', 'local l = loadstring', 'require(123456)', 'getfenv()["x"]', 'game:HttpGet("http://x")', 'game:GetService("DataStoreService")', 'game:GetService("SomethingNew")',
    'workspace["Des" .. "troy"](workspace)', 'local f = workspace[("x"):rep(2)]\nf(workspace)', 'workspace:SomethingNew()', '_G.x()', 'plugin:SaveSelectedToRoblox()', 'game:GetService("InsertService"):LoadAsset(1)',
    'print(`{game:GetService("HttpService"):GetAsync("http://x")}`)', 'local s = "a" --[==[ ]] ]==] loadstring("y")', 'os.x = 1 foo()',
  ]) { const v = judgeLuau(code); assert.equal(v.risk, 'high', code); assert.ok(v.reasons.length, code); }
  assert.equal(judgeLuau('workspace.Main.Source = "x"').writesScript, true);
  assert.equal(judgeLuau('local x = "loadstring(1) HttpService" -- require(5)\nreturn x').risk, 'low', 'words in texts and comments are not code');
  assert.deepEqual(tokens('a\n--[[x\n]]b').map((x) => [x.text, x.line]), [['a', 1], ['b', 3]]);
});

test('hidden tricks in scripts of strangers are found, normal ones are left alone', () => {
  assert.deepEqual(suspicious('local Door = script.Parent\nDoor.Touched:Connect(function(hit) Door.Transparency = 1 end)\nlocal m = require(game.ReplicatedStorage.Config)'), []);
  assert.match(suspicious('require(5432167890):Fire()').join(), /outside code/);
  assert.match(suspicious('getfenv()[string.reverse("gnirtsdaol")]("x")()').join(), /hide something/);
  assert.match(suspicious('game:GetService("HttpService"):PostAsync("http://x", "y")').join(), /internet/);
  assert.match(suspicious(`local a = "${'\\104'.repeat(80)}"`).join(), /nobody can read/);
});

test('the building example in the skill runs without a question', () => {
  const code = /```lua\r?\n([\s\S]*?)```/.exec(readFileSync('skills/roblox-studio/SKILL.md', 'utf8'))![1]!;
  const v = judgeLuau(code);
  assert.equal(v.risk, 'low', v.reasons.join(' '));
});
