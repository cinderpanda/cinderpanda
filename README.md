# Ember

A personal AI assistant for Windows, powered by Gloss 1. No paid APIs: it uses models on your PC, or the AI websites you already have through relay mode.

## Start it

Double-click **Ember** (the shortcut in this folder). **Setup guide** at the bottom left leads you through each website, local model and tool, with a test that really uses the connection. After changing code, run `npm start`, which rebuilds first.

On a new PC: install Node.js 24 and [Ollama](https://ollama.com), then run

```
ollama pull qwen3.5:4b
npm install
npm run build
powershell -ExecutionPolicy Bypass -File scripts/make-shortcut.ps1
```

## How it works

```
window (src/ui)  <->  main process (src/main)  <->  core process (src/core)
                      browser, clipboard,            Gloss 1, safety guard,
                      notifications                  tools, storage
```

| Part | File |
|---|---|
| Gloss 1, the task loop | `src/core/gloss.ts` |
| Safety guard | `src/core/guard/` (`parse.ts` and `script.ts` judge PowerShell by its parsed commands) |
| The list of permissions and modes | `src/shared/permissions.ts` |
| Ember's browser | `src/main/browser.ts`, `outline.ts` (page to text), `cursor.ts`; its tools in `src/core/tools/browser.ts` |
| Pictures and text recognition | `src/core/images.ts` |
| Setup guides and their tests | `src/ui/settings/Guides.tsx`, `src/core/setup.ts` |
| Model sources | `src/core/providers/` (`types.ts` is the interface to implement) |
| Model list, hardware check, downloads | `src/core/models/` (`catalog.ts` is the list) |
| MCP and Roblox Studio | `src/core/mcp/` (`roblox.ts` holds the rules for each tool) |
| Skills | `skills/<name>/SKILL.md`, your own in `%APPDATA%\Ember\skills` |
| Which tools and skills a chat gets | `src/core/toolbox.ts` |
| Themes, fonts | `src/ui/theme.ts`, `src/ui/fonts.ts` |
| The panda on its swing | `src/ui/Companion.tsx`, `companion-state.ts`, `styles/companion.css` |
| Tools | `src/core/tools/` |
| Prompts, editable without a rebuild | `prompts/` |
| Conversations, steps and history (SQLite) | `src/core/store.ts` |

**One task, one reply.** Every message starts a task. Gloss 1 asks the model, runs the tools it requests, returns the results and repeats. All of it belongs to one assistant message. A task is complete only when the model ended its turn, an answer exists, every tool request has a result and no approval is open. After a crash, actions that had started are marked "result unknown" and never run again by themselves.

**Relay mode.** Ember prepares a message, you paste it into the website and copy the reply. Ember never controls the website. The clipboard is read only while a relay message is waiting, and text without that message's one-time code is ignored. There is no Firefox extension.

**Switching models.** While a task runs, the model menu asks whether you mean *This task, now* or *Next message*. A switch drops the reply being written, lets a running tool finish, and gives the new model the whole conversation with all tool results. A model without tools gets the results as text and is told it has none.

**Models on this PC.** Through Ollama, LM Studio (port 1234) or llama.cpp (port 8080). Ember never lists, downloads or uses Ollama's `:cloud` models, because they cost money.

**Roblox Studio.** Ember starts the MCP server that comes with Studio. Settings, Connections shows each thing that is missing. In Studio the switch is under Assistant, the … menu, Manage MCP Servers, "Enable Studio as MCP server".

**Permissions.** Every tool first says what it is about to do as a list of operations (kind, target, risk). The guard in the core decides about those, never the model. It judges a PowerShell script by the commands in it after parsing, not by searching for words. The button next to the model shows the current mode:

| Mode | What runs by itself |
|---|---|
| Ask every time | Nothing |
| Automatic with safety checks (default) | Looking things up, and work inside folders you added |
| Only what I allow | Only actions set to Allow |

| Risk | What happens |
|---|---|
| Read-only, low | Follows the mode and your setting for that action. Outside your folders it asks |
| Moderate | Asks, unless you set that action to Allow. Can often be allowed for one chat |
| High: deleting, installing, Windows settings, sending forms, code in pages, anything that can't be fully checked | Asks every time |
| Restricted: passwords, keys, your clipboard | Asks every time, with an extra tick |
| Blocked: wiping disks, turning off protection, administrator rights, hidden code, changing Ember itself | Never runs, can't be approved |

The model gets a structured result for a blocked or rejected action (`execution_id`, `status`, `reason`, `risk`, `executed: false`). Every decision is in Settings, Permissions, History. No tool can reach the permission settings. An approved script runs with your own Windows rights, and no check finds every dangerous script, so read the card.

**Ember's browser.** A Chromium panel with a profile of its own, apart from Firefox. Page text is marked as untrusted. Password, code and card fields are blocked, as are AI chat websites and downloads. It does not get past CAPTCHAs. An approval counts only for the site it was given for.

**Pictures.** Models that can see get the picture. Others get the text Windows finds in it, and both the activity and the model are told that it is only text. For websites you paste the picture yourself. Pictures are stored without their metadata and deleted with the chat.

**Clipboard.** Copy buttons for messages (with formatting), code and activity details. Right-click copies a selection. Pasted pictures become attachments, and so does text over 4000 characters. Pasted text keeps its lines and tabs but not its fonts or colours.

Your data is in `%APPDATA%\Ember`.

## Checks

```
npm run check    types
npm test         engine, guard, tools, relay and crash recovery
node test/e2e/app.mjs <folder>    drives the real app and saves screenshots
node test/e2e/panels.mjs <folder>    browser, pictures, clipboard, permissions, setup guides
node test/e2e/roblox.mjs <folder>    the same with a real Studio and a practice place
```

## Phases

1. **Done:** app, Gloss 1, activity panel, local model, relay mode, file and PowerShell tools
2. Background work: tray, long jobs, message editing and regeneration. **Done:** attachments, permission modes, setup guides
3. **Done:** Roblox Studio through MCP, skills, model browser, switching models in a task, themes, fonts, companion. Still open: your own MCP servers
4. **Done:** Ember's browser. Still open: the Firefox extension for sending pages to Ember
5. Summarizing long chats, branching, workflows, optional free APIs
