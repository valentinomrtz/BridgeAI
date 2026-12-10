// BridgeAI: sirve la interfaz del chat y reenvía /api y /v1 a FreeLLMAPI.
// Sin dependencias: solo módulos de Node.
import { createIcon } from './icon.mjs';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfigStore, runTool, ToolError, TOOLS } from './tools.mjs';
import { createFeatures, handleFeatures } from './features.mjs';
import { L, withLang } from './lang.mjs';
import { createUpdater } from './update.mjs';
import { createAcademic } from './academic.mjs';
import { createDocuments } from './documents.mjs';
import { createLatex } from './latex.mjs';
import { createPapers } from './papers.mjs';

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
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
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
    const en = String(req.headers['x-bridgeai-lang'] || '').toLowerCase().startsWith('en');
    res.end(JSON.stringify({ error: { message: en ? 'FreeLLMAPI is not responding at ' + UPSTREAM.origin + '. Is it running?' : 'FreeLLMAPI no responde en ' + UPSTREAM.origin + '. ¿Está arrancado?', type: 'upstream_unreachable' } }));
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
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
  }
}

// ---------- Herramientas de archivos (/bridge/*) ----------
const store = createConfigStore(join(dirname(fileURLToPath(import.meta.url)), 'data'));
// Habilidades y memoria: rutas /bridge/skills* y /bridge/memory*, y herramientas use_skill y memory.
const features = createFeatures({ builtinDir: join(dirname(fileURLToPath(import.meta.url)), 'skills'), dataDir: join(dirname(fileURLToPath(import.meta.url)), 'data') });
// Actualizaciones desde GitHub: /bridge/update.
const ROOT_DIR = dirname(fileURLToPath(import.meta.url));
const updater = createUpdater({ root: ROOT_DIR, dataDir: join(ROOT_DIR, 'data'), logDir: join(ROOT_DIR, 'logs') });
Object.assign(TOOLS, features.tools);
// Fuentes académicas: herramientas search_papers, get_paper, verify_references… y /bridge/academic.
const academic = createAcademic({ dataDir: join(ROOT_DIR, 'data') });
Object.assign(TOOLS, academic.tools);
// Documentos adjuntos (PDF, DOCX, TXT, MD, CSV): /bridge/doc y herramienta read_document.
const documents = createDocuments({ dataDir: join(ROOT_DIR, 'data') });
Object.assign(TOOLS, documents.tools);
// LaTeX con Tectonic (descarga bajo demanda): /bridge/latex/*.
const latex = createLatex({ dataDir: join(ROOT_DIR, 'data'), root: ROOT_DIR, documents });
// PDFs de artículos en Documentos\BridgeAI\AAAA_MM_DD: /bridge/papers*.
const papers = createPapers({ dataDir: join(ROOT_DIR, 'data'), academic });
const iconApi = createIcon({ dataDir: join(ROOT_DIR, 'data'), root: ROOT_DIR });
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
  if (!ALLOWED_HOSTS.has(req.headers.host || '')) return L('Host no permitido', 'Host not allowed');
  const origin = req.headers.origin;
  if (origin && !ALLOWED_HOSTS.has(origin.replace(/^https?:\/\//, ''))) return L('Origen no permitido', 'Origin not allowed');
  if (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) return L('Petición entre sitios no permitida', 'Cross-site request not allowed');
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return L('Falta la sesión', 'Missing session');
  if ((sessionCache.get(token) || 0) > Date.now()) return null;
  try {
    const r = await fetch(new URL('/api/auth/status', UPSTREAM), { headers: { Authorization: 'Bearer ' + token } });
    const s = await r.json();
    if (!s.authenticated) return L('Sesión no válida', 'Invalid session');
  } catch {
    return L('FreeLLMAPI no responde', 'FreeLLMAPI is not responding');
  }
  sessionCache.set(token, Date.now() + 60_000);
  return null;
}

async function readBody(req, limit = 4 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new ToolError(L('Petición demasiado grande', 'Request too large'));
    chunks.push(c);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

// Últimas líneas de los registros del servidor, sin claves, tokens ni emails (para «Avisar de un fallo»).
function redactLog(line) {
  return line
    .replace(/Bearer\s+[\w.~+\/=-]+/gi, 'Bearer [oculto]')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/\b(?:sk|gsk|pk|ghp|gho|github_pat|xox[bp]|AIza)[\w-]{8,}/g, '[clave]')
    .replace(/\b[A-Fa-f0-9]{32,}\b|\b[\w-]{40,}\b/g, '[oculto]')
    .replace(/((?:api[_-]?key|token|secret|password|authorization)["']?\s*[:=]\s*)\S+/gi, '$1[oculto]')
    .slice(0, 300);
}
async function logTail(max = 40) {
  const out = [];
  for (const name of ['freechat.err.log', 'freechat.log']) {
    try {
      const text = await readFile(join(ROOT_DIR, 'logs', name), 'utf8');
      const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(-Math.ceil(max / 2));
      if (lines.length) out.push('[' + name + ']', ...lines.map(redactLog));
    } catch { /* sin registro */ }
  }
  return out.slice(-max - 2);
}

// Revisión de estilo y gramática: único destino externo permitido, LanguageTool (API pública).
// Solo se usa si el usuario la activa en Ajustes; el navegador no contacta con el servicio directamente.
const LANGTOOL_URL = 'https://api.languagetool.org/v2/check';
async function langTool(body) {
  const text = String(body?.text ?? '').slice(0, 20000);
  if (!text.trim()) return { matches: [] };
  const form = new URLSearchParams({ text, language: 'auto', preferredVariants: body?.lang === 'en' ? 'en-US,es-ES' : 'es-ES,en-US' });
  const r = await fetch(LANGTOOL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form,
    signal: AbortSignal.timeout(20000),
  }).catch((e) => { throw new ToolError(L('No se pudo contactar con LanguageTool: ', 'Could not reach LanguageTool: ') + (e.cause?.code || e.message)); });
  if (!r.ok) throw new ToolError(L('LanguageTool respondió ', 'LanguageTool replied ') + r.status);
  const data = await r.json().catch(() => ({}));
  return {
    language: { name: data.language?.name, detectedLanguage: { name: data.language?.detectedLanguage?.name } },
    matches: (data.matches || []).slice(0, 300).map((m) => ({
      message: m.message, shortMessage: m.shortMessage, offset: m.offset, length: m.length,
      replacements: (m.replacements || []).slice(0, 5).map((x) => ({ value: x.value })),
      rule: { id: m.rule?.id, category: { id: m.rule?.category?.id, name: m.rule?.category?.name } },
    })),
  };
}

function bridge(req, res) {
  return withLang(req.headers['x-bridgeai-lang'], () => bridgeInner(req, res));
}

async function bridgeInner(req, res) {
  const denied = await authorize(req);
  if (denied) return sendJson(res, 403, { error: denied });
  try {
    if (req.url.startsWith('/bridge/doc') && await documents.handle(req, res, sendJson)) return;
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
    if (req.url === '/bridge/langtool' && req.method === 'POST') return sendJson(res, 200, await langTool(await readBody(req, 128 * 1024)));
    if (req.url === '/bridge/logtail' && req.method === 'GET') return sendJson(res, 200, { lines: await logTail() });
    if (await updater.handle(req, (status, body) => (sendJson(res, status, body), true), server)) return;
    if (await handleFeatures(features, req, readBody, (status, body) => (sendJson(res, status, body), true)) !== undefined) return;
    if (await academic.handle(req, readBody, (status, body) => (sendJson(res, status, body), true)) !== undefined) return;
    if (await iconApi.handle(req, readBody, (status, body) => (sendJson(res, status, body), true)) !== undefined) return;
    if (await papers.handle(req, readBody, (status, body) => (sendJson(res, status, body), true)) !== undefined) return;
    if (await latex.handle(req, readBody, (status, body) => (sendJson(res, status, body), true)) !== undefined) return;
    sendJson(res, 404, { error: L('No encontrado', 'Not found') });
  } catch (err) {
    const known = err instanceof ToolError || err instanceof SyntaxError;
    const msg = known ? err.message
      : err.code === 'EACCES' || err.code === 'EPERM' ? L('Windows ha denegado el acceso a ese archivo o carpeta.', 'Windows denied access to that file or folder.')
      : err.code === 'EBUSY' ? L('El archivo está abierto o bloqueado por otro programa.', 'The file is open or locked by another program.')
      : 'Error: ' + (err.message || String(err));
    sendJson(res, 400, { error: msg });
  }
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/bridge/')) return bridge(req, res);
  if (req.url.startsWith('/api/') || req.url.startsWith('/v1/')) return proxy(req, res);
  if (req.url === '/freechat-health') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('ok'); return; }
  serveStatic(req, res);
});

// Tras una actualización, el servidor anterior tarda un momento en soltar el puerto.
let listenTries = 0;
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && ++listenTries <= 40) return setTimeout(() => server.listen(PORT, '127.0.0.1'), 250);
  throw err;
});
server.on('listening', () => console.log(`BridgeAI en http://127.0.0.1:${PORT} -> ${UPSTREAM.origin}`));
server.listen(PORT, '127.0.0.1');
