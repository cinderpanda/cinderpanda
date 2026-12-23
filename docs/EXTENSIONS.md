# Making an extension

A **skill** is text. It teaches the AI how to use tools Cinderpanda already has. An **extension** is a small program that gives the AI new tools. Make a skill if text is enough: it is easier to write and quicker to review.

[examples/dice-roller](../examples/dice-roller) is a complete, small extension. Copy it to start.

## Files

An extension has a repository of its own on GitHub, or a folder in one, with these files:

| File | |
|---|---|
| `extension.json` | what it is, and all of its tools |
| `main.mjs` | the program, one JavaScript file up to 1 MB |
| `README.md`, `LICENSE` | for people |
| `icon.png` | if you like: square, 64 to 1024 pixels, up to 300 KB |
| `preview.png` or `preview.jpg` | if you like: up to 1 MB |

If you use packages, bundle them into `main.mjs`. Don't shrink the code: a person has to read it, so lines may have at most 2000 characters.

## extension.json

| Setting | |
|---|---|
| `name` | a to z in lower case, numbers and hyphens, at most 30 characters |
| `title` | if you like: the name with spaces and capital letters |
| `category` | if you like: one of the categories in `src/shared/skills.ts` |
| `description` | one sentence, up to 300 characters |
| `version` | three numbers. Every change needs a new version |
| `author`, `license` | the author has to be a verified publisher |
| `triggers` | words in a chat that bring the extension in |
| `instructions` | what the AI should know, up to 4000 characters |
| `sites` | the sites the program may reach, such as `api.example.com`. Leave it out if it needs none |
| `storage` | `true` if it saves files of its own |
| `tools` | 1 to 20 tools |

Each tool has a `name`, a `title`, a `description`, `changes` and `params`. A param has a `type` (`string`, `integer`, `number` or `boolean`), a `description` and `required`.

`changes` decides how careful Cinderpanda is. Say `true` if the tool changes, sends or saves anything at all. Then the user is asked first. A wrong `false` is a reason to refuse the extension.

The AI only gets to read what is in `extension.json`. What the program itself says about its tools is ignored.

## main.mjs

Cinderpanda starts the program when a tool is used for the first time, and talks to it in [MCP](https://modelcontextprotocol.io) over standard input and output. Write nothing else to standard output. Messages for you can go to standard error.

It runs in Node 24 with limits:

- It can read its own files and nothing else on the PC.
- With `storage` it can write to one folder. The address is in `process.env.EXTENSION_DATA`.
- It can't start other programs or load other code. Only harmless parts of Node can be imported, such as `node:crypto`, `node:fs`, `node:path`, `node:url`, `node:util` and `node:zlib`. `node:http` and `node:net` are not among them.
- For the internet it has `fetch`, only with https and only to its `sites`. Addresses on the home network don't work.
- A tool has two minutes for its answer, which has to be text.

These limits stop mistakes and simple tricks. Node itself says that they are no wall against a program made to break out. That is why Cinderpanda installs only extensions a person has reviewed, and there is no way to add one from a link.

An extension can't change Cinderpanda's window, its permissions or its safety checks. For that, suggest a change to Cinderpanda itself.

## Try it

```
node scripts/approve-skill.mjs --publisher me --name "Your name" --github your-account --market my-market
node scripts/approve-skill.mjs path/to/your-extension --market my-market              checks it
node scripts/approve-skill.mjs path/to/your-extension --market my-market --approve    lists it, only for you
```

Then start your own copy of Cinderpanda with a test profile and this list:

```
$env:CINDERPANDA_PROFILE = "$PWD\my-profile"; $env:CINDERPANDA_MARKET = "$PWD\my-market"; npm start
```

## Getting it listed

Submitting is not open yet. When it is, a person reads all of `main.mjs`, compares it with `extension.json`, and tries it. Only then is that exact version put on the [official list](../market/verified.json). Every new version is read again.
