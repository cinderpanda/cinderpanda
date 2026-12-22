---
name: roblox-scripting
description: How to write Luau for Roblox. The language, client and server, remotes, saving, interfaces, tools, animations, physics, and what common errors mean.
triggers: luau, remoteevent, remotefunction, localscript, modulescript, datastore, leaderstats, screengui
---

## Luau in short

```lua
local coins: number = 5                     -- always local
local name = if coins > 3 then "rich" else "poor"
local list = {"a", "b"}                     -- starts at 1, #list is 2
local prices = {Sword = 100, Bow = 80}      -- by name
for i = 1, 10, 2 do print(i) end
for index, value in list do print(index, value) end
table.insert(list, "c")  table.remove(list, 1)
coins += 1
print(`You have {coins} coins`)

local ok, result = pcall(function() return risky() end)
if not ok then warn(result) end
```

Use `continue` and `break` in loops, `~=` for not equal, `..` to join text. Only `nil` and `false` count as false: `0` and `""` are true. Use `task.wait`, `task.spawn`, `task.delay`, never `wait`, `spawn`, `delay`.

A class with a metatable, in a ModuleScript:

```lua
local Pet = {}
Pet.__index = Pet
function Pet.new(name) return setmetatable({name = name, level = 1}, Pet) end
function Pet:levelUp() self.level += 1 end
return Pet   -- a module returns exactly one value
```

Call with a colon (`pet:levelUp()`) to hand over `self`. A module runs once for the server and once for each client, and they don't share values.

## Who runs what

- `Script` in ServerScriptService runs on the server. It decides about health, money, items and saving.
- `LocalScript` in StarterPlayerScripts, StarterGui, StarterPack or StarterCharacterScripts runs on one player's device: input, camera, interface, effects. It does not run in Workspace or ServerScriptService.
- What the server changes, all players see. What a LocalScript changes, only that player sees.
- `Players.LocalPlayer` exists only in LocalScripts. ServerStorage and DataStores exist only on the server.

## Client and server talk

Put a RemoteEvent in ReplicatedStorage. LocalScript:

```lua
local buy = game:GetService("ReplicatedStorage"):WaitForChild("BuyItem")
button.Activated:Connect(function() buy:FireServer("Sword") end)
```

Script on the server. The player comes first, by itself. Never trust the rest: check type, price, distance, cooldown.

```lua
local prices = {Sword = 100}
buy.OnServerEvent:Connect(function(player, item)
  local price = type(item) == "string" and prices[item]
  local coins = player:FindFirstChild("leaderstats") and player.leaderstats:FindFirstChild("Coins")
  if not price or not coins or coins.Value < price then return end
  coins.Value -= price
end)
```

Server to one player: `remote:FireClient(player, data)`, to all: `remote:FireAllClients(data)`, received with `OnClientEvent`. A RemoteFunction gives an answer back. Don't invoke a client from the server, it may never answer.

## Players and characters

```lua
local Players = game:GetService("Players")
local function added(player)
  local stats = Instance.new("Folder")
  stats.Name = "leaderstats"               -- exactly this name
  local coins = Instance.new("IntValue")
  coins.Name = "Coins"
  coins.Parent = stats
  stats.Parent = player
  player.CharacterAdded:Connect(function(character)
    local humanoid = character:WaitForChild("Humanoid")
    humanoid.Died:Connect(function() print(player.Name, "died") end)
  end)
end
Players.PlayerAdded:Connect(added)
for _, player in Players:GetPlayers() do added(player) end
```

A character is new after each respawn, so get it again and don't keep the old one. Touch with a cooldown:

```lua
local busy = {}
part.Touched:Connect(function(hit)
  local player = Players:GetPlayerFromCharacter(hit:FindFirstAncestorOfClass("Model"))
  if not player or busy[player] then return end
  busy[player] = true
  -- do it
  task.delay(1, function() busy[player] = nil end)
end)
```

## Saving

Only on the server, always in `pcall`. Load when a player joins, save in `PlayerRemoving` and in `game:BindToClose`. If loading failed, don't save, or good data is replaced by empty data. Use `UpdateAsync` to change a saved value. In Studio it works only after the user switches on "Enable Studio Access to API Services" in Game Settings, Security.

## Interface

ScreenGui in StarterGui, inside it Frames, TextLabels, TextButtons. `Size = UDim2.fromScale(0.3, 0.1)` fits all screens, `fromOffset` is in pixels. `AnchorPoint = Vector2.new(0.5, 0.5)` with `Position = UDim2.fromScale(0.5, 0.5)` centres. Order with UIListLayout or UIGridLayout. Use `Activated` for buttons, it works with mouse, touch and gamepad. Scripts change the copy in `player.PlayerGui`, not StarterGui.

## Movement, tools, animation, physics

- Move smoothly: `TweenService:Create(part, TweenInfo.new(1), {Position = goal}):Play()`.
- Every frame: `RunService.Heartbeat:Connect(function(dt) ... end)`, and multiply by `dt`.
- A Tool needs a part called Handle, or `RequiresHandle = false`. Use `tool.Activated`.
- Animation: `humanoid:WaitForChild("Animator"):LoadAnimation(animation):Play()`. It plays only if the game's owner owns the animation.
- Unanchored parts fall. Join parts with WeldConstraint. Push with `part:ApplyImpulse(force)`. Look along a line with `workspace:Raycast(from, direction, params)`.

## What errors mean

- `attempt to index nil with 'X'`: what stands before `.X` is nil. It was not found, not loaded yet (`WaitForChild`), or a function returned nothing.
- `attempt to call a nil value`: the function has another name, or is defined further down.
- `X is not a valid member of Y`: wrong name, capital letter or place, or not loaded yet.
- `Infinite yield possible on ...WaitForChild("X")`: X never came. Check the name, and whether the script looks on the right side.
- `Unable to cast value to Object`: something other than an object was handed over, or FireClient without the player.
- `Script timeout: exhausted allowed execution time`: a loop without `task.wait()`.
- `Module code did not return exactly one value`: `return` is missing at the end of the module.
- `Requested module was required recursively`: two modules require each other. Move the common part to a third.
- Nothing happens and no error: the script is in a place where it doesn't run, is switched off, or waits for an event that never fires. Put a `print` at each step.

Disconnect connections you no longer need, and clear tables by player in `PlayerRemoving`.
