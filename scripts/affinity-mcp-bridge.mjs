#!/usr/bin/env node
// Affinity's local legacy SSE transport -> Codex's newline-delimited stdio.
// No external packages, filesystem access, or remote hosts are required.
import http from 'node:http';
import { createInterface } from 'node:readline';

const origin = new URL(process.env.AFFINITY_MCP_URL ?? 'http://[::1]:6767/sse');
const local = host => ['[::1]', '::1', '127.0.0.1', 'localhost'].includes(host);
if (origin.protocol !== 'http:' || !local(origin.hostname)) throw new Error('Affinity MCP must use a loopback HTTP address.');
const MAX = 16 * 1024 * 1024;
let destination;
let stopping = false;
let pending = [];
let serial = Promise.resolve();
const startup = setTimeout(() => fail('Affinity MCP did not announce an endpoint within 10 seconds.'), 10000);

function fail(message) {
  if (stopping) return;
  stopping = true;
  clearTimeout(startup);
  process.stderr.write(`Affinity MCP: ${message}\n`);
  process.exitCode = 1;
  stream.destroy();
  input.close();
  process.stdin.pause();
}
function post(payload) {
  return new Promise((resolve, reject) => {
    const request = http.request(destination, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }, timeout: 30000 }, response => {
      response.resume();
      response.on('end', () => response.statusCode >= 200 && response.statusCode < 300 ? resolve() : reject(new Error(`POST returned HTTP ${response.statusCode}`)));
      response.on('error', reject);
    });
    request.on('timeout', () => request.destroy(new Error('POST timed out')));
    request.on('error', reject);
    request.end(payload);
  });
}
function enqueue(payload) {
  serial = serial.then(() => stopping ? undefined : post(payload)).catch(error => fail(error.message));
}
function event(block) {
  let name = 'message'; const data = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) name = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (!data.length) return;
  const payload = data.join('\n');
  if (name === 'endpoint') {
    const endpoint = new URL(payload, origin);
    if (endpoint.origin !== origin.origin || endpoint.username || endpoint.password) return fail('Server advertised an endpoint outside its loopback origin.');
    destination = endpoint;
    clearTimeout(startup);
    for (const request of pending) enqueue(request);
    pending = [];
  } else if (name === 'message') {
    try { process.stdout.write(JSON.stringify(JSON.parse(payload)).replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029') + '\n'); }
    catch { fail('Server sent malformed JSON.'); }
  }
}
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', line => {
  if (!line.trim() || stopping) return;
  if (Buffer.byteLength(line) > MAX) return fail('Request exceeds 16 MiB.');
  try { JSON.parse(line); } catch { return fail('Invalid JSON on stdin.'); }
  if (destination) enqueue(line);
  else if (pending.length < 32) pending.push(line);
  else fail('Too many requests before connection.');
});
input.on('close', () => { if (!stopping) { stopping = true; clearTimeout(startup); stream.destroy(); } });
const stream = http.get(origin, { headers: { Accept: 'text/event-stream' } }, response => {
  if (response.statusCode !== 200 || !response.headers['content-type']?.includes('text/event-stream')) { response.resume(); return fail(`SSE endpoint returned HTTP ${response.statusCode}.`); }
  response.setEncoding('utf8');
  let buffer = '';
  response.on('data', chunk => {
    buffer += chunk;
    if (Buffer.byteLength(buffer) > MAX) return fail('SSE event exceeds 16 MiB.');
    buffer = buffer.replace(/\r\n/g, '\n');
    let end;
    while ((end = buffer.indexOf('\n\n')) >= 0) { const block = buffer.slice(0, end); buffer = buffer.slice(end + 2); event(block); }
  });
  response.on('end', () => { if (!stopping) fail('Affinity closed the connection.'); });
  response.on('error', error => fail(error.message));
});
stream.on('error', error => fail(`${error.message}. Enable MCP and restart Affinity.`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopping = true; clearTimeout(startup); stream.destroy(); input.close(); process.exit(); });
