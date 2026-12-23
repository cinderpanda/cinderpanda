// Entry point of the core process. Talks to the Electron main process only; it opens no network port.
import { VERIFIED_RAW } from '../shared/official.ts';
import { TERMS_SITE } from '../shared/terms.ts';
import type { CoreEvent } from '../shared/types.ts';
import { createCore } from './core.ts';
import { connectHost } from './host.ts';

const parent = (process as any).parentPort as {
  on(e: 'message', fn: (m: { data: any }) => void): void;
  postMessage(m: unknown): void;
};
const core = createCore({
  dataDir: process.env.CINDERPANDA_DATA!, promptsDir: process.env.CINDERPANDA_PROMPTS!, skillsDir: process.env.CINDERPANDA_SKILLS!, marketDir: process.env.CINDERPANDA_MARKET!,
  github: process.env.CINDERPANDA_GITHUB ? { api: { base: process.env.CINDERPANDA_GITHUB, local: true }, raw: { base: process.env.CINDERPANDA_GITHUB, local: true } } : undefined, // only tests: a stand-in on this PC
  verifiedSite: process.env.CINDERPANDA_VERIFIED ? { base: process.env.CINDERPANDA_VERIFIED, local: process.env.CINDERPANDA_VERIFIED !== VERIFIED_RAW } : undefined,
  termsSite: process.env.CINDERPANDA_TERMS ? { base: process.env.CINDERPANDA_TERMS, local: process.env.CINDERPANDA_TERMS !== TERMS_SITE } : undefined,
  ollamaUrl: process.env.CINDERPANDA_OLLAMA,
  appDir: process.env.CINDERPANDA_APP!, host: connectHost(parent), emit: (event: CoreEvent) => parent.postMessage({ event }),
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
