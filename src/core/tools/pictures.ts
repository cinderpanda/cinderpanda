// Tools of the screenshots skill: several pictures in one, and one of them at full size.
import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { ImageRef } from '../../shared/types.ts';
import { arrange } from '../../shared/sheet.ts';
import type { Images } from '../images.ts';
import { resolvePath } from './paths.ts';
import { ToolError, type Tool } from './types.ts';

const INSIDE = { ops: [], inside: true as const, show: { note: '', preview: '', previewKind: 'text' as const } };

export function pictureTools(images: Images, chat: ImageRef[]): Tool[] {
  const list = chat.filter((i) => images.exists(i));
  const find = (what: unknown) => {
    const x = String(what).trim();
    const hit = /^\d+$/.test(x) ? list[Number(x) - 1] : list.findLast((i) => i.name.toLowerCase() === x.toLowerCase());
    if (!hit) throw new ToolError(`There is no picture "${x}". The chat has: ${list.map((i, n) => `${n + 1} "${i.name}"`).join(', ') || 'none'}.`);
    return hit;
  };
  return [
    {
      name: 'combine_screenshots', kind: 'image', doing: 'reading',
      description: 'Put two to nine screenshots into one numbered picture, so they can be compared at a glance. Cinderpanda already does this for pictures the user attaches together. Use it for picture files on this PC, or for pictures from different messages.',
      params: {
        pictures: { type: 'array', description: 'Pictures of this chat, by number or name', schema: { type: 'array', description: 'Pictures of this chat, by number or name', items: { type: 'string' } } },
        paths: { type: 'array', description: 'PNG or JPEG files on this PC', schema: { type: 'array', description: 'PNG or JPEG files on this PC', items: { type: 'string' } } },
        columns: { type: 'integer', description: 'How many next to each other. Leave it out for the most readable way' },
      },
      async plan({ pictures = [], paths = [], columns }) {
        const mine = (pictures as unknown[]).map(find);
        const files = await Promise.all((paths as unknown[]).map((p) => resolvePath(String(p))));
        const n = mine.length + files.length;
        if (n < 2 || n > 9) throw new ToolError('Name between two and nine pictures.');
        return {
          title: `Combining ${n} screenshots into one picture`, input: [...mine.map((i) => i.name), ...files].join('\n'),
          ...(files.length ? { ops: files.map((path) => ({ op: 'files.read' as const, path })), show: { note: 'Cinderpanda wants to read these pictures on your PC.', preview: files.join('\n'), previewKind: 'text' as const } } : INSIDE),
          async run() {
            const all = [...mine];
            for (const f of files) {
              const info = await stat(f).catch(() => { throw new ToolError(`Not found: ${f}`); });
              if (info.size > 20_000_000) throw new ToolError(`${f} is too large.`);
              all.push(await images.save(basename(f), await readFile(f), true));
            }
            const sheet = arrange(all, columns)!;
            const image = await images.save('Combined screenshots', await images.combine(all, sheet), true);
            await images.forget(all.slice(mine.length));
            return { text: `One picture, ${sheet.columns} x ${sheet.rows}, numbered from left to right and top to bottom: ${all.map((i, at) => `${at + 1} "${i.name}"`).join(', ')}. ${sheet.scale < 0.6 ? 'They had to shrink a lot. If you can\'t read something, look at that one alone with show_picture.' : ''}`, images: [image] };
          },
        };
      },
    },
    {
      name: 'show_picture', kind: 'image', doing: 'reading', description: 'Look at one picture of this chat alone and at full size, when a detail is too small in a combined one.',
      params: { picture: { type: 'string', required: true, description: 'Its number or name' } },
      plan({ picture }) {
        const image = find(picture);
        return { title: `Looking closely at ${image.name}`, ...INSIDE, run: async () => ({ text: `"${image.name}" at full size.`, images: [image] }) };
      },
    },
  ];
}
