import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
const child = spawn(process.execPath, [fileURLToPath(new URL('./affinity-mcp-bridge.mjs', import.meta.url))], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
const pending = new Map(); let seq = 0;
createInterface({ input: child.stdout }).on('line', line => { const message = JSON.parse(line); const resolve = pending.get(message.id); if (resolve) { pending.delete(message.id); resolve(message); } });
async function request(method, params = {}) {
  const id = ++seq;
  const result = await Promise.race([new Promise(resolve => { pending.set(id, resolve); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }).replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029') + '\n'); }), new Promise((_, reject) => { const timeout = setTimeout(() => reject(new Error(`Timed out: ${method}`)), 15000); timeout.unref(); })]);
  if (result.error) throw new Error(JSON.stringify(result.error));
  return result.result;
}
try {
  const init = await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Line Breaker setup check', version: '0.1.0' } });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const tools = await request('tools/list');
  console.log(JSON.stringify({ server: init.serverInfo, tools: process.argv.length > 2 ? tools.tools.map(t => t.name) : tools.tools }, null, 2));
  const calls = process.argv[2] === '--calls-file' ? JSON.parse(readFileSync(process.argv[3], 'utf8')) : Array.from({ length: Math.floor((process.argv.length - 2) / 2) }, (_, i) => ({ name: process.argv[2 + i * 2], arguments: JSON.parse(process.argv[3 + i * 2] ?? '{}') }));
  for (const call of calls) {
    const result = await request('tools/call', call);
    console.log(JSON.stringify({ tool: call.name, result }, null, 2));
  }
} finally { child.stdin.end(); child.kill(); }
