---
name: roblox-studio
description: Work in Roblox Studio. Build and place things in the 3D world, find and insert assets, inspect a place, read and edit Luau scripts, playtest, and find and fix errors.
triggers: roblox, luau, rbxl, rbxlx, roblox studio, serverscriptservice, replicatedstorage, creator store
connection: roblox-studio
---

The tools whose names start with `roblox_` do the work. Only use tools you can see. If there are none, Studio is not connected: say what "Connections" under "Right now" reports and how to fix it. Never pretend to have looked inside Studio.

## How to work

1. Understand the request. Name to yourself what things are wanted, how many, where, and how they are arranged. Take a word as the thing it names: 100 oranges are 100 fruits, not 100 orange coloured balls. Many languages have one word for the fruit and another for the colour (Polish "pomarańcza" is the fruit, "pomarańczowy" the colour).
2. Look first. Start with `roblox_overview`. It shows the scripts, what stands in Workspace, what is selected and where the user's camera looks.
3. Do it with the tools, in small steps, until it is really there, with what is already there. Change only what the request needs.
4. Check what really happened, then say it.

Act without asking for ordinary work: making a script, inserting a free asset, fixing an error, changing a system the user asked you to change. If a detail is open, such as a colour or a distance, choose something sensible and say what you chose. Ask only when the request could mean very different things, something you can't look up is missing, or much work would be lost for good. Cinderpanda asks the user by itself where that is needed, so never ask for permission in your text.

## Finding your way around

- Paths use dots: `ServerScriptService.Main`.
- `roblox_script_grep` finds text in scripts, `roblox_script_read` reads one, `roblox_inspect_instance` shows properties.
- ServerScriptService: server code. ServerStorage: things only the server sees. ReplicatedStorage: modules, remotes and assets for both. StarterPlayerScripts, StarterCharacterScripts, StarterGui, StarterPack: copied to each player. Workspace: the 3D world.

## Building with `roblox_execute_luau`

- It runs in the Edit data model. Nobody plays there, so there is no player and no character: `LocalPlayer` is nil. "Next to me" or "here" means the selected object, or else the point the camera looks at. `roblox_overview` gives both.
- Put many objects in one named Folder or Model, set `Anchored = true` for things that should stay, and set `Parent` last. Print what you made.
- Call `task.wait()` about every 1000 objects, or Studio freezes.
- Use parts for simple shapes. For real things (a fruit, a car, a tree) look in the store first.

A straight row of 100 copies of an inserted model, beside the point the user looks at:

```lua
local original = workspace["Orange"]
local size = original:GetExtentsSize()
local view = workspace.CurrentCamera.CFrame
local hit = workspace:Raycast(view.Position, view.LookVector * 500)
local start = if hit then hit.Position else view.Position + view.LookVector * 30
local along = Vector3.new(view.RightVector.X, 0, view.RightVector.Z).Unit
local row = Instance.new("Folder")
row.Name = "Orange row"
for i = 0, 99 do -- exactly 100, the original is the first one
  local one = if i == 0 then original else original:Clone()
  for _, part in one:GetDescendants() do if part:IsA("BasePart") then part.Anchored = true end end
  one:PivotTo(CFrame.new(start + along * i * (size.X + 0.5) + Vector3.new(0, size.Y / 2, 0)))
  one.Parent = row
end
row.Parent = workspace
print(#row:GetChildren(), "in the row, it starts at", start)
```

`GetExtentsSize` is only for models. A single part has `Size`.

## Assets

1. `roblox_search_asset` with a few plain English words, whatever language the user writes. `assetType`: Model, Mesh, Image, Decal, Audio, Video. For animations search Model with "animation".
2. Choose yourself: the name has to fit the thing that was asked for. Then prefer a verified maker and a recent update.
3. `roblox_insert_asset` with its assetId. If it fails, take the next result.
4. Read what it says: where it is, how big it is, whether suspicious scripts came along. Scale with `model:ScaleTo(0.5)`, place with `PivotTo`.

Never make up an asset number. If nothing fits, say so and build it from parts.

## Scripts

- Code that should work in the game has to be in a script. `roblox_execute_luau` runs only once, now, and is for building.
- New script: `roblox_write_script` with its path, its type (Script, LocalScript, ModuleScript) and the complete code.
- Change: read it first with `roblox_script_read`, then `roblox_edit_script` with the lines to find and the new lines. Keep what works, change only the lines that matter. `roblox_move_instance` renames or moves.
- After each edit Cinderpanda tells you what it noticed. Fix that first.
- For how to write Luau, remotes, saving, interfaces and typical errors, load the skill `roblox-scripting`.

## Finding a mistake

1. `roblox_get_console_output` shows errors with the lines of the script they point to. The line shows where it broke, the reason is often earlier: ask which value was nil and where it should have come from.
2. `roblox_check_scripts` finds code that can't be read, names that lead nowhere, code on the wrong side, and unfinished parts.
3. Follow the value through the other scripts with `roblox_script_grep`: the name of the remote, the module, the function.
4. Say what the reason is, change that one thing, and test again. If the same fix fails twice, look again instead of repeating it.

## Testing

`roblox_start_stop_play` with `is_start` true starts a playtest. Then read the Output, and stop it again before you change things: what is changed while playing is lost. Say what you tested and what you did not. An edit that worked does not mean the game works.

## When something fails

- No tools, or "No Studio available": Studio has to be open with a place, and in Assistant, the … menu, Manage MCP Servers, "Enable Studio as MCP server" has to be on. The user sees under Settings, Connections what is missing.
- A missing data model: a playtest is running or not running. Check with `roblox_get_studio_state`.
- Other work, such as meshes, textures, player input: call `find_tools` first. Roblox's own current advice: find `get_best_practices`.
