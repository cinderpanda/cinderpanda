// Loaded before the PDF reader. Inside Electron it would take this thread for a web page and look
// for things that only pages have. Here it is plain Node, in the tests and in the app.
import { createRequire } from 'node:module';
import { workerData } from 'node:worker_threads';

if ((process as { type?: string }).type) Object.defineProperty(process, 'type', { value: undefined, configurable: true });
// Only drawing needs the real ones, and loading them takes time. Reading text doesn't.
if (workerData?.op === 'draw') { const { DOMMatrix, Path2D, ImageData } = createRequire(import.meta.url)('@napi-rs/canvas'); Object.assign(globalThis, { DOMMatrix, Path2D, ImageData }); }
for (const name of ['DOMMatrix', 'Path2D', 'ImageData']) (globalThis as Record<string, unknown>)[name] ??= class {};
