# Ember

A personal AI assistant for Windows, powered by Gloss 1. It needs no paid API: it uses models on your PC, or the AI websites you already have through relay mode. If you want, you can also add API keys of your own.

## Start it

Double-click **Ember** (the shortcut in this folder). At the first start the red panda helps you choose a model, a language and the looks, and then shows you around. You can see all of it again, whole or in parts, in Settings, General. **Setup guide** at the bottom left leads you through each website, local model and tool, with a test that really uses the connection. After changing code, run `npm start`, which rebuilds first.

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
| Cloud providers and API keys | `src/shared/cloud.ts` (the list), `src/core/cloud/`, `src/main/vault.ts` (encrypted keys), `src/ui/settings/Keys.tsx` |
| Thinking modes | `src/shared/thinking.ts`, `prompts/thinking-modes.md`, `src/ui/ThinkMenu.tsx` |
| First start and tour | `src/ui/Welcome.tsx`, `src/ui/Tour.tsx` |
| Languages | `src/ui/i18n/<language>.json` |
| Covering private details in screenshots | `src/main/survey.ts`; who may see pictures in `src/core/sight.ts` |
| Model list, hardware check, downloads | `src/core/models/` (`catalog.ts` is the list) |
| MCP and Roblox Studio | `src/core/mcp/` (`roblox.ts` holds the rules for each tool) |
| Skills | `skills/<name>/SKILL.md`, your own in `%APPDATA%\Ember\skills`. Yours stay off until you switch them on in Settings, Connections, and go off again when the file changes |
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

**API keys, if you want them.** Settings, API keys. Ember recognizes the provider from the form of the key, or asks when several are possible. It never tries a key at several companies to find out. It tests the key, lists the models, and only then saves it.

| | |
|---|---|
| Built in | OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter, Mistral, Groq, Together AI, xAI, NVIDIA, Hugging Face |
| Anything else | "Another service", with its address. It has to speak the format of OpenAI or Anthropic |
| Where keys are | Encrypted with Windows (DPAPI) in `%APPDATA%\Ember\keys.json`. The window only ever gets the last characters. Known keys are cut out of logs, errors, tool results and chats |
| What that can't do | A program running under your Windows account could ask Windows to decrypt them too |
| Costs | Are between you and the provider. OpenRouter's free models are marked. One task stops at 500,000 tokens unless you change it |

**Thinking modes.** The bars next to the model. Each mode sets the model's own thinking level where it has one, how Ember tells it to work, and how many rounds a task may take.

| Mode | Asks the model for | Rounds at most |
|---|---|---|
| No Think | thinking off, or its lowest level | 15 |
| Simple | low | 20 |
| Medium | medium | 30 |
| High | high | 45 |
| Ultra | extra high, then checks the finished answer once if tools were used at least twice | 70 |
| Max | the highest, with the same check | 120, and 45 minutes. Both can be changed in the menu |

A model without that level gets the nearest one, and the menu says so. Qwen 3.5 in Ollama only knows on and off, so there the modes from Simple up differ in Ember's instructions and limits. Websites in relay mode decide for themselves. What a model thinks is never shown or saved, only how long it took and what it did.

**Languages.** English, Polish, German, French, Spanish, Portuguese, Italian, Dutch, Japanese, Chinese (Simplified), Korean. Ember starts in the language of Windows. The English text is the key, so a missing translation shows in English. `node scripts/texts.mjs` lists what is missing or no longer used. The translations were made by an AI and not checked by native speakers.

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

**Ember's browser.** A Chromium panel with a profile of its own, apart from Firefox. Page text is marked as untrusted. Password, code and card fields are blocked, as are AI chat websites and downloads. It does not get past CAPTCHAs. An approval counts only for the site it was given for. A public page can't reach devices in your home network, not by a link, a redirect or a hidden request, unless you approved that device.

**Screenshots.** Only of pages in Ember's own browser, never of your desktop. When a browser step fails, Ember looks at the page to find out why. Passwords, codes, card numbers, keys, mail addresses and similar details are painted over before anyone sees the picture. On pages like mail, banking or chats, and when a secret field is filled in, it always asks first. A cloud model gets a description written by a model on your PC if you have one that can see. Otherwise Ember asks before it sends a picture. Screenshots are deleted when the task ends, unless you choose "Keep this picture". Finding private details is best effort: what is drawn inside an image or a canvas can't be recognized.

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
node test/e2e/welcome.mjs <folder>    first start, tour, showing it again
node test/e2e/languages.mjs <folder>    all 11 languages: leftover English, cut-off text
node test/e2e/keys.mjs <folder>    API keys and thinking modes, against a stand-in server
node test/e2e/menu.mjs <folder>    the model menu in different window sizes
node test/e2e/browser-safety.mjs [folder]    home network protection, covering private details
node test/e2e/modes.mjs [model ...]    all six modes with real models in Ollama
node test/e2e/model.mjs <folder>    pictures and the browser with a real model
```

## Not tested, or not there yet

- No cloud provider was tested with a real key, only with stand-in servers that speak their formats. What a model can do is partly estimated from its name and corrected when the provider refuses a setting.
- LM Studio, llama.cpp and the websites in relay mode were tested with stand-ins.
- Your own MCP servers can't be added yet. Roblox Studio is the only one.
- Error texts from providers and the words of tool requests stay in English.
- No software is free of security holes. Approved scripts run with your Windows rights, so read the card.

## Phases

1. **Done:** app, Gloss 1, activity panel, local model, relay mode, file and PowerShell tools
2. Background work: tray, long jobs, message editing and regeneration. **Done:** attachments, permission modes, setup guides
3. **Done:** Roblox Studio through MCP, skills, model browser, switching models in a task, themes, fonts, companion. Still open: your own MCP servers
4. **Done:** Ember's browser. Still open: the Firefox extension for sending pages to Ember
5. **Done:** optional API keys, thinking modes, first start and tour, 11 languages, private screenshots. Still open: summarizing long chats, branching, workflows
6. Documents: PDF, Word, Excel, PowerPoint, conversion, text recognition in scans
