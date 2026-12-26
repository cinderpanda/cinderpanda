# How Cinderpanda works

For developers. What the app is and how to install it is in the [README](../README.md).

A personal AI assistant for Windows, powered by Gloss 1. It needs no paid API: it uses models on your PC, or the AI websites you already have through relay mode. If you want, you can also add API keys of your own.

## Start it

Double-click **Cinderpanda** (the shortcut in this folder). At the first start the red panda helps you choose a model, a language and the looks, and then shows you around. You can see all of it again, whole or in parts, in Settings, General. **Setup guide** at the bottom left leads you through each website, local model and tool, with a test that really uses the connection. After changing code, run `npm start`, which rebuilds first. Cinderpanda runs in `Cinderpanda.exe`, a copy of Electron's program that the build makes, so Task Manager calls it Cinderpanda.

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
| Cinderpanda's browser | `src/main/browser.ts`, `outline.ts` (page to text), `cursor.ts`; its tools in `src/core/tools/browser.ts` |
| Pictures and text recognition | `src/core/images.ts`; several in one in `src/shared/sheet.ts` |
| Code workspace | `src/core/workspace.ts`, `src/shared/code.ts` (code in answers), `src/shared/diff.ts`, `src/ui/CodePanel.tsx` |
| How hard a request is | `src/core/gauge.ts` |
| What fits into a request, and limits per minute | `src/core/context.ts`, `src/core/cloud/pace.ts` |
| Setup guides and their tests | `src/ui/settings/Guides.tsx`, `src/core/setup.ts` |
| Model sources | `src/core/providers/` (`types.ts` is the interface to implement) |
| Cloud providers and API keys | `src/shared/cloud.ts` (the list), `src/core/cloud/`, `src/main/vault.ts` (encrypted keys), `src/ui/settings/Keys.tsx` |
| Thinking modes | `src/shared/thinking.ts`, `prompts/thinking-modes.md`, `src/ui/ThinkMenu.tsx` |
| First start and tour | `src/ui/Welcome.tsx`, `src/ui/Tour.tsx` |
| Languages | `src/ui/i18n/<language>.json` |
| Covering private details in screenshots | `src/main/survey.ts`; who may see pictures in `src/core/sight.ts` |
| Documents | Tools in `src/core/tools/documents.ts`, the files themselves in `src/core/docs/`. PDF files are handled in a thread of their own (`pdf-worker.ts`), made in `src/main/print.ts` and shown through `src/core/viewer.ts`. Scans: `src/core/scans.ts` and `ocr.ts`. Attached files: `src/core/attached.ts`. Summaries: `src/core/summary.ts` |
| Model list, hardware check, downloads | `src/core/models/` (`catalog.ts` is the list, `safety.ts` the safety facts, `monitor.ts` the live measurements) |
| What a key may use | `src/core/cloud/access.ts`, `src/ui/Locked.tsx` |
| Task notes and progress checks | `src/core/progress.ts`, `src/core/context.ts` |
| Background jobs and the tray | `src/core/jobs.ts`, `src/ui/Jobs.tsx`, `src/main/background.ts` |
| Versions of a message | `turns` in `src/core/store.ts`, `tellAside` in `src/core/gloss.ts`, `src/ui/Thread.tsx` |
| Memory across chats | `src/core/memory.ts`, `src/ui/settings/Memory.tsx` |
| MCP and Roblox Studio | `src/core/mcp/` (`roblox.ts` holds the rules for each tool) |
| Skills | `skills/<name>/SKILL.md`, your own in `%APPDATA%\Cinderpanda\skills`. Yours stay off until you switch them on in Settings, Connections, and go off again when the file changes. The guide for making them is `src/ui/settings/SkillGuides.tsx`, its example and limits are in `src/shared/skills.ts` |
| Skill marketplace | `src/core/market.ts`, the official list `src/core/verified.ts`, page `src/ui/settings/Market.tsx`, approved skills in `market/`. See below |
| Remote Control | `src/core/remote/` (`judge.ts` holds the rules, `script.ts` the Windows part), cursor and bar in `src/main/remote.ts`, the skill in its own repository, [cinderpanda/remote-control](https://github.com/cinderpanda/remote-control). See below |
| Pawsteps | `src/core/remote/guide.ts` (reads the window through the same Windows part as Remote Control), frame and card in `src/main/guide.ts`, the skill in its own repository, [cinderpanda/pawsteps](https://github.com/cinderpanda/pawsteps) |
| Voice input | `src/core/voice.ts` (download, fingerprints, speech program), `src/ui/ear.ts` (where a sentence begins and ends), `src/ui/talk.ts` (microphone and beeps), its page in `src/ui/settings/VoicePage.tsx` |
| Unverified skills from GitHub | `src/core/community.ts`, page `src/ui/settings/Community.tsx`. See below |
| System prompt | `src/core/prompts.ts`, setting on `src/ui/settings/Models.tsx`. See below |
| Which tools and skills a chat gets | `src/core/toolbox.ts` |
| Sorting, renaming and moving files, with undo | `src/core/tools/organizer.ts`, `src/core/moves.ts` |
| How the PC is doing, what starts with Windows | `src/core/tools/pc.ts` |
| Cinderpanda's name in Windows | `scripts/brand.mjs` makes `Cinderpanda.exe`, `src/main/identity.ts` does the taskbar and shortcuts. Task Manager shows the name of the shortcut in the start menu, not only the one inside the program |
| Themes, fonts | `src/ui/theme.ts`, `src/ui/fonts.ts` |
| The panda on its swing | `src/ui/Companion.tsx`, `companion-state.ts`, `styles/companion.css` |
| Tools | `src/core/tools/` |
| Prompts, editable without a rebuild | `prompts/` |
| Conversations, steps and history (SQLite) | `src/core/store.ts` |

**One task, one reply.** Every message starts a task. Gloss 1 asks the model, runs the tools it requests, returns the results and repeats. All of it belongs to one assistant message. A task is complete only when the model ended its turn, an answer exists, every tool request has a result and no approval is open. After a crash, actions that had started are marked "result unknown" and never run again by themselves.

**Relay mode.** Cinderpanda prepares a message, you paste it into the website and copy the reply. In relay mode Cinderpanda never controls the website. Only the websites you add yourself work differently, see [AI websites](#ai-websites). The clipboard is read only while a relay message is waiting, and text without that message's one-time code is ignored. There is no Firefox extension.

**Switching models.** While a task runs, the model menu asks whether you mean *This task, now* or *Next message*. A switch drops the reply being written, lets a running tool finish, and gives the new model the whole conversation with all tool results. A model without tools gets the results as text and is told it has none.

**The model you see is the model that answers.** A choice belongs to its chat and stays when you look at another one. *Try again* and *Continue* use the model that is shown. The new model is told what it runs on and that earlier answers came from others. If a provider answers with a different model than the one asked for, the activity says so.

**Code workspace.** Code of 15 lines or more doesn't fill the chat. It opens beside it, in the same place as the browser, as a file with a name, colours and line numbers. The chat keeps the explanation and a small card. The model changes single places of a file instead of writing all of it again, and *Changes* shows each line that is different. You can type in it too. A model can't write over your changes before it has read them.

| | |
|---|---|
| Files only in the chat | Saved as you type, in Cinderpanda's own database. They go when the chat is deleted. *Save to this PC* makes a real file |
| Files on this PC | Appear there when Cinderpanda changes them, after the usual approval. Your own changes are saved only with *Save* or Ctrl S, with a copy of the old version, and not if another program changed the file |

**Keeping requests small.** Before each request Cinderpanda works out what fits: the model's window, and the tokens per minute your plan has left when the provider reports them. Older tool results are shortened first, then older messages are replaced by a short record of what was asked and what came out. Nothing is deleted from the chat. If a provider still says a request is too large, Cinderpanda sends a smaller one, never the same again. Models on this PC and small plans get shorter instructions and fewer tools.

**Models on this PC.** Through Ollama, LM Studio (port 1234) or llama.cpp (port 8080). Cinderpanda never lists, downloads or uses Ollama's `:cloud` models, because they cost money.

**API keys, if you want them.** Settings, API keys. Cinderpanda recognizes the provider from the form of the key, or asks when several are possible. It never tries a key at several companies to find out. It tests the key, lists the models, and only then saves it.

| | |
|---|---|
| Built in | OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter, Mistral, Groq, Together AI, xAI, NVIDIA, Hugging Face, Kimi, Qwen |
| Anything else | "Another service", with its address. It has to speak the format of OpenAI or Anthropic |
| Where keys are | Encrypted with Windows (DPAPI) in `%APPDATA%\Cinderpanda\keys.json`. The window only ever gets the last characters. Known keys are cut out of logs, errors, tool results and chats |
| What that can't do | A program running under your Windows account could ask Windows to decrypt them too |
| Costs | Are between you and the provider. OpenRouter's free models are marked. One task stops at 500,000 tokens unless you change it |

**Locked models.** Being on a provider's list does not mean that a key may use the model. So Cinderpanda checks. OpenRouter, DeepSeek, Kimi and Hugging Face have a page about the account, which costs nothing to read. For the others, Cinderpanda sends one tiny message to each model in the menu when a key is added or tested, at most 12, which costs a few tokens. The add-key page says so. A refusal locks the model, with the reason the provider gave: plan, credit, permission, region, used-up allowance, or not offered. A locked model can't be chosen, and the core stops a message to it before anything is sent. *Check it again* asks once more.

The plan (free, paid, Pro, no credit) is shown when the provider reports it or a refusal names it. Google, OpenAI, Anthropic and others don't tell apps which plan a key has. Then it says "Plan not reported" and the locks for each model are what counts.

**Websites and keys.** The websites stay in the model menu. A click uses your key for that company if you have one, and otherwise opens the key page with an explanation. *Without a key: paste and copy by hand* is there too.

**Is a model safe to pick?** Every model shows what Cinderpanda knows: whether chats stay on this PC, who made it, and what was checked and when. All 25 models in the list were looked up in Ollama's library (18 December 2026): real model files, no hidden cloud model. For Qwen 3.5 4B and 9B every connection of Ollama was watched while they answered, and none left this PC. The other 23 were not measured one by one. Cinderpanda also warns about an Ollama version with known security holes, and when Ollama answers other devices in your network.

**Thinking modes.** The button next to the model. *Automatic* is the default: Cinderpanda judges each request by its words, without asking a model. A greeting gets no thinking, a small question little, a big job more, up to High. If it turns out harder, Cinderpanda goes one mode up. Ultra and Max are only yours to choose. Each mode sets the model's own thinking level, how Cinderpanda tells it to work, and how many steps a task may take. Only modes the model really has are shown, with the name its provider uses.

| Mode | Asks the model for | Steps at most |
|---|---|---|
| No Think | thinking off | 8 |
| Simple | low | 14 |
| Medium | medium | 24 |
| High | high | 36 |
| Ultra | extra high, then checks the finished answer once if tools were used at least twice | 60 |
| Max | the highest, with the same check | 120, and 45 minutes |

A step is one answer of the model, often with a tool. The number for each mode can be changed in its menu. Qwen 3.5 in Ollama only knows on and off, so it offers No Think and Medium. Websites and models without a setting decide for themselves, and the menu says that. With No Think, and with models that don't think, the status never says "Thinking".

**Long tasks.** Cinderpanda keeps notes about the task itself: the request, the plan, facts found, and ways that failed. They are not lost when older parts are shortened to fit the model. Every few steps, and after three failures in a row, the model has to look at them and take the simplest way that is left. The same request with the same result is refused after two times. At the limit, the model gives the best answer it has and says what is missing, and *Continue* goes on from there.

**Reasoning.** Off at first, in Settings, General. When it is on, a closed section shows what a model offers about its reasoning: the notes of models on this PC, or the summary made by OpenAI, Anthropic, Google or OpenRouter. It never makes an extra request. Passwords and keys are cut out. While it is off, nothing of it is shown or saved.

**What this PC is doing.** While a model on this PC answers, the top of the chat shows processor, graphics card, memory, graphics memory and tokens per second. A click shows more, and the sums for the chat. NVIDIA cards are read through NVIDIA's own tool, others through Windows. What can't be measured says "Not available". The graphics card is measured as a whole, so other programs count too. The measuring stops 15 seconds after the last answer.

**Memory.** Short facts that last from one chat to the next, in Settings, Memory. They are stored on this PC, apart from the chats. The AI can save one by itself or because you ask ("Remember that..."), list them ("What do you remember about me?") and delete one ("Forget that..."). The rules are in the core: the words must come from what you typed in that chat, never from a page or a file, and a memory is deleted only when your own last message asks for it. A model that only says it saved or forgot something is sent back once to really do it. Keys and passwords are refused, and so is everything on your "never" list. The chat shows each new memory. Only memories that fit your message are used, and only with models on this PC, unless you allow cloud models too. You can read, change and delete them, or switch it off.

**Languages.** English, Polish, German, French, Spanish, Portuguese, Italian, Dutch, Japanese, Chinese (Simplified), Korean. Cinderpanda starts in the language of Windows. The English text is the key, so a missing translation shows in English. `node scripts/texts.mjs` lists what is missing or no longer used. The translations were made by an AI and not checked by native speakers.

**Roblox Studio.** Cinderpanda starts the MCP server that comes with Studio. Settings, Connections shows each thing that is missing. In Studio the switch is under Assistant, the … menu, Manage MCP Servers, "Enable Studio as MCP server".

Cinderpanda adds its own checks around Roblox's tools (`src/core/mcp/workshop.ts`): an overview of the place, a check of all scripts without running them (`lint.ts`), errors from the Output window together with the lines they point to, plain tools to write, change, rename and move scripts, and a copy of each script before it is changed. Assets come only from a real search or after a question, never cost money, and are looked for in the place after inserting. Suspicious scripts in them are switched off.

Luau code is judged like PowerShell (`src/core/guard/luau.ts`). Ordinary building, script changes, free assets from a search and playtests run by themselves in the automatic mode. Deleting asks, and can be allowed for a chat. Code that reaches the internet, saved player data or purchases, or that can't be followed, asks every time. So do uploads and opening or closing a place. The two other modes ask as before.

Settings, Permissions has eleven separate permissions for Studio and shows what the AI may do right now. Code counts for everything it does: with "Delete things" on Never, code that builds and deletes does not run. Allowing something risky for good shows a warning first, and the core refuses to save it without that yes (`accepted` in `savePermissions`). Uploads, live games, opening or closing places and code Cinderpanda can't check can only ask or be off. Permissions that were split keep an earlier "Never" or "Ask every time"; an earlier "Allow" for building no longer covers deleting, inserting, Roblox's AI and saving.

Before a model on this PC ends work in Studio, Cinderpanda shows it the request next to what really changed. That costs one more short reply and keeps small models from stopping halfway.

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
| Blocked: wiping disks, turning off protection, administrator rights, hidden code, changing Cinderpanda itself | Never runs, can't be approved |

The model gets a structured result for a blocked or rejected action (`execution_id`, `status`, `reason`, `risk`, `executed: false`). Every decision is in Settings, Permissions, History. No tool can reach the permission settings. An approved script runs with your own Windows rights, and no check finds every dangerous script, so read the card.

**Cinderpanda's browser.** A Chromium panel with a profile of its own, apart from Firefox. Page text is marked as untrusted. Password, code and card fields are blocked, as are AI chat websites and downloads. It does not get past CAPTCHAs. An approval counts only for the site it was given for. A public page can't reach devices in your home network, not by a link, a redirect or a hidden request, unless you approved that device.

**Screenshots.** Only of pages in Cinderpanda's own browser, never of your desktop. When a browser step fails, Cinderpanda looks at the page to find out why. Passwords, codes, card numbers, keys, mail addresses and similar details are painted over before anyone sees the picture. On pages like mail, banking or chats, and when a secret field is filled in, it always asks first. A cloud model gets a description written by a model on your PC if you have one that can see. Otherwise Cinderpanda asks before it sends a picture. Screenshots are deleted when the task ends, unless you choose "Keep this picture". Finding private details is best effort: what is drawn inside an image or a canvas can't be recognized.

**Pictures.** Models that can see get the picture. Others get the text Windows finds in it, and both the activity and the model are told that it is only text. For websites you paste the picture yourself. Several pictures in one message go out as one numbered picture when everything in them stays readable, four screenshots as two by two. Otherwise they stay separate. The model can look at one alone, or combine picture files on your PC (skill *screenshots*). Pictures are stored without their metadata and deleted with the chat.

**Documents.** Attach PDF, Word, Excel, PowerPoint and CSV files, or name a file on your PC. Cinderpanda reads, creates, changes and converts them, calculates with tables, and shows PDF files beside the chat. In PDF files it can also take out, turn, split and merge pages, mark text, print words and page numbers on pages, and fill forms. Scanned pages are read by the text recognition of Windows. Long documents are summarized part by part, so it is known which pages were read.

Before something is written, the card shows the file, what the change is (for a cell also the old value) and what gets lost, such as pictures when a Word file becomes a PDF. A copy of the old version is kept. Formulas that reach outside the file and files with macros are refused.

**Words that fade in.** While Cinderpanda writes, each new word appears softly. Settings, General switches it off.

**Editing and regenerating.** Point at one of your messages to edit it, or choose **Regenerate answer** under the last answer. It uses the model and thinking mode chosen at the moment, so another model can try the same question. Attachments stay with the message. Nothing is deleted: the arrows (1 / 2) go through the versions, each with all that followed it, and you can go on from any of them. A model only sees the version that is shown. What was already done on this PC is not undone, so the app warns you, and tells the model about it. In relay mode the next message needs a new chat on the website. Code files in the workspace belong to the whole chat, not to one version. The search also finds texts in versions that are not shown at the moment.

**Working in the background.** A model can start a PowerShell script as a background job, for a big download, a build or a small server. The chat goes on meanwhile. The job is shown above the message box with its output and a **Stop** button, and **Go on with the result** hands its end to the model, which otherwise hears of it with your next message. The guard judges such a script like any other, and allowing a script for good doesn't cover running it in the background. At most 3 jobs run at once, each for at most 12 hours.

Closing the window while something runs moves Cinderpanda to the tray, next to the clock, where it goes on. Its menu can stop all work or quit. Settings, General, **In the background** changes that to always or never, and can keep the PC awake while something runs. Quitting ends every job and all it started. Jobs are not started again at the next start, but the chat says that they were cut off. Pictures of pages can't be taken while the window is closed.

**Clipboard.** Copy buttons for messages (with formatting), code and activity details. Right-click copies a selection. Pasted pictures become attachments, and so does text over 4000 characters. Pasted text keeps its lines and tabs but not its fonts or colours.

Your data is in `%APPDATA%\Cinderpanda`.

The app was called Ember until December 2026. At the first start under the new name, `src/main/move.ts` copies everything from `%APPDATA%\Ember`: chats, keys, settings, skills, backups and the logins in the app's browser. Only caches are left out. The copied chats are checked before they count, and the old folder is never changed, so it stays as a backup. No tool may read it. You can delete it yourself once everything is there. The few old names that saved data still contains are in `src/shared/first-name.ts`.

## Installer

```powershell
npm run installer   # makes release/Cinderpanda-Setup.exe and its SHA-256
```

`scripts/installer.mjs` builds the app anew and packs it with electron-builder. It takes only what the app needs to run, and adds the licenses of all parts (`scripts/licenses.mjs`). The installer works for one user without an administrator, closes only a Cinderpanda that runs from its own folder, and leaves `%APPDATA%\Cinderpanda` alone when the app is removed. An installed Cinderpanda and one from the source use the same data, and only one of them can be open. The guard protects the whole folder of the installed program.

The file name has no version in it, so the link `releases/latest/download/Cinderpanda-Setup.exe` always leads to the newest one. It is not signed.

The app tests can run in an installed copy. PowerShell:

```powershell
$env:CINDERPANDA_EXE = "$env:LOCALAPPDATA\Programs\cinderpanda\Cinderpanda.exe"; node test/e2e/app.mjs shots
```

## Terms

At the first start the panda says hello and asks for the language, then come the terms, before everything else (`src/ui/Terms.tsx`): read, tick the box, **Accept Terms**, or **Decline**, which says what that means and leads back or closes the app. After that the introduction (`src/ui/Welcome.tsx`) goes on in the same window, without a second hello. The core (`src/core/terms.ts`) refuses to work before that, not only the window. They can be read again in Settings, General.

The text is in `src/shared/terms.ts`. After changing it, set `updated` to that day, or nobody is asked again, and translate it like every other text. It is a draft and was not checked by a lawyer.

If something still has to be filled in, write it in square brackets. The app and the website highlight it.

The page <https://cinderpanda.github.io/terms> says the same and adds the licenses of the parts. Make it anew after every change of the text or the dependencies, and publish it in the repository `cinderpanda.github.io`:

```
node scripts/site.mjs <folder of that repository>
```

At every start the app also looks for `https://cinderpanda.github.io/terms/terms.json`. If that has a later date, its terms are saved, shown and asked for. Without an internet connection the terms in the app count. `site.mjs` writes the file, which looks like this:

```
{ "updated": "2027-01-15", "sections": [ { "title": "Skills", "text": ["First paragraph.", "Second paragraph."] } ] }
```

It always needs all sections, not only the changed ones. Only plain text is shown, no HTML. A paragraph that is the same as in the app appears in the user's language, a new one in English until the app has a translation. A date more than a day ahead, a redirect, more than 200 KB or anything in another form is ignored.

## System prompt

Settings, Models decides what a model is told before the chat. It counts from the next message:

- **Persona + Skills** (default): `prompts/`, the thinking mode, the user's own instructions, memory, facts about this PC and the skills.
- **Skills Only**: the skills that are switched on, the list of skills that can be loaded, and short notes a skill or a missing tool needs. No persona, own instructions or memory.
- **No Prompt**: no system message at all, so a model in Ollama falls back to the one it was made with, if any. No skills either, and with them the browser and Roblox Studio. The tools for files and PowerShell stay.

The guard never reads any of this, so permissions and approvals are the same with every choice. Two things are always sent, because a task can't work without them: the rules for tools and reply codes to a website, and Cinderpanda's short automatic notes during a task, for example after a cut off answer. A website chat that is already open keeps what it was given at its start.

## Skill marketplace

`market/verified.json` is the official list: verified publishers, and approved skills with a SHA-256 of every file. The app (`src/core/verified.ts`) loads it from the `main` branch of `github.com/cinderpanda/cinderpanda` at the start, every six hours and when the marketplace opens, once the terms are accepted. Each skill lies in a repository of its publisher (`source`: repository and one exact commit). Its texts and icon are loaded from there in advance, because the list shows them. The preview follows when its page is opened. **Install** downloads all files of that version again, with a progress bar, and needs the internet (`download` in `src/core/verified.ts`). Every file counts only if it matches. `sizes` in the list is only for the display. A repository of anyone else is refused. Until its files are loaded, a skill is counted as "Not loaded yet". The list that comes with the app counts offline, or if its `updated` date is later. A broken list is ignored.

A skill counts only while its publisher is in the list too. When a skill leaves the list, the app switches an installed one off, says why and deletes nothing. A new version is offered as an update, never installed by itself. Changes in your working copy show in your own app only until it has loaded the list from GitHub, so push them. Never rename the GitHub account: someone else could take the old name, and with it the list.

If a file differs from the one that was approved, the skill is not listed. Installing puts the files into `skills` in the profile and leaves the skill off. Removed and replaced versions go to `backups/skills` in the profile.

Approving a skill is work for a person. Look at the repository first, add its publisher once, then the skill, and push. For an update: raise `version` in SKILL.md, push, make a tag such as `v1.2.0`, and approve the link to that tag. Everyone who has the skill then sees *Update*:

```
node scripts/approve-skill.mjs https://github.com/name/skill/tree/v1.0.0    checks the files and shows all of the text
node scripts/approve-skill.mjs <the same link> --approve ["review note"]   lists it, or a new version of it
node scripts/approve-skill.mjs --remove <name>                      takes it off the list
node scripts/approve-skill.mjs --publisher <id> --name <shown name> --github <account>   adds a verified publisher. The name has to be the author in SKILL.md
```

The check only says that the files are complete and well formed, never that a skill is safe. A changed skill needs a new version number. SKILL.md can also have a `title` (the name with spaces and capitals) and a `category` (the list is in `src/shared/skills.ts`).

**Unverified skills** come from a GitHub link the user gives, and have their own page in the marketplace. Everything from there is untrusted, and each step is separate:

1. **Load and check.** Only after the accepted warning. Cinderpanda asks `api.github.com` for the newest version and takes at most six files of exactly that version from `raw.githubusercontent.com`: SKILL.md, README.md, LICENSE, icon.png and one preview picture. It follows no redirects, compares each file with GitHub's own fingerprint, and writes nothing.
2. **Install.** Only after a second accepted warning. Copies exactly the files that were shown.
3. **Use.** Off until the user switches it on, like every skill of their own. The guard decides about each action as always.

The core refuses the first two steps without the user's word, whatever the window does. A listing is gone when Cinderpanda closes. An installed skill keeps its warning for good, and can't take the name of a built-in or a reviewed one. It also can't name Cinderpanda or a verified publisher with another GitHub account as its author or bring the tools of Remote Control.

## Extensions

An extension is a program that gives the AI new tools. [EXTENSIONS.md](EXTENSIONS.md) says how to make one. `verified.json` has a list `extensions` beside `skills`, with the same entries and the same rules for repositories and fingerprints. `scripts/approve-skill.mjs` handles both: a folder with an `extension.json` is an extension.

- **Only from the list.** There is no way to install one from a link. The core (`src/core/extensions.ts`) refuses to switch one on without the accepted warning.
- **Only unchanged.** Before each use, all files are compared with the reviewed ones. If one differs or was added, it does not start. One that left the list is switched off at once and never starts again.
- **Only what was reviewed reaches the model.** Names, descriptions and arguments of the tools come from `extension.json`, never from the running program. Its answers are marked as information, not instructions.
- **The guard before every use.** `extension.look` and `extension.act` are permissions like the others. Tools that change something ask. Tools that only look run by themselves, but ask once in each chat if the extension uses the internet.
- **Limits** (`src/core/extension-limits.ts`). It runs as a process of its own with Node's permission model, and a script before it closes the internet except for its sites. This is no wall against a program made to break out, so the review counts.

## Remote Control

A verified skill with [a repository of its own](https://github.com/cinderpanda/remote-control). It holds only the text for the AI, an icon and a preview. The code that moves the mouse and checks each step is part of the app, because a skill can't contain a program. A new way of clicking therefore needs a new app, better instructions only a new skill. Switching it on shows a warning, and the core refuses without it. It brings two tools: `look_at_pc` reads windows through Windows' own description of them (UI Automation), `control_pc` takes a whole plan of up to 25 steps.

- **One yes per plan.** The approval card lists every step in full. "Don't ask again in this conversation" and the permission "Control windows, mouse and keyboard" let ordinary plans run by themselves. Risky steps always ask: buttons such as Delete, Send or Install, Windows settings, password managers, Enter in chat programs, typing where it can start programs, and closing a window the AI has not worked in.
- **Checked before you are asked.** The names in a plan are looked up in the real window first. A wrong name, a missing choice or a field left empty goes back to the model, so you only see plans that fit. This reads the window only if your permissions let the model look without asking, and never in a password manager.
- **Judged twice.** Each step is judged when the plan is made, and again right before it runs, with the real window and button. If that is riskier than what was approved, the plan stops there. A click or a key goes through only if the right window is really in front and under the cursor.
- **Never:** Cinderpanda's own window, password fields, typing in terminals, clicking in Windows Security, windows that run as administrator.
- **Seen and stopped.** A cursor with the model's name shows where it works. The bar's Stop button and Ctrl+Alt+Esc end it at once. If the cursor can't be shown, nothing is done.

## Pawsteps

The AI reads the window the user was just in and says in the chat what to do next. It never clicks. `guide.ts` has two tools:

- `look_at_window` turns the window into a short text: names by kind, what lies on top first, no passwords. If a window tells Windows nothing, as Firefox with `accessibility.force_disabled` or many games do, `screen.ts` takes a picture of that window only, Windows' text recognition reads it on the PC (about 1 s), and the picture is deleted. The model gets the words, never the picture. Symbols without words stay unseen.
- `show_next_step` puts a frame around one button and waits on the PC, without the model, until the user clicked it, filled in the field, pressed Next, or a menu or dialog opened. Then the model gets only what changed.

The chat comes first. The core allows one step on the screen for each question, unless the model says that the user asked to be shown every step. From the user's own words (`SHOW`) it also tells the model after each look whether to answer or to point, and refuses the first try to point if they didn't ask for it. Steps the user does don't count for the limits of a task.

Before the user said yes, the model gets to know the names of open programs at most: no titles and nothing from a window. Password managers and windows that run as administrator are refused. The permission is `guide.see`, and it asks once in each chat. Only verified skills and the user's own can use the connection `pawsteps`.

## Experimental features

They are in every copy of the app and off until the user joins under **Settings, Experimental**. The setting is `experimental`. The core reads it once at the start (`src/core/core.ts`), and only then adds the parts that belong to them, so switching restarts the app (`cinderpanda:experimental` in `src/main/main.ts`). While it is off, their calls are refused and the window shows nothing of them. What was set up stays in the data folder. The list and the warnings are in `src/ui/settings/Experimental.tsx`. Nothing is downloaded or sent when someone joins.

So far there is one: AI websites.

## AI websites

This is an experimental feature, see above.

**Websites** in the sidebar holds as many AI websites as you like. Each one is a model in the model menu and is used through its page. There is no API and no key. Cinderpanda opens the address inside the app, writes your message into the message box, presses send and reads the answer from the page. Who runs a website and which model answers there is not known, so the app doesn't say. There is no entry at the start.

| Part | File |
|---|---|
| What a website consists of, limits, statuses, texts of the picker | `src/shared/website.ts` |
| Adding, saving, duplicating, deleting | `src/core/sites.ts` |
| The model: conversations, waiting for a sign-in, tools, next steps, errors | `src/core/providers/website.ts` |
| The pages, one profile each | `src/main/sites.ts` |
| What runs inside a page: finding, checking, trying, writing, reading | `src/main/website-page.ts` |
| Choosing a part on the page | `src/main/website-picker.ts` |
| Overview, workspace, logo editor, the switches in the message box | `src/ui/sites/` |

**Set one up.**

1. Choose *Add website*: the plus next to *Websites* in the sidebar, or the button at the bottom of the model menu. Enter the address, any name you like and, if you want, a logo. The address is opened exactly as you typed it. The pencil changes the name at any time.
2. Sign in on its page if it asks for that.
3. Look at *Parts of the page*. What Cinderpanda recognizes by itself is marked *Valid*. For anything else press *Choose* and click the part on the page. Only the message box and Send are needed.
4. Press *Try it* where you are not sure. Trying never sends a message.
5. Choose *Save configuration*, then *Use in chat*.

**Sessions.** Every website has a Chromium profile of its own (`persist:cinderpanda-site-<id>`), also when two have the same address. Cookies, storage and sign-ins are never shared. A duplicate gets the settings and the logo, and an empty profile. Cookies that would end with the browser session get an end date 90 days ahead in the same profile, so a sign-in survives a restart of the app. What a website keeps only in `sessionStorage` is gone after a restart, as in any browser. *Sign out* and *Clear session* work on one website only.

**Signing in.** Cinderpanda looks for a password or code field, a check for robots, a sign-in page and the message box. If you are needed, the task waits, the page is shown and a card says what to do. As soon as the message box can be used, the task goes on by itself. This also works when a sign-in runs out in the middle. Cinderpanda never reads or fills in a password or a code, and never gets around a check.

**Parts of the page.** A chosen part is remembered in several ways. Names the website gave it, its role and its label come first, style names and its place on the page last. Everything is checked again whenever the page changes.

| Status | Meaning |
|---|---|
| Valid | found once, and of the right kind |
| Invalid | the wrong kind, or something else is in its place |
| Not found | no longer on this page |
| Needs configuration | not chosen, or several parts fit |
| Temporarily unavailable | there, but hidden, covered, switched off or still loading, or the page is closed |

**Thinking and Search** are two switches in the message box of a chat with a website. A click presses the website's own switch on its page, and pressing it there changes the one in the chat. If the page is busy or closed, or the switch is not there yet, the wish is kept and set before the next message, as soon as the switch can be used. Some websites show it only after the first message. Cinderpanda recognizes a switch by itself only if its label fits and the page says whether it is on or off. Otherwise choose it under *Parts of the page*. For a switch inside a menu, make an action of your own.

**The website's thinking** is shown above the answer under *Its thinking on the website*, always in full as far as the page shows it, and is left out of the answer. Cinderpanda recognizes it by a line such as "Thought for 5 seconds" that opens and closes a part, or by the name the website gave that part. What is folded up is opened once at the end to read it, then folded up again. If it is not recognized, enter its CSS selector under *How answers are read*. What it searched and opened in between, such as "Found 26 web pages" and the links under it, is shown there too. Thinking that a website opens in a panel at the side is not read.

**Your own actions** are for everything else on the page, such as a reasoning level. An action is a button or a dropdown in the message box of the chat, and each choice of a dropdown has steps of its own, up to 12. *Record* notes down what you click, switch, write or choose on the page, also across pages. Passwords, codes and the message box are left out. *Read the choices from the page* fills a dropdown after one click on the website's own. For a list inside a menu, *Show one choice on the page* records the way to one choice and adds the ones beside it. A menu that opens only when the mouse is over it becomes a step *Point at it*, which is done with a real mouse move inside the page. A button can also run at the start of a chat or before every message. Each step waits until its part is there. A choice counts as taken only after all steps worked. An action whose name sounds like deleting, paying or publishing only runs when you press it yourself, after a question.

**Switching functions off.** Everything except the message box and Send can be switched off, own actions too (`Site.off`, `CustomAction.off`). It is then neither in the chat nor done on the page, but what was chosen for it stays. The button that stops an answer still counts as a sign that one is being written.

**Configuration file.** *Save as a file* writes everything `CARRIED` lists in `src/shared/website.ts`, with the name, address and logo, into a .json file. Loaded into a website it becomes a draft there and keeps that website's own name, address and logo. Loaded under *Add website* it becomes a new one. The sign-in, the chats, the agreement to terms and the permission to use tools are never in it, and what is read from a file goes through `cleanSite` like everything else.

**The address of a chat** may change at any time: when something is written, when it is sent, or after the answer. Cinderpanda recognizes the chat by its last message or answer on the page and keeps the newest address. The address of one single chat works as the website's address too. New chats then begin at the part before it.

**Stopping.** The button that stops an answer is learned while an answer is written: it is new at the message box and goes away afterwards. *Find it for me* does the same with a short message in a new chat, which uses one message of the account.

**When something fails**, the message says which step it was, what the page itself says, and what usually helps. The advice is in `FIXES` in `src/shared/website.ts`.

**Tools** are off at first. When you switch them on for a website, its AI can ask for the same tools as other models, in its messages (`prompts/provider-website.md`). Your permissions decide about each one. Results, Cinderpanda's instructions and the memory you allow then go to that website.

**What a page may do.** It gets no permissions such as camera, microphone or location, and downloads are blocked. Cinderpanda reads and uses it only while it shows the address you entered or a part of the same domain. Elsewhere, such as on a separate sign-in page, it only waits. Without tools the website gets your messages and attachments, but not the persona, your instructions or the memory. The stop button in the chat and *Close session* both stop it at once. For websites of companies known to limit automated use, a note about their terms has to be confirmed first.

**Next steps.** The website's AI can end an answer with a marker. A marker counts on a line of its own or at the very end, not inside a sentence or a block of code, and it is never shown.

| Marker | What Cinderpanda does |
|---|---|
| `<AGENT_CONTINUE>` | sends "Continue with the next step" and waits for the next answer |
| `<AGENT_COMPLETE>` | stops, the task is done |
| `<AGENT_WAITING>` | stops and waits for your next message |
| `<AGENT_ERROR>` | stops and says that the website's AI reported an error |
| none | stops, like a normal answer |

A short note in the first message of a chat explains the markers to the website's AI. You can switch it off for each website. It stops by itself at the limit of further steps (10 at first) and when an answer repeats.

**Nothing is sent twice.** A message is saved as pending before the click. After a stop, a closed page or a crash, Cinderpanda first looks whether it is already on the page. Each chat keeps the address of its chat on the website, and *New chat* is used only for a new one. If the old chat is gone, a new one starts with the conversation so far, and the activity says so.

**Reading answers.** The answer is the text that appears below your message. A send button that looks different, or a stop button, shows that it is still being written. Without such a sign, an answer counts as finished after a while without changes. If this goes wrong on a website, enter CSS selectors under *How answers are read*, for example to leave out a note above an answer.

**While Cinderpanda is minimized** a page would have no size, and most of its text would count as hidden. A page that is opened or resized then waits in a window nobody sees and moves back afterwards.

**What can't be chosen:** parts inside a frame of another website, and parts that a page hides from every script (closed shadow roots).

**Try it on a real website.** Send a short message, then a second one that refers to the first. Ask for a list and a block of code. Stop a long answer. Attach a small picture. Close the page during an answer. Start a second chat and go back to the first.

## Voice input

It is listed under Extensions, but it is a part of the app: an extension runs apart from Cinderpanda and must never reach the microphone. Nothing of it comes with the app. The user picks one of three Whisper models on its page, and then whisper.cpp and that model are downloaded and compared with the fingerprints in `PARTS`. Each file of the program and the model is compared again the first time it is used after a start.

The main process allows the microphone only for Cinderpanda's own page, only while voice input is switched on, and never together with the camera. No tool, skill or extension leads there.

`Ear` finds sentences by loudness. The sound goes to `whisper-cli` through its standard input, so it never touches the disk. Telling the language takes about 3 seconds, whatever the length, so it starts while the user still speaks. Writing gets only as much time (`-ac`) as was spoken, or each sentence would cost as much as 30 seconds of speech.

While a task runs, the microphone is paused and two beeps say that the AI is thinking. There are none while a step waits for the user. Spoken words never approve anything.

## Checks

`node scripts/screens.mjs [model]` takes the pictures for the README in an empty profile.

```
npm run check    types
npm test         engine, guard, tools, relay and crash recovery
node test/e2e/app.mjs <folder>    drives the real app and saves screenshots
node test/e2e/panels.mjs <folder>    browser, pictures, clipboard, permissions, setup guides
node test/e2e/rights.mjs <folder>    Roblox Studio permissions and their warning, without Studio
node test/e2e/roblox.mjs <folder>    the same with a real Studio and a practice place
node test/e2e/identity.mjs [folder]    the name in Task Manager, and that keys and shortcuts survive it
node test/e2e/move.mjs [folder]    the first start under the new name, with data from the old one
node test/e2e/terms.mjs <folder>    the terms: first start, all languages, newer ones from a stand-in website
node test/e2e/background.mjs <folder>  background jobs, the tray, quitting while something runs
node test/e2e/remote.mjs <folder>    Remote Control on the real screen, in a harmless window of its own. Leave mouse and keyboard alone meanwhile
node test/e2e/pawsteps.mjs <folder>  Pawsteps on the real screen, in the same harmless window. Leave mouse and keyboard alone meanwhile
node test/e2e/voice.mjs <folder> <downloads>    Voice input with the real speech program and a recording as the microphone. The file says what has to be in the second folder
node test/e2e/remote-tasks.mjs <model> [numbers]    19 tasks from easy to hard for a real model from Ollama, in a practice program and the calculator. 20 to 22 are Notepad, Paint and Discord. 23 with "--to=Name of a bot" really sends a message, and only there. It rejects every plan for another window. Leave mouse and keyboard alone meanwhile
node test/e2e/remote-places.mjs    whether the cursor of Remote Control points at the real place, also in old programs on a scaled screen
node test/e2e/versions.mjs <folder>    editing a message, regenerating, going through versions
node test/e2e/welcome.mjs <folder>    first start, choosing a theme, tour, showing it again
node test/e2e/languages.mjs <folder>    all 11 languages: leftover English, cut-off text
node test/e2e/keys.mjs <folder>    API keys and thinking modes, against a stand-in server
node test/e2e/menu.mjs <folder>    the model menu in different window sizes
node test/e2e/website.mjs <folder> <part>    AI websites, against a made-up one on this PC. The parts are chat, thinking, layouts, moving, actions, hover, minimized, markers, trouble, several, signin, setup, file, experimental and languages, and can run at the same time. For languages, add a list such as pl,de to try only those
node test/e2e/workspace.mjs <folder>    code workspace, switching, combined pictures, fading words, the panda in many sizes
node test/e2e/documents.mjs <folder>    documents and PDF files; add a model name to use a real one
node test/e2e/attach.mjs <folder> [model]    attached documents
node test/e2e/summary.mjs <folder> [model]    summary of 60 pages with facts far apart
node test/e2e/skill-guide.mjs <folder>    follows the guide for own skills, both pages in all languages
node test/e2e/market.mjs <folder>    the marketplace: look, install, switch on, repair, remove, all languages
node test/e2e/extensions.mjs <folder>    extensions: install, warning, use in a chat, change, taken off the list, all languages
node test/e2e/verified.mjs <folder>    the official list arrives from a stand-in for GitHub
node test/e2e/community.mjs <folder>    unverified skills, with a stand-in for GitHub
node test/e2e/prompt.mjs <folder>       the system prompt setting, in all languages
node test/e2e/skills.mjs <folder>    file organizer, PC helper, research
node test/e2e/real-code.mjs <folder> [model] [second]    writes and changes a script with real models in Ollama
node test/e2e/browser-safety.mjs [folder]    home network protection, covering private details
node test/e2e/control.mjs <folder> [model]    locks, levels, websites, memory, live measurements
node test/e2e/route.mjs <model> <folder> "<question>" "<right answer>" [modes]    steps and time a search task takes
node test/e2e/modes.mjs [model ...]    the modes real models in Ollama offer
node test/e2e/model.mjs <folder>    pictures and the browser with a real model
```

## Not tested, or not there yet

- No cloud provider was tested with a real key, only with stand-in servers that speak their formats. What a model can do is partly estimated from its name and corrected when the provider refuses a setting.
- For the same reason, locks, plans and levels of cloud models were tested only with stand-ins that answer the way the providers document it.
- Limits per minute and requests that are too large were tested only with stand-ins too, not with a real Groq key.
- The judgement of how hard a request is goes by words and can be wrong. Choose a mode yourself when it is.
- The live measurements were tested on one PC with an NVIDIA card. The way for AMD and Intel cards was not tested on such a card.
- LM Studio, llama.cpp and the websites in relay mode were tested with stand-ins.
- AI websites were tried only with a made-up website, with its own sign-in, code page and expired sign-ins. No real one was opened. Signing in is recognized by common words and fields, so on some websites it may be noticed late or not at all.
- Documents were tested with files that Microsoft Office made from its own templates, manuals and license texts in English, Polish and Chinese, and a large CSV file. Word, Excel and PowerPoint opened all 24 results. Adobe Reader and LibreOffice were not tried.
- Scans were only made-up ones, not photos of paper. Text recognition makes mistakes, can't read handwriting, and knows only the languages installed in Windows. Cinderpanda says so when a page gives only nonsense.
- A PDF made from another document has its text, lists and tables, not its pictures or exact look. The text inside an existing PDF can't be rewritten. Cinderpanda doesn't sign PDF files and doesn't calculate form fields.
- A model can still name a wrong page or leave something out of a summary. With qwen3.5:9b one page of eight was wrong. Check what matters.
- The new Roblox Studio work was tried with a stand-in for Studio and qwen3.5:9b ("lay 100 oranges next to me" in Polish worked five times out of five) and qwen3.5:4b once. In a real Studio only looking, searching the store and running harmless code was tried. Inserting, changing scripts, moving objects and playtests there were not.
- The check of store scripts finds common tricks, not all of them. Look at what you insert before you publish.
- A small model can still write a script that runs but does the wrong thing. Only a playtest shows that.
- Remote Control was tried on one PC with one screen at 125%, in two test windows, the Windows calculator, Notepad, Paint and Discord (one task each, and one message to a bot in Discord), with qwen3.5:9b (23 tasks) and qwen3.5:4b (8 of them). The models still make mistakes: about one task in four went wrong in the long run before the last fixes, mostly because the model planned something else than was asked. Not tried: several screens, other everyday programs, cloud models. It can't see pictures, so it can't use games and programs that don't describe their buttons to Windows.
- Pawsteps was tried on one PC with one screen at 125%, in a test window, Paint, the Windows calculator and a Firefox that tells Windows nothing, not in a game, with qwen3.5:9b and a robot as the user. Small models still name things now and then that they have not seen.
- Voice input was tried with the medium model, on one PC, with computer voices in English and Polish. The smaller and the larger model, a real microphone and a noisy room are untested.
- The words that make a button risky are a list in several languages. A dangerous button with an unusual name asks only as part of the normal plan. The rule about editors and chat programs goes by the names of known programs.
- Remote Control and Pawsteps are listed as verified, but their texts were written and tried by an AI. No person has read them all yet, so the app only says that they are on the official list.
- The list of verified skills is protected by the GitHub account of its owner and by nothing else. It is not signed. Whoever gets into that account can change it, so use two-factor sign-in.
- The guide says that illegal skills and their authors are banned. That is a rule so far, not a function: a skill or publisher taken off the official list is no longer verified, and installed copies are switched off. There is no list of banned skills or authors, so an unverified skill from GitHub can't be stopped.
- Skills can't be submitted yet. The guide page about submission and review describes a plan. Whether it will run through GitHub or a website is not decided.
- Your own MCP servers can't be added yet. Roblox Studio is the only one.
- Error texts from providers and the words of tool requests stay in English.
- No software is free of security holes. Approved scripts run with your Windows rights, so read the card.

## Phases

1. **Done:** app, Gloss 1, activity panel, local model, relay mode, file and PowerShell tools
2. **Done:** tray, background jobs, message editing and regeneration, attachments, permission modes, setup guides
3. **Done:** Roblox Studio through MCP, skills (browser, research, documents, file organizer, PC helper, screenshots, Roblox), model browser, switching models in a task, themes, fonts, companion. Still open: your own MCP servers
4. **Done:** Cinderpanda's browser. Still open: the Firefox extension for sending pages to Cinderpanda
5. **Done:** optional API keys, thinking modes, first start and tour, 11 languages, private screenshots. Still open: branching (a new chat from any point; versions inside a chat are done), workflows
6. **Done:** documents, text recognition for scans, attachments, long summaries, file organizer, PC helper, research

## Working on Cinderpanda

- Security comes before every feature. The guard in the core decides, never the model, and no page, file or model can change permissions. What a document says is untrusted data.
- Chats, keys, settings and models are never lost. Nothing is deleted or overwritten without permission and a backup.
- Windows programs start only through `src/core/windows.ts`, with full paths. A test checks it.
- Cinderpanda's own texts are simple English without em dashes. New text in the window: `t('English text')`. Text from the core: also a line in `src/ui/i18n/core-texts.txt`, one sentence per line, `{0}` for blanks. Then `node scripts/texts.mjs`, and add it to all 10 language files. `npm test` checks that.
- TypeScript with `erasableSyntaxOnly`: no parameter properties, and imports end in `.ts`.
- App tests use a throwaway `CINDERPANDA_PROFILE`, never your data. Don't run `panels.mjs` next to other heavy work.
- A document tool works out the whole change first (`draft` in `documents.ts`), then asks, then saves through `src/core/tools/save.ts`. What the person should know goes into `notes` or `facts`, so it is on the card in their language.
- Open: 1 of 33 runs of the tool task in `test/e2e/modes.mjs` (qwen3.5:4b) ended as FAILED, cause unknown. The test prints the error.
