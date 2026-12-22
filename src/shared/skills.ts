// What a skill file may contain. Used by the core, which reads skills, and by the guide, which
// explains them, so the guide can't promise something else.
export const MAX_SKILL_TEXT = 12_000; // characters; the rest is cut off
export const SKILL_CONNECTIONS = ['browser', 'documents', 'files', 'pc', 'pictures', 'roblox-studio'] as const;

// The example of the guide, and a message that makes Ember load it.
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
export const EXAMPLE_MESSAGE = 'Make meeting notes from this: Anna sends the offer by Friday. We take the blue logo. Someone has to call the printer.';
