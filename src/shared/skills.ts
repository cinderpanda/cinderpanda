// What a skill file may contain. Used by the core, which reads skills, and by the guide, which
// explains them, so the guide can't promise something else.
import { OPS, type Op } from './permissions.ts';

// Shown in the marketplace. The price is always the same, because nothing in Cinderpanda is sold.
export const CATEGORIES = ['System / Productivity', 'Files and documents', 'Learning', 'Writing and language', 'Development', 'Games', 'Other'] as const;
export const OFFICIAL = 'Cinderpanda Team'; // the author of skills from Cinderpanda itself. No unverified skill may use the name

export const MAX_SKILL_TEXT = 12_000; // characters; the rest is cut off
export const SKILL_CONNECTIONS = ['browser', 'documents', 'files', 'pawsteps', 'pc', 'pictures', 'remote-control', 'roblox-studio'] as const;
export type SkillConnection = (typeof SKILL_CONNECTIONS)[number];

// The permissions behind each tool group, so that a skill's needs can be shown before it is installed.
export const CONNECTION_OPS: Record<SkillConnection, Op[]> = {
  browser: ['browser.open', 'browser.read', 'browser.act', 'browser.script', 'pictures.send'],
  documents: ['files.read', 'files.write'],
  files: ['files.read', 'files.write'],
  pawsteps: ['guide.see'],
  pc: ['system.read', 'files.read'],
  pictures: ['files.read'],
  'remote-control': ['remote.see', 'remote.control'],
  'roblox-studio': (Object.keys(OPS) as Op[]).filter((op) => op.startsWith('roblox.')),
};

// Where to look in Cinderpanda's code, as the guide names it.
export const CODE_FILES = ['src/core/skills.ts', 'src/shared/skills.ts', 'src/core/toolbox.ts', 'src/core/guard/guard.ts'] as const;

// The example of the guide, and a message that makes Cinderpanda load it.
export const EXAMPLE_NAME = 'meeting-notes';
export const EXAMPLE_SKILL = `---
name: ${EXAMPLE_NAME}
description: Turn rough notes into clear meeting notes with decisions and tasks
triggers: meeting notes, minutes
---
# Meeting notes

The user gives you rough notes from a meeting. Write them up like this:

1. One sentence about what the meeting was for.
2. Decisions, as a list.
3. Tasks, as a list: who, what, until when.

If a name or a date is missing, write "open". Never make one up.
Answer in the language of the notes.
`;
// A skill as a professional would write it, for the second page of the guide.
export const PRO_NAME = 'bug-report';
export const PRO_SKILL = `---
name: ${PRO_NAME}
description: Turn a short or messy description of a software problem into a clear bug report
triggers: bug report, report a bug, report this bug
version: 1.0.0
author: Your name
license: MIT
---
# Bug report

## Goal
The user describes a problem with a program, a game or a website. Turn it into a report that someone who was not there can follow.

## Steps
1. Read everything the user wrote and pick out the facts.
2. Keep apart what happened and what the user thinks is the cause.
3. Did the user say what goes wrong? Then write the report now, as your answer in the chat and not in a file, in the format below. Put "unknown" wherever something is missing. Don't ask questions first.
4. Only if the user did not say what goes wrong, ask for that, in one short question.

## Format
- Title: what goes wrong and where, at most 12 words
- Program and version:
- Steps to repeat it: numbered, one action each
- Expected:
- What happened: with the exact error text, if there is one
- How often:
- Possible cause (guess): only what the user suspects, in a few words. If they suspect nothing, write "unknown"

## Rules
- Never make up steps, versions or error texts. Write "unknown" instead.
- Copy error texts exactly as they are. Don't explain them.
- Never add a cause, a reason or a solution of your own.
- Leave out passwords, keys, names and addresses, even if the user wrote them.
- Answer in the language of the user.

## Example
The user writes: write a bug report, the notes app closes when i press print, v2.1, maybe my printer is too old

- Title: Notes app closes when printing
- Program and version: Notes app, 2.1
- Steps to repeat it: 1. Press Print.
- Expected: The print window opens.
- What happened: The app closes. Error text: unknown
- How often: unknown
- Possible cause (guess): The printer is too old.
`;
export const PRO_MESSAGE = 'Make a bug report: my racing game freezes when i open the shop, it says "attempt to index nil", maybe because of the new update?';

export const EXAMPLE_MESSAGE = 'Make meeting notes from this: Anna sends the offer by Friday. We take the blue logo. Someone has to call the printer.';
