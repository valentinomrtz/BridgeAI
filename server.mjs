// BridgeAI: sirve la interfaz del chat y reenvía /api y /v1 a FreeLLMAPI.
// Sin dependencias: solo módulos de Node.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfigStore, runTool, ToolError, TOOLS } from './tools.mjs';
import { createFeatures, handleFeatures } from './features.mjs';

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
      // El sandbox de run_javascript: sin red ni nada que cargar de fuera.
      ...(pathname === '/sandbox-worker.js' ? { 'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-eval'" } : {}),
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No encontrado');
  }
}

// ---------- Herramientas de archivos (/bridge/*) ----------
const store = createConfigStore(join(dirname(fileURLToPath(import.meta.url)), 'data'));
// Habilidades y memoria: rutas /bridge/skills* y /bridge/memory*, y herramientas use_skill y memory.
const features = createFeatures({ builtinDir: join(dirname(fileURLToPath(import.meta.url)), 'skills'), dataDir: join(dirname(fileURLToPath(import.meta.url)), 'data') });
Object.assign(TOOLS, features.tools);
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const sessionCache = new Map(); // token -> caduca (ms)

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

// Solo la propia ventana de BridgeAI, con una sesión válida de FreeLLMAPI,
// puede usar las herramientas: ni otras webs abiertas en el navegador ni
// dominios que apunten a 127.0.0.1 (DNS rebinding).
async function authorize(req) {
  if (!ALLOWED_HOSTS.has(req.headers.host || '')) return 'Host no permitido';
  const origin = req.headers.origin;
  if (origin && !ALLOWED_HOSTS.has(origin.replace(/^https?:\/\//, ''))) return 'Origen no permitido';
  if (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) return 'Petición entre sitios no permitida';
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return 'Falta la sesión';
  if ((sessionCache.get(token) || 0) > Date.now()) return null;
  try {
    const r = await fetch(new URL('/api/auth/status', UPSTREAM), { headers: { Authorization: 'Bearer ' + token } });
    const s = await r.json();
    if (!s.authenticated) return 'Sesión no válida';
  } catch {
    return 'FreeLLMAPI no responde';
  }
  sessionCache.set(token, Date.now() + 60_000);
  return null;
}

async function readBody(req, limit = 4 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new ToolError('Petición demasiado grande');
    chunks.push(c);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

async function bridge(req, res) {
  const denied = await authorize(req);
  if (denied) return sendJson(res, 403, { error: denied });
  try {
    if (req.url === '/bridge/folders' && req.method === 'GET') return sendJson(res, 200, { folders: store.folders });
    if (req.url === '/bridge/folders' && req.method === 'PUT') {
      const body = await readBody(req);
      return sendJson(res, 200, { folders: await store.setFolders(Array.isArray(body.folders) ? body.folders : []) });
    }
    if (req.url === '/bridge/tool' && req.method === 'POST') {
      const { name, args, mode } = await readBody(req);
      const result = await runTool(store, name, args, mode === 'preview' ? 'preview' : 'run');
      return sendJson(res, 200, { result });
    }
    if (await handleFeatures(features, req, readBody, (status, body) => (sendJson(res, status, body), true)) !== undefined) return;
    sendJson(res, 404, { error: 'No encontrado' });
  } catch (err) {
    const known = err instanceof ToolError || err instanceof SyntaxError;
    const msg = known ? err.message
      : err.code === 'EACCES' || err.code === 'EPERM' ? 'Windows ha denegado el acceso a ese archivo o carpeta.'
      : err.code === 'EBUSY' ? 'El archivo está abierto o bloqueado por otro programa.'
      : 'Error: ' + (err.message || String(err));
    sendJson(res, 400, { error: msg });
  }
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/bridge/')) return bridge(req, res);
  if (req.url.startsWith('/api/') || req.url.startsWith('/v1/')) return proxy(req, res);
  if (req.url === '/freechat-health') { res.writeHead(200).end('ok'); return; }
  serveStatic(req, res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`BridgeAI en http://127.0.0.1:${PORT} -> ${UPSTREAM.origin}`);
});
