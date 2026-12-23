// An example extension. Cinderpanda talks to it in MCP, one JSON message per line, over standard input
// and output. This file does that by hand. You can use the official MCP package instead, as long as you
// bundle everything into this one file and don't shrink it.
import { randomInt } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const tools = {
  roll({ dice, sides = 6 }) {
    if (dice < 1 || dice > 20 || sides < 2 || sides > 1000) throw new Error('Use 1 to 20 dice with 2 to 1000 sides.');
    const rolled = Array.from({ length: dice }, () => randomInt(1, sides + 1));
    return `Rolled ${rolled.join(', ')}. Together: ${rolled.reduce((a, b) => a + b, 0)}.`;
  },
  save_result({ text }) {
    // EXTENSION_DATA is the only folder it may write to. It is there because extension.json asks for storage.
    appendFileSync(join(process.env.EXTENSION_DATA, 'results.txt'), `${text}\n`);
    return 'Saved.';
  },
};

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const answer = {
  initialize: (p) => ({ protocolVersion: p.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'dice-roller', version: '1.0.0' } }),
  ping: () => ({}),
  // Only the names count here. What the AI reads about the tools comes from extension.json.
  'tools/list': () => ({ tools: Object.keys(tools).map((name) => ({ name, inputSchema: { type: 'object' } })) }),
  'tools/call': ({ name, arguments: args }) => {
    try { return { content: [{ type: 'text', text: tools[name](args ?? {}) }] }; } catch (e) { return { content: [{ type: 'text', text: e.message }], isError: true }; }
  },
};

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return; // only a notice
  if (Object.hasOwn(answer, method)) send({ id, result: answer[method](params ?? {}) });
  else send({ id, error: { code: -32601, message: 'Not supported' } });
});
