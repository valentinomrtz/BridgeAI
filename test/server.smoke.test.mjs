import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GOOD = 'good-token';

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  s.on('error', reject);
});

let stub, child, port, base, output = '';

before(async () => {
  // FreeLLMAPI de mentira: solo /api/auth/status y un eco para comprobar el proxy.
  stub = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/auth/status') {
      const ok = req.headers.authorization === 'Bearer ' + GOOD;
      return res.end(JSON.stringify({ authenticated: ok }));
    }
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'auto' }] }));
    res.statusCode = 404; res.end('{}');
  });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  port = await freePort();
  base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, FREECHAT_PORT: String(port), FREELLMAPI_URL: 'http://127.0.0.1:' + stub.address().port },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + '/freechat-health')).ok) return; } catch { /* aún no */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('el servidor no arrancó:\n' + output);
});

after(async () => {
  child?.kill();
  await new Promise((r) => stub?.close(r));
});

// fetch con Host/Origin controlados (undici no deja cambiar Host, así que se usa http).
function raw(path, { headers = {}, method = 'GET' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}
const auth = { Authorization: 'Bearer ' + GOOD };

test('/freechat-health answers ok', async () => {
  const r = await fetch(base + '/freechat-health');
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'ok');
});

test('static files are served with the right type', async () => {
  const index = await fetch(base + '/');
  assert.equal(index.status, 200);
  assert.match(index.headers.get('content-type'), /text\/html/);
  assert.match(await index.text(), /<script src="app\.js">/);
  for (const f of ['app.js', 'markdown.js', 'i18n.js', 'report.js', 'style.css', 'vendor/katex/katex.min.js']) {
    const r = await fetch(base + '/' + f);
    assert.equal(r.status, 200, f);
    await r.arrayBuffer();
  }
  assert.equal((await fetch(base + '/nope.js')).status, 404);
});

test('static server blocks path traversal', async () => {
  const r = await raw('/..%2fserver.mjs');
  assert.ok([403, 404].includes(r.status), String(r.status));
  assert.doesNotMatch(r.body, /createServer/);
});

test('sandbox worker is served with a restrictive CSP', async () => {
  const r = await fetch(base + '/sandbox-worker.js');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  await r.arrayBuffer();
});

test('/api and /v1 are proxied to FreeLLMAPI', async () => {
  const r = await fetch(base + '/v1/models');
  assert.deepEqual(await r.json(), { data: [{ id: 'auto' }] });
});

test('/bridge/* rejects requests without a token', async () => {
  for (const p of ['/bridge/folders', '/bridge/update', '/bridge/academic', '/bridge/logtail']) {
    const r = await raw(p, { headers: { Host: '127.0.0.1:' + port } });
    assert.equal(r.status, 403, p);
  }
});

test('/bridge/* rejects an invalid token', async () => {
  const r = await raw('/bridge/folders', { headers: { Authorization: 'Bearer wrong' } });
  assert.equal(r.status, 403);
});

test('/bridge/* rejects a foreign Origin even with a valid token', async () => {
  const r = await raw('/bridge/folders', { headers: { ...auth, Origin: 'https://evil.example.com' } });
  assert.equal(r.status, 403);
  assert.match(r.body, /Origen no permitido|Origin not allowed/);
});

test('/bridge/* rejects a foreign Host (DNS rebinding)', async () => {
  const r = await raw('/bridge/folders', { headers: { ...auth, Host: 'evil.example.com' } });
  assert.equal(r.status, 403);
});

test('/bridge/* rejects cross-site fetches', async () => {
  const r = await raw('/bridge/folders', { headers: { ...auth, 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(r.status, 403);
});

test('/bridge/folders works with a valid token and the app origin', async () => {
  const r = await raw('/bridge/folders', { headers: { ...auth, Origin: base } });
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(JSON.parse(r.body).folders));
});

test('/bridge/logtail returns redacted lines for authorized callers only', async () => {
  const r = await raw('/bridge/logtail', { headers: auth });
  assert.equal(r.status, 200);
  const { lines } = JSON.parse(r.body);
  assert.ok(Array.isArray(lines));
  assert.ok(lines.length <= 42);
  assert.doesNotMatch(lines.join('\n'), /good-token/);
});

test('unknown /bridge route is 404 for authorized callers', async () => {
  const r = await raw('/bridge/does-not-exist', { headers: auth });
  assert.equal(r.status, 404);
});
