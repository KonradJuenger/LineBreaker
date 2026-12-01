import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';

/** Local MCP client. The transport process speaks SSE; neither process uses an LLM. */
export class AffinityClient {
  onConnection: ((connected:boolean)=>void) | undefined;
  private child: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<number, { resolve(value: any): void; reject(error: Error): void; timer: NodeJS.Timeout }>();
  private sequence = 0;
  private connecting: Promise<void> | null = null;
  private ready = false;
  private stderr = '';
  constructor(private bridge: string, private executable = process.execPath, private environment: NodeJS.ProcessEnv = process.env) {}
  get connected() { return this.ready; }
  async connect() {
    if (this.ready) return;
    if (this.connecting) return this.connecting;
    this.connecting = this.start();
    try { await this.connecting; } finally { this.connecting = null; }
  }
  private async start() {
    const child = spawn(this.executable, [this.bridge], { windowsHide: true, env: { ...this.environment, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child; this.stderr = '';
    child.stderr.on('data', chunk => { this.stderr = (this.stderr + chunk.toString()).slice(-4000); });
    const fail = (error: Error) => {
      if (this.child !== child) return;
      this.ready = false; this.child = null;
      this.onConnection?.(false);
      for (const entry of this.pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
      this.pending.clear(); child.kill();
    };
    child.once('error', fail);
    child.stdin.on('error',fail);
    child.stdout.on('error',fail);
    child.once('exit', () => fail(new Error(this.stderr.trim() || 'Affinity disconnected. Open Affinity, enable MCP and retry Capture selection.')));
    createInterface({ input: child.stdout }).on('line', line => {
      let message; try { message = JSON.parse(line); } catch { fail(new Error('Invalid response from Affinity MCP.')); return; }
      const entry = this.pending.get(message.id);
      if (!entry) return;
      this.pending.delete(message.id); clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error(message.error.message)); else entry.resolve(message.result);
    });
    try {
      await this.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Line Breaker', version: '0.2.0' } });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
      const listing = await this.request('tools/list', {});
      for (const name of ['execute_script', 'read_sdk_documentation_topic']) if (!listing.tools.some((t: any) => t.name === name)) throw new Error(`Affinity is missing ${name}.`);
      for (const filename of ['preamble', 'document.js', 'story.js', 'commands.js']) await this.rawTool('read_sdk_documentation_topic', { filename });
      this.ready = true;
      this.onConnection?.(true);
    } catch (error) { fail(error as Error); throw error; }
  }
  private request(method: string, params: unknown, timeout = 90000): Promise<any> {
    const child = this.child;
    if (!child) return Promise.reject(new Error('Affinity is disconnected.'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Affinity timed out during ${method}. The operation was not retried.`)); }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }).replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029') + '\n', error => {
        if (error) { this.pending.delete(id); clearTimeout(timer); reject(error); }
      });
    });
  }
  private async rawTool(name: string, args: Record<string, unknown>) {
    const result = await this.request('tools/call', { name, arguments: args });
    const text = (result.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
    if (result.isError) throw new Error(text || `Affinity ${name} failed.`);
    return text;
  }
  async execute<T>(source: string, input: unknown): Promise<T> {
    await this.connect();
    const marker = `__FLATTERWERK_${++this.sequence}__`;
    const script = `${source}\ntry { console.log(${JSON.stringify(marker)} + JSON.stringify(flatterwerkOperation(${JSON.stringify(input)}))); } catch(error) { console.log(${JSON.stringify(marker)} + JSON.stringify({__error:String(error.message || error)})); }`;
    const text = await this.rawTool('execute_script', { script });
    const start = text.lastIndexOf(marker);
    if (start < 0) throw new Error(text.trim() || 'Affinity returned no result.');
    const line = text.slice(start + marker.length).split(/\r?\n/)[0];
    const value = JSON.parse(line);
    if (value?.__error) throw new Error(value.__error);
    return value;
  }
  close() {
    this.ready = false;
    this.onConnection?.(false);
    const child = this.child; this.child = null; child?.kill();
    for (const entry of this.pending.values()) { clearTimeout(entry.timer); entry.reject(new Error('Affinity connection closed.')); }
    this.pending.clear();
  }
}
