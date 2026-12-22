// The thread that works on one PDF and then ends. See pdf.ts.
import './pdf-env.ts';
import { parentPort, workerData } from 'node:worker_threads';
import type { PdfOps } from './pdf.ts';
import { draw } from './pdf-draw.ts';
import { fill, mark, stamp } from './pdf-marks.ts';
import { arrange, merge, split } from './pdf-pages.ts';
import { read } from './pdf-text.ts';
import { DocError } from './types.ts';

const ops: { [K in keyof PdfOps]: (p: Parameters<PdfOps[K]>[0], library: string) => Promise<ReturnType<PdfOps[K]>> } = { read, draw, arrange, split, merge, stamp, mark, fill };
const { op, params, library } = workerData as { op: keyof PdfOps; params: never; library: string };
try {
  parentPort!.postMessage({ result: await ops[op](params, library) });
} catch (e) {
  parentPort!.postMessage({ error: e instanceof DocError ? e.message : `This PDF is damaged or built in a way Cinderpanda can't handle: ${e instanceof Error ? e.message : String(e)}` });
}
