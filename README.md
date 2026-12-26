<div align="center">

<img src="assets/logo.svg" width="112" alt="Cinderpanda logo">

# Cinderpanda

**A personal AI assistant for Windows. It runs on your own PC, and asks before it acts.**

[What it can do](#what-it-can-do) · [Install](#install) · [Verified skills](#verified-skills) · [Safety](#safety) · [What's new](CHANGELOG.md) · [For developers](docs/DEVELOPMENT.md)

<img src="docs/screens/chat.png" width="860" alt="A chat in Cinderpanda">

</div>

Cinderpanda is a desktop app that works with AI models on your own PC through [Ollama](https://ollama.com). You need no account and no paid API. If you like, you can add your own API keys or use AI websites you already have.

It does more than chat. It reads and writes documents, sorts files, runs scripts, browses the web and can even use other programs for you. Rules in the app decide what may run. The AI model never does.

> **Early version.** Cinderpanda is a personal project made with a lot of help from AI. It works on the PC it was made on, but it has not been tested on many others. What is untested is listed [openly](docs/DEVELOPMENT.md#not-tested-or-not-there-yet).

## What it can do

### Remote Control

The AI uses programs on your PC: it opens them, clicks, types and arranges windows. You see the whole plan first and approve it once. While it works, a cursor with the name of the AI shows where it is, and Ctrl+Alt+Esc stops it at once. Risky steps, such as sending or deleting, always ask. It is a free skill you install in the marketplace, from [its own repository](https://github.com/cinderpanda/remote-control).

<img src="docs/screens/remote-plan.png" width="760" alt="A plan for Remote Control, waiting for approval">

### Voice input

Talk instead of typing. Install it in the marketplace under Extensions, where you choose a smaller or a larger speech model. Your voice becomes text on your PC and is never saved. While the AI thinks, two quiet beeps tell you that it heard you. The microphone stays off until you switch it on, and you always see when it listens.

### Code beside the chat

Longer code opens in its own place with files, colours and line numbers. The model changes single places instead of writing everything again, and you see each changed line.

<img src="docs/screens/code.png" width="760" alt="The code workspace beside a chat">

### Permissions you understand

Every kind of action has its own setting: runs by itself, asks first, or never. A history shows every decision.

<img src="docs/screens/permissions.png" width="760" alt="The permissions page">

### Looks you can change

Ready-made themes, your own colours and over thirty fonts.

<img src="docs/screens/themes.png" width="760" alt="The theme page">

### And more

| | |
|---|---|
| **Models** | Ollama, LM Studio and llama.cpp on your PC. Optional API keys for 13 providers, encrypted by Windows. You can switch the model in the middle of a task |
| **Documents** | Reads, creates and changes PDF, Word, Excel, PowerPoint and CSV files. Reads scans with the text recognition of Windows |
| **Files** | Sorts, renames and moves files, with undo |
| **Browser** | A browser of its own inside the app, apart from yours |
| **Roblox Studio** | Builds and scripts through the connection that comes with Studio |
| **Background jobs** | Long downloads and builds go on while you chat, also from the tray |
| **Memory** | Remembers what you tell it, by itself or when you ask, and forgets it when you ask. Stored on your PC |
| **Experimental** | Features that are not finished, for beta testers. Off until you switch them on under Settings, Experimental. So far: chatting with the AI of a website you add yourself. They can fail or lose data, and you use them at your own risk |
| **Languages** | English, Polish, German, French, Spanish, Portuguese, Italian, Dutch, Japanese, Chinese and Korean |

## Install

1. Download [**Cinderpanda-Setup.exe**](https://github.com/cinderpanda/cinderpanda/releases/latest/download/Cinderpanda-Setup.exe) (Windows 10 or 11, 64 bit) and open it. It installs for you only and needs no administrator.
2. Windows may show a blue warning, because the installer is not signed: a certificate costs money. **More info**, then **Run anyway** starts it. To check the file first, compare its SHA-256 with the one on the [release page](https://github.com/cinderpanda/cinderpanda/releases/latest).
3. For models on your own PC, install [Ollama](https://ollama.com). Cinderpanda helps you choose a model.

Cinderpanda does not update itself yet. To update, download the new installer and open it: your chats, keys and settings stay. They also stay when you uninstall it, in `%APPDATA%\Cinderpanda`.

### From the source

You need Windows, [Node.js 24](https://nodejs.org), [Git](https://git-scm.com) and [Ollama](https://ollama.com).

```powershell
git clone https://github.com/cinderpanda/cinderpanda.git
cd cinderpanda
npm install
ollama pull qwen3.5:4b
npm run build
powershell -ExecutionPolicy Bypass -File scripts/make-shortcut.ps1
```

Then double-click the **Cinderpanda** shortcut in the folder. With a stronger graphics card, `qwen3.5:9b` gives better results.

### The first start

At the first start a red panda asks for your language, shows you the [terms](https://cinderpanda.github.io/terms), and helps you choose a model and a theme.

<img src="docs/screens/welcome.png" width="760" alt="The first start: a red panda on a swing says hello and asks for the language">

## Verified skills

Skills teach the AI how to do something. The marketplace in the app has two kinds:

- **Verified** skills are named in [`market/verified.json`](market/verified.json), the official list of publishers and skills.
- **Not verified** skills come from any GitHub link you enter. The app warns you, and nobody has checked them.

<img src="docs/screens/marketplace.png" width="760" alt="The marketplace">

<img src="docs/screens/skill.png" width="760" alt="The page of Remote Control in the marketplace">

The app reads the official list from this repository at the start and every few hours, so changes arrive by themselves. The list holds a SHA-256 fingerprint of every file. If a file differs by one letter, the skill is not shown as verified.

Only the owner of this repository can change the list. A pull request can suggest a skill, but nothing counts until the owner accepts it. Skills hold only text and pictures, and stay off until you switch them on.

Each skill has a repository of its own with its versions. There are two so far: [Remote Control](https://github.com/cinderpanda/remote-control) and [Pawsteps](https://github.com/cinderpanda/pawsteps), which helps with the program in front of you. When a new version is verified, the app offers it as an update. No marketplace skill comes installed: a click on **Install** downloads its files from GitHub.

### Extensions

A skill is text. An **extension** is a small program that gives the AI new tools, and it has a list of its own in the marketplace. Because it is a program, only extensions a person has read and tested can be installed. It runs apart from the app, can't open your files or start other programs, and reaches only the sites it names. Cinderpanda asks you before it changes, sends or saves something.

There are no extensions on the list yet. [docs/EXTENSIONS.md](docs/EXTENSIONS.md) shows how to make one.

## Safety

- **The app decides, not the AI.** Every action goes through fixed rules. No page, file or model can change your permissions.
- **Risky things always ask:** deleting, installing, sending, Windows settings.
- **Some things never run,** such as wiping disks or turning off protection.
- **Your data stays on your PC.** There is no tracking. With an API key or a website, your messages go to that provider.
- **No promise of perfection.** Approved scripts run with your Windows rights, so read the card before you say yes.

## For developers

[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) explains how the app is built, all checks, and what is not tested yet.

```powershell
npm run check   # types
npm test        # unit tests
```

## License

No license has been chosen yet, so all rights are reserved for now.
