// Entry point of the core process. Talks to the Electron main process only; it opens no network port.
import type { CoreEvent } from '../shared/types.ts';
import { createCore } from './core.ts';
import { connectHost } from './host.ts';

const parent = (process as any).parentPort as {
  on(e: 'message', fn: (m: { data: any }) => void): void;
  postMessage(m: unknown): void;
};
const core = createCore({
  dataDir: process.env.EMBER_DATA!, promptsDir: process.env.EMBER_PROMPTS!, skillsDir: process.env.EMBER_SKILLS!, marketDir: process.env.EMBER_MARKET!,
  github: process.env.EMBER_GITHUB ? { api: { base: process.env.EMBER_GITHUB, local: true }, raw: { base: process.env.EMBER_GITHUB, local: true } } : undefined, // only tests: a stand-in on this PC
  ollamaUrl: process.env.EMBER_OLLAMA,
  appDir: process.env.EMBER_APP!, host: connectHost(parent), emit: (event: CoreEvent) => parent.postMessage({ event }),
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
