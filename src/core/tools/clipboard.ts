// The model's only way to the clipboard. Reading always needs a yes, and the card shows what it
// would get. Nothing from the clipboard reaches a model before that.
import type { Host } from '../host.ts';
import { ToolError, type Tool } from './types.ts';

const MAX = 20_000;

export const clipboardTools = (host: Host, mayRead: () => boolean): Tool[] => [
  {
    name: 'copy_to_clipboard', kind: 'clipboard', doing: 'coding', description: 'Put text on the user\'s clipboard, when they ask for it. It replaces what they copied last.',
    params: { text: { type: 'string', required: true, description: 'The text' } },
    plan: ({ text }) => ({
      title: 'Copying text to your clipboard', input: text,
      ops: [{ op: 'clipboard.write', risk: 'moderate', target: 'Your clipboard', undo: 'no', why: 'Replaces what you copied last.' }],
      show: { note: 'Cinderpanda wants to put this on your clipboard.', preview: text, previewKind: 'text' },
      grant: { key: 'clipboard.write', label: 'Allow copying for this chat', covers: (k) => k.has('clipboard.write') },
      run: async () => { await host.writeClipboard(text); return `Copied ${text.length} characters.`; },
    }),
  },
  {
    name: 'read_clipboard', kind: 'clipboard', doing: 'reading', description: 'Read the text the user copied last, only when they ask you to use it. They approve each time.',
    params: {},
    async plan() {
      const text = mayRead() ? await host.readClipboard() : 'off';
      if (!text.trim()) throw new ToolError('There is no text on the clipboard.');
      return {
        title: 'Reading your clipboard',
        ops: [{ op: 'clipboard.read', risk: 'restricted', target: 'Your clipboard', why: 'The clipboard can hold passwords or private messages. The model would see all of it.' }],
        show: { note: 'This is on your clipboard now. The model gets it only if you approve.', preview: text.slice(0, MAX), previewKind: 'text' },
        // Exactly what the card showed, even if something else was copied meanwhile.
        run: async () => text.slice(0, MAX),
      };
    },
  },
];
