// BridgeAI: sirve la interfaz del chat y reenvía /api y /v1 a FreeLLMAPI.
// Sin dependencias: solo módulos de Node.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.FREECHAT_PORT || 3010);
const UPSTREAM = new URL(process.env.FREELLMAPI_URL || 'http://127.0.0.1:3001');
const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), 'public');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

function proxy(req, res) {
  const headers = { ...req.headers, host: UPSTREAM.host };
  delete headers.origin;
  delete headers.referer;
  delete headers.cookie;
  const upstreamReq = http.request({
    hostname: UPSTREAM.hostname,
    port: UPSTREAM.port,
    path: req.url,
    method: req.method,
    headers,
  }, (upstreamRes) => {
    const out = { ...upstreamRes.headers };
    delete out['content-security-policy'];
    res.writeHead(upstreamRes.statusCode || 502, out);
    upstreamRes.pipe(res);
  });
  upstreamReq.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
    }
    res.end(JSON.stringify({ error: { message: 'FreeLLMAPI no responde en ' + UPSTREAM.origin + '. ¿Está arrancado?', type: 'upstream_unreachable' } }));
  });
  // Si el usuario pulsa "Detener", cortar también la petición al proveedor.
  res.on('close', () => { if (!res.writableEnded) upstreamReq.destroy(); });
  req.pipe(upstreamReq);
}

async function serveStatic(req, res) {
  let pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (pathname === '/') pathname = '/index.html';
  const file = normalize(join(PUBLIC_DIR, pathname));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No encontrado');
  }
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/') || req.url.startsWith('/v1/')) return proxy(req, res);
  if (req.url === '/freechat-health') { res.writeHead(200).end('ok'); return; }
  serveStatic(req, res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`BridgeAI en http://127.0.0.1:${PORT} -> ${UPSTREAM.origin}`);
});
