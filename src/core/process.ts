// Entry point of the core process. Talks to the Electron main process only; it opens no network port.
import { dirname } from 'node:path';
import { RAW } from '../shared/official.ts';
import { TERMS_SITE } from '../shared/terms.ts';
import type { CoreEvent } from '../shared/types.ts';
import { createCore } from './core.ts';
import { connectHost } from './host.ts';
import { PARTS } from './voice.ts';

const parent = (process as any).parentPort as {
  on(e: 'message', fn: (m: { data: any }) => void): void;
  postMessage(m: unknown): void;
};
// Only tests: the same files from this PC. Their fingerprints still have to be right.
const voicePlace = process.env.CINDERPANDA_VOICE;
const near = (url: string) => `${voicePlace}/${url.split('/').at(-1)}`;
const core = createCore({
  dataDir: process.env.CINDERPANDA_DATA!, promptsDir: process.env.CINDERPANDA_PROMPTS!, skillsDir: process.env.CINDERPANDA_SKILLS!, marketDir: process.env.CINDERPANDA_MARKET!,
  github: process.env.CINDERPANDA_GITHUB ? { api: { base: process.env.CINDERPANDA_GITHUB, local: true }, raw: { base: process.env.CINDERPANDA_GITHUB, local: true } } : undefined, // only tests: a stand-in on this PC
  verifiedSite: process.env.CINDERPANDA_VERIFIED ? { base: process.env.CINDERPANDA_VERIFIED, local: process.env.CINDERPANDA_VERIFIED !== RAW } : undefined,
  termsSite: process.env.CINDERPANDA_TERMS ? { base: process.env.CINDERPANDA_TERMS, local: process.env.CINDERPANDA_TERMS !== TERMS_SITE } : undefined,
  voiceParts: voicePlace ? { ...PARTS, program: { ...PARTS.program, url: near(PARTS.program.url) }, models: Object.fromEntries(Object.entries(PARTS.models).map(([k, m]) => [k, { ...m, url: near(m.url) }])) as typeof PARTS.models } : undefined,
  ollamaUrl: process.env.CINDERPANDA_OLLAMA,
  appDir: process.env.CINDERPANDA_APP!, programDir: dirname(process.execPath), host: connectHost(parent), emit: (event: CoreEvent) => parent.postMessage({ event }),
});

parent.on('message', async ({ data }) => {
  if (data.close) { await core.close(); process.exit(0); }
  if (data.hostReply) return; // an answer for host.ts
  const { id, method, params } = data;
  try {
    if (!Object.hasOwn(core.api, method)) throw new Error(`Unknown request: ${method}`);
    const result = await (core.api as any)[method](params ?? {});
    parent.postMessage({ id, result });
  } catch (err) {
    parent.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
});
parent.postMessage({ ready: true });
