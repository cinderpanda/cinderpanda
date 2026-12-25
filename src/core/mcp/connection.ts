// One MCP server, started as a child process and spoken to over its standard input and output.
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

export interface RemoteTool { name: string; title?: string; description: string; schema: { properties?: Record<string, any>; required?: string[] } }

const CONNECT_MS = 15_000;
const LIST_MS = 15_000;
const CALL_MS = 10 * 60_000; // some tools start slow jobs; the user can always press Stop

export class McpConnection {
  tools: RemoteTool[] = [];
  private client?: Client;
  private opening?: Promise<void>;
  private starting?: Client;
  private ended = false;
  private log = '';
  private command: string;
  private args: string[];

  private place: { env?: Record<string, string>; cwd?: string };
  constructor(command: string, args: string[], place: { env?: Record<string, string>; cwd?: string } = {}) { this.command = command; this.args = args; this.place = place; }

  get open() { return !!this.client; }

  // Safe to call often: it connects once and reconnects only after the server stopped.
  connect(): Promise<void> {
    if (this.ended) return Promise.reject(new Error('Cinderpanda is closing.'));
    if (this.client) return Promise.resolve();
    return this.opening ??= this.start().finally(() => { this.opening = undefined; });
  }

  private async start() {
    this.log = '';
    const transport = new StdioClientTransport({ command: this.command, args: this.args, stderr: 'pipe', ...this.place });
    transport.stderr?.on('data', (d: unknown) => { this.log = (this.log + String(d)).slice(-2000); });
    const client = new Client({ name: 'cinderpanda', version: '0.5.3' });
    client.onclose = () => { if (this.client === client) { this.client = undefined; this.tools = []; } };
    this.starting = client;
    try {
      await client.connect(transport, { timeout: CONNECT_MS });
      const tools = await listTools(client);
      if (this.starting !== client) throw new Error('The connection was closed while it was starting.');
      this.tools = tools;
      this.client = client;
    } catch (err) {
      await client.close().catch(() => {});
      const last = this.log.trim().split('\n').at(-1)?.trim();
      throw new Error([err instanceof Error ? err.message : String(err), last && `The server said: ${last}`].filter(Boolean).join(' '));
    } finally { if (this.starting === client) this.starting = undefined; }
  }

  // A server may offer other tools later, for example once the program behind it has opened.
  async refresh() { if (this.client) this.tools = await listTools(this.client); }

  async call(name: string, args: Record<string, unknown>, signal?: AbortSignal, timeout = CALL_MS): Promise<{ text: string; images: Uint8Array[]; failed: boolean }> {
    await this.connect();
    const r = await this.client!.callTool({ name, arguments: args }, { signal, timeout });
    const parts = r.content as { type: string; text?: string; data?: string }[];
    const text = parts.filter((c) => c.type !== 'image').map((c) => (c.type === 'text' ? c.text : `[${c.type} left out: Cinderpanda can only pass text and pictures to models]`)).join('\n');
    return { text, images: parts.filter((c) => c.type === 'image' && c.data).map((c) => new Uint8Array(Buffer.from(c.data!, 'base64'))), failed: !!r.isError };
  }

  // Also ends a server that is still starting, so none is left running. With forGood, nothing that was
  // under way can start a new one.
  async close(forGood = false) {
    if (forGood) this.ended = true;
    const clients = [this.client, this.starting];
    this.client = this.starting = undefined;
    this.tools = [];
    await Promise.all(clients.map((c) => c?.close().catch(() => {})));
  }
}

async function listTools(client: Client): Promise<RemoteTool[]> {
  const list = await client.listTools(undefined, { timeout: LIST_MS });
  return list.tools.map((t) => ({ name: t.name, title: t.title ?? t.annotations?.title, description: t.description ?? '', schema: t.inputSchema as RemoteTool['schema'] }));
}
