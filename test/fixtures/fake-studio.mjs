// Stands in for Roblox's MCP server. Argument: how many Studio windows are open, or "crash".
const [mode] = process.argv.slice(2);
if (mode === 'crash') { console.error('could not bind port'); process.exit(1); }
const studio = { studio_id: { type: 'string', description: 'Which Studio' } };
const model = { datamodel_type: { type: 'string', enum: ['Edit', 'Client', 'Server'], description: 'Data model' } };
const tool = (name, properties, required = []) => ({ name, description: `${name} does things`, inputSchema: { type: 'object', properties: { ...properties, ...studio }, required: [...required, 'studio_id'] } });
const tools = [
  tool('script_read', { target_file: { type: 'string', description: 'Path' } }, ['target_file']),
  tool('search_game_tree', { ...model, max_depth: { type: 'number', description: 'Depth' } }, ['datamodel_type']),
  tool('execute_luau', { code: { type: 'string', description: 'Code' }, ...model }, ['code', 'datamodel_type']),
  tool('multi_edit', { file_path: { type: 'string', description: 'Path' }, datamodel_type: { type: 'string', enum: ['Edit'] }, edits: { type: 'array', description: 'Edits', items: { type: 'object' } } }, ['file_path', 'edits', 'datamodel_type']),
  tool('generate_mesh', { textPrompt: { type: 'string', description: 'What' } }, ['textPrompt']),
  tool('screen_capture', {}),
  { name: 'list_roblox_studios', description: 'List', inputSchema: { type: 'object', properties: {} } },
];
let asked = 0; // "late": the window appears on the third look
const studios = Array.from({ length: Number(mode) || (mode === 'late' ? 1 : 0) }, (_, i) => ({ id: `s${i + 1}`, name: `Place ${i + 1}` }));
let buffer = '';
process.stdin.on('data', (d) => {
  buffer += d;
  for (let i; (i = buffer.indexOf('\n')) >= 0;) {
    const m = JSON.parse(buffer.slice(0, i)); buffer = buffer.slice(i + 1);
    if (m.id === undefined) continue;
    const text = (t, isError = false) => ({ content: [{ type: 'text', text: t }], isError });
    const result = m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } }
      : m.method === 'tools/list' ? { tools }
        : m.method === 'tools/call' ? (m.params.name === 'list_roblox_studios' ? text(JSON.stringify({ studios: mode === 'late' && ++asked < 3 ? [] : studios }))
          : m.params.arguments.target_file === 'game.Missing' ? text('Script not found', true) : text(`${m.params.name} ${JSON.stringify(m.params.arguments)}`)) : undefined;
    process.stdout.write(JSON.stringify(result ? { jsonrpc: '2.0', id: m.id, result } : { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no such method' } }) + '\n');
  }
});
process.stdin.on('end', () => process.exit(0));
