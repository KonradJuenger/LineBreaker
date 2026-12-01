import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { expect, it } from 'vitest';

it('relays stdio requests and SSE responses, including messages queued during connection', async () => {
  let stream: import('node:http').ServerResponse | undefined;
  const server = createServer((request, response) => {
    if (request.url === '/sse') {
      stream = response;
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.write('event: endpoint\r\ndata: /message?session=test\r\n\r\n');
    } else {
      let data = ''; request.on('data', chunk => { data += chunk; });
      request.on('end', () => {
        const message = JSON.parse(data);
        response.writeHead(202); response.end();
        stream!.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { forwarded: message.params } })}\n\n`);
      });
    }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = (server.address() as import('node:net').AddressInfo).port;
  const child = spawn(process.execPath, ['scripts/affinity-mcp-bridge.mjs'], { env: { ...process.env, AFFINITY_MCP_URL: `http://127.0.0.1:${port}/sse` }, windowsHide: true });
  try {
    const lines = createInterface({ input: child.stdout });
    const received = once(lines, 'line');
    child.stdin.write(JSON.stringify({ jsonrpc:'2.0', id:1, method:'initialize', params:{ protocolVersion:'2025-11-25',text:'a\u2028b\u2029c' } }).replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029') + '\n');
    const [line] = await received;
    expect(JSON.parse(line).result.forwarded.protocolVersion).toBe('2025-11-25');
    expect(JSON.parse(line).result.forwarded.text).toBe('a\u2028b\u2029c');
    lines.close();
  } finally { child.kill(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

it('rejects non-loopback connections', async () => {
  const child = spawn(process.execPath, ['scripts/affinity-mcp-bridge.mjs'], { env: { ...process.env, AFFINITY_MCP_URL: 'http://example.com/sse' }, windowsHide: true });
  let stderr = ''; child.stderr.on('data', chunk => { stderr += chunk; });
  const [code] = await once(child, 'exit');
  expect(code).not.toBe(0); expect(stderr).toContain('loopback HTTP address');
});
