---
name: roblox-studio
description: Work in Roblox Studio. Inspect a place, read and edit Luau scripts, playtest, read errors and fix connection problems.
triggers: roblox, luau, rbxl, rbxlx, roblox studio, serverscriptservice, replicatedstorage
connection: roblox-studio
---

This skill is knowledge. The tools whose names start with `roblox_` do the work, and they come from the MCP server Roblox ships with Studio. Only use tools you can see. If there are none, Studio is not connected: say what "Connections" under "Right now" reports and how to fix it. Never pretend to have looked inside Studio.

## How it connects

Ember starts Roblox's own MCP server and Studio joins it. That needs three things:

1. Roblox Studio is installed and up to date. It includes the server.
2. Studio is running with a place open, not just the start page.
3. In Studio, under Assistant, the … menu, Manage MCP Servers, "Enable Studio as MCP server" is on.

The user can see which one is missing in Ember, under Settings, Connections. After fixing it, they can simply ask again.

## Finding your way around a place

- Start with `roblox_search_game_tree` (3 levels deep by default) or, for code, `roblox_script_search` by name and `roblox_script_grep` by content.
- Paths use dots: `game.ServerScriptService.MyScript`.
- Read a script with `roblox_script_read` before you change it. Use `roblox_inspect_instance` for properties.
- Where things belong:
  - ServerScriptService: server code. ServerStorage: things only the server may see.
  - ReplicatedStorage: modules, RemoteEvents and assets that server and clients share.
  - StarterPlayerScripts, StarterCharacterScripts and StarterGui: copied to each player.
  - Workspace: the 3D world.
- Script types: `Script` runs on the server, `LocalScript` on a player's device, `ModuleScript` is loaded with `require`.

## Changing things

- Edit scripts with `roblox_multi_edit`. `old_string` must match exactly, without the line numbers the reader adds. For a new script give `className` and a first edit with an empty `old_string`.
- Change objects and properties with `roblox_execute_luau` in the Edit data model. Keep the code short and print what you changed. Every run needs the user's approval, so put related changes in one script.
- Loops over many objects must call `task.wait()` about every 1000 items, or Studio freezes.
- Meshes, textures, assets, player input and other tools: call `find_tools` first.

## Writing good Luau

- Use `task.wait`, `task.spawn` and `task.delay`, never the old `wait`, `spawn` or `delay`.
- Get services with `game:GetService("Players")`. Use `WaitForChild` in LocalScripts for things that may still be loading.
- Never trust the client. Check everything a RemoteEvent sends on the server: type, range, distance, cooldown, ownership.
- Wrap DataStore calls in `pcall`, and save when a player leaves and in `BindToClose`.
- Disconnect connections you no longer need. Set `Parent` last when creating instances.

## Testing

1. `roblox_start_stop_play` with `is_start` true starts a playtest. During it, use the Server or Client data model. Edit is not available.
2. `roblox_get_console_output` shows prints and errors.
3. Stop the playtest before editing again. Changes made while playing are lost.

Say what you tested and what you did not. Editing a script successfully does not mean the game works.

## When something fails

- "No Studio available" or no tools: see "How it connects".
- "Edit is rejected" or a missing data model: a playtest is running. Check with `roblox_get_studio_state`.
- An edit that does not match: read the script again and copy the text exactly.
- The server stopped: Ember restarts it on the next request. If that keeps happening, ask the user to restart Studio.
