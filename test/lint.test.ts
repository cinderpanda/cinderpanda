import assert from 'node:assert/strict';
import { test } from 'node:test';
import { around, lint, originals, troubles } from '../src/core/mcp/lint.ts';

const s = (path: string, cls: string, source: string, more = {}) => ({ path, class: cls, source, ...more });
const NAMES = ['Main', 'Remotes', 'BuyItem', 'Door', 'ReplicatedStorage', 'ShopGui'];

test('a script in order is left alone', () => {
  assert.deepEqual(lint([s('ServerScriptService.Main', 'Script', `local RS = game:GetService("ReplicatedStorage")
local buy = RS:WaitForChild("Remotes"):WaitForChild("BuyItem")
buy.OnServerEvent:Connect(function(player, id)
  local h = player.Character and player.Character:FindFirstChild("Humanoid")
  if h then h.Health = 100 end
end)
local f = Instance.new("Folder")
f.Name = "Coins"
workspace:WaitForChild("Coins")
while true do
  if f then task.wait(1) end
end`)], NAMES, ['BuyItem']), []);
});

test('what can\'t work, leads nowhere or was never finished is found, with its line', () => {
  const found = lint([
    s('ServerScriptService.Main', 'Script', 'local p = game.Players.LocalPlayer\nlocal d = workspace:WaitForChild("Dor")\nlocal function pay()\nend\n-- TODO: save the coins\nwhile true do\n  local x = 1\n  if x then print(x) end\nend\nwait(1)'),
    s('StarterGui.ShopGui.Open', 'LocalScript', 'local s = game:GetService("ServerStorage")\ngame.ReplicatedStorage.Remotess:FireClient()\nerror("Not implemented")'),
    s('ServerScriptService.Broken', 'Script', 'local x = = 1', { problem: '[string "Code"]:1: Expected identifier when parsing expression, got \'=\'' }),
    s('ServerScriptService.Client', 'Script', 'print(game.Players.LocalPlayer)', { context: 'Client' }),
  ], NAMES, ['BuyItem']).map((f) => `${f.kind} ${f.path.split('.').at(-1)}:${f.line} ${f.text}`);
  const has = (re: RegExp) => assert.ok(found.some((f) => re.test(f)), `${re} in\n${found.join('\n')}`);
  has(/^error Main:1 .*LocalPlayer/); has(/^missing Main:2 .*"Dor".*Did you mean Door\?/); has(/^unfinished Main:3 .*pay is empty/); has(/^unfinished Main:5 .*TODO/);
  has(/^error Main:6 .*never waits/); has(/^hint Main:10 .*task\.wait/);
  has(/^error Open:1 .*ServerStorage/); has(/^error Open:2 .*FireClient/); has(/^missing Open:2 .*Remotess.*Remotes\?/); has(/^unfinished Open:3/);
  has(/^error Broken:1 .*Expected identifier/); has(/^hint BuyItem:0/);
  assert.ok(!found.some((f) => /Client:/.test(f)), 'a Script that runs on the client may use LocalPlayer');
});

test('errors in the Output window lead back to the script, the line and the calls', () => {
  const t = troubles(`Hello from the server
ServerScriptService.Main:12: attempt to index nil with 'Health'
Stack Begin
Script 'ServerScriptService.Main', Line 12 - function hurt
Script 'ServerScriptService.Main', Line 30
Stack End
Players.Ann.PlayerGui.Shop.Open Button:4: attempt to call a nil value
ServerScriptService.Main:12: attempt to index nil with 'Health'
Music: 3: not an error`);
  assert.deepEqual(t.map((x) => [x.path, x.line, x.times]), [['Players.Ann.PlayerGui.Shop.Open Button', 4, 1], ['ServerScriptService.Main', 12, 2]]);
  assert.deepEqual(t[1]!.calls, ['ServerScriptService.Main:12 in hurt', 'ServerScriptService.Main:30']);
  assert.equal(originals(t[0]!.path)[0], 'StarterGui.Shop.Open Button');
  assert.equal(around('a\nb\nc', 2, 1), '  1  a\n> 2  b\n  3  c');
});

test('an invented event is named, with the one that was probably meant, and own signals are left alone', () => {
  const found = lint([s('ServerScriptService.A', 'Script', 'local P = game:GetService("Players")\nP.PlayerJoined:Connect(print)\nP.PlayerAdded:Connect(print)\nworkspace.Door.Touchd:Connect(print)\nlocal round = {}\nround.Began = signal()\nround.Began:Connect(print)')], NAMES).map((f) => `${f.line} ${f.text}`);
  assert.deepEqual(found, ['2 Roblox has no event called PlayerJoined. Did you mean PlayerAdded?', '4 Roblox has no event called Touchd. Did you mean Touched?']);
});
