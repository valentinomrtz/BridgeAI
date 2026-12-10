// Descarga de artículos en PDF a Documentos\BridgeAI\AAAA_MM_DD\.
// - Automático solo desde fuentes de acceso abierto legales (OpenAlex, Unpaywall, arXiv,
//   repositorios): las URLs salen de esas APIs, nunca del modelo, y se descargan con la
//   protección SSRF de web.mjs.
// - Sci-Hub (www.sci-hub.box) exige una verificación humana («¿Eres un robot?») en cada DOI,
//   así que no se consulta de forma automática: el cliente ofrece abrirlo en el navegador y
//   luego «Importar desde Descargas» mueve ese PDF a la carpeta del día.
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, copyFileSync, unlinkSync, openSync, readSync, closeSync, statSync } from 'node:fs';
import { readdir, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ToolError } from './tools.mjs';
import { L } from './lang.mjs';
import { cleanDoi } from './academic.mjs';
import { download, UA_BROWSER } from './web.mjs';

export const SCIHUB_BASE = 'https://www.sci-hub.box/';
const IMPORT_WINDOW_MS = 30 * 60 * 1000; // «Importar» solo mira PDFs descargados en la última media hora
const MAX_INDEX = 2000;

// Carpeta del día en formato Año_Mes_Dia (hora local).
export function dayFolder(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}_${p(d.getMonth() + 1)}_${p(d.getDate())}`;
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
// Nombre de archivo legible y válido en Windows: «Apellido 2020 - Título.pdf».
export function pdfFileName({ doi, title, authors, year } = {}) {
  const first = Array.isArray(authors) ? authors[0] : String(authors || '').split(/[;,]/)[0];
  // «Apellido, Nombre» (Crossref, Zenodo) o «Nombre Apellido» (OpenAlex).
  const f = String(first || '').trim();
  const family = (f.includes(',') ? f.split(',')[0].trim() : f.split(/\s+/).pop()) || '';
  const head = [family, year].filter(Boolean).join(' ');
  let base = [head, String(title || '').trim()].filter(Boolean).join(' - ') || String(doi || 'articulo');
  base = base.normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/, '');
  if (!base || RESERVED.test(base)) base = 'articulo_' + base;
  return base + '.pdf';
}

export const isPdf = (buf) => Buffer.isBuffer(buf) && buf.length > 1024 && buf.subarray(0, 1024).includes('%PDF-');

// En una página de aterrizaje (HTML), el enlace al PDF que declaran los repositorios y revistas.
export function pdfLinkInHtml(html, baseUrl) {
  const s = String(html || '').slice(0, 400_000);
  const m = s.match(/<meta[^>]+name\s*=\s*["']citation_pdf_url["'][^>]*>/i);
  const c = m && m[0].match(/content\s*=\s*["']([^"']+)["']/i);
  if (!c) return null;
  try { return new URL(c[1].replace(/&amp;/g, '&'), baseUrl).href; } catch { return null; }
}

// Documentos y Descargas reales de Windows (pueden estar redirigidas, p. ej. a OneDrive).
let foldersPromise = null;
function knownFolders() {
  if (foldersPromise) return foldersPromise;
  const home = os.homedir();
  const fallback = { documents: path.join(home, 'Documents'), downloads: path.join(home, 'Downloads') };
  if (process.platform !== 'win32') return (foldersPromise = Promise.resolve(fallback));
  const ps = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetFolderPath('MyDocuments'); (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path";
  foldersPromise = new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 15000, windowsHide: true }, (err, out) => {
      const [doc, dl] = String(out || '').split(/\r?\n/).map((x) => x.trim());
      resolve({ documents: !err && doc && path.isAbsolute(doc) ? doc : fallback.documents, downloads: !err && dl && path.isAbsolute(dl) ? dl : fallback.downloads });
    });
  });
  return foldersPromise;
}

export function createPapers({ dataDir, academic, baseDir, downloadsDir, fetcher = download, opener } = {}) {
  const indexFile = dataDir ? path.join(dataDir, 'papers.json') : null;
  let index = {};
  try { if (indexFile) index = JSON.parse(readFileSync(indexFile, 'utf8')) || {}; } catch { index = {}; }

  async function base() {
    if (process.env.BRIDGEAI_PAPERS_DIR) return process.env.BRIDGEAI_PAPERS_DIR;
    if (baseDir) return baseDir;
    return path.join((await knownFolders()).documents, 'BridgeAI');
  }
  async function downloads() {
    return downloadsDir || process.env.BRIDGEAI_DOWNLOADS_DIR || (await knownFolders()).downloads;
  }

  function saveIndex() {
    if (!indexFile) return;
    const keys = Object.keys(index);
    if (keys.length > MAX_INDEX) for (const k of keys.slice(0, keys.length - MAX_INDEX)) delete index[k];
    try {
      mkdirSync(path.dirname(indexFile), { recursive: true });
      writeFileSync(indexFile + '.tmp', JSON.stringify(index));
      renameSync(indexFile + '.tmp', indexFile);
    } catch { /* el índice es solo una ayuda para no duplicar */ }
  }

  // Carpeta del día: se crea solo cuando de verdad se guarda algo.
  async function todayDir() {
    const dir = path.join(await base(), dayFolder());
    mkdirSync(dir, { recursive: true });
    return dir;
  }
  function freeName(dir, name) {
    let file = path.join(dir, name);
    for (let i = 2; existsSync(file); i++) file = path.join(dir, name.replace(/\.pdf$/, ` (${i}).pdf`));
    return file;
  }
  // Escritura sin pisar nada: si otro archivo ocupa el nombre entre medias, se prueba el siguiente.
  async function writeNew(dir, name, data) {
    for (let tries = 0; ; tries++) {
      const file = freeName(dir, name);
      try { await writeFile(file, data, { flag: 'wx' }); return file; } catch (e) { if (e.code !== 'EEXIST' || tries > 20) throw e; }
    }
  }
  const inside = (root, target) => { const rel = path.relative(root, target); return !(rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)); };
  function head(file, n = 1024) {
    const fd = openSync(file, 'r');
    try { const b = Buffer.alloc(n); return b.subarray(0, readSync(fd, b, 0, n, 0)); } finally { closeSync(fd); }
  }
  async function info(file, extra) {
    const root = await base();
    return { ok: true, path: file, file: path.basename(file), dir: path.dirname(file), folder: path.relative(path.dirname(root), path.dirname(file)), ...extra };
  }

  // Un candidato: PDF directo o página con citation_pdf_url (se sigue una vez).
  async function tryUrl(url) {
    for (let hop = 0; hop < 2 && url; hop++) {
      const r = await fetcher(url, UA_BROWSER).catch(() => null);
      if (!r || r.status !== 200 || r.truncated) return null;
      if (isPdf(r.body)) return r.body;
      if (!/html/.test(r.type || '')) return null;
      url = pdfLinkInHtml(r.body.toString('utf8'), r.url || url);
    }
    return null;
  }

  async function fetchPaper(body) {
    body ||= {};
    const doi = cleanDoi(body.doi);
    if (!doi) throw new ToolError(L('Este artículo no tiene DOI: no se puede buscar su PDF.', 'This paper has no DOI: its PDF cannot be looked up.'));
    const prev = index[doi];
    if (prev && existsSync(prev) && inside(path.resolve(await base()), path.resolve(prev))) return info(prev, { already: true, doi });

    const candidates = [];
    const own = String(body.oa_pdf || '');
    if (/^https?:\/\//i.test(own)) candidates.push({ url: own, source: L('acceso abierto', 'open access') });
    for (const c of academic?.pdfLocations ? await academic.pdfLocations(doi).catch(() => []) : []) {
      if (!candidates.some((x) => x.url === c.url)) candidates.push(c);
    }
    for (const c of candidates.slice(0, 8)) {
      const pdf = await tryUrl(c.url);
      if (!pdf) continue;
      const file = await writeNew(await todayDir(), pdfFileName({ ...body, doi }), pdf);
      index[doi] = file;
      saveIndex();
      return info(file, { doi, source: c.source, bytes: pdf.length });
    }
    return {
      ok: false,
      doi,
      reason: candidates.length ? 'oa_failed' : 'not_oa',
      tried: candidates.length,
      oa_url: candidates[0]?.url,
      scihub: SCIHUB_BASE + doi,
      dir: path.join(await base(), dayFolder()),
    };
  }

  // Mueve a la carpeta del día el PDF más reciente de Descargas (p. ej. el bajado de Sci-Hub).
  async function importLatest(body) {
    body ||= {};
    const dl = await downloads();
    let names;
    try { names = await readdir(dl); } catch { throw new ToolError(L('No se encuentra la carpeta Descargas: ', 'The Downloads folder was not found: ') + dl); }
    let best = null;
    for (const n of names) {
      if (!/\.pdf$/i.test(n)) continue;
      const full = path.join(dl, n);
      const st = await stat(full).catch(() => null);
      if (!st?.isFile() || Date.now() - st.mtimeMs > IMPORT_WINDOW_MS) continue;
      if (!best || st.mtimeMs > best.mtime) best = { full, mtime: st.mtimeMs };
    }
    if (!best) throw new ToolError(L('No hay ningún PDF descargado en los últimos 30 minutos en ', 'There is no PDF downloaded in the last 30 minutes in ') + dl);
    if (!head(best.full).includes('%PDF-')) throw new ToolError(L('El último archivo descargado no es un PDF válido.', 'The latest downloaded file is not a valid PDF.'));
    const doi = cleanDoi(body.doi);
    const file = freeName(await todayDir(), pdfFileName({ ...body, doi }));
    try { renameSync(best.full, file); } catch { copyFileSync(best.full, file); try { unlinkSync(best.full); } catch { /* queda la copia en Descargas */ } }
    if (doi) { index[doi] = file; saveIndex(); }
    return info(file, { doi, source: L('Descargas', 'Downloads'), from: path.basename(best.full) });
  }

  // Abrir en el Explorador: la carpeta del día o un PDF ya guardado (solo dentro de la carpeta BridgeAI).
  async function reveal(body) {
    body ||= {};
    const root = path.resolve(await base());
    const target = body.path ? path.resolve(String(body.path)) : path.join(root, dayFolder());
    if (!inside(root, target)) throw new ToolError(L('Ruta fuera de la carpeta de documentos de BridgeAI.', 'Path outside the BridgeAI documents folder.'));
    // Sin ruta: la carpeta de hoy si ya existe; si no, la carpeta BridgeAI (no se crean carpetas de día vacías).
    if (!body.path && !existsSync(target)) { mkdirSync(root, { recursive: true }); return reveal({ path: root }); }
    const st = statSync(target, { throwIfNoEntry: false });
    if (!st) throw new ToolError(L('Ese archivo ya no existe.', 'That file no longer exists.'));
    // Solo carpetas o PDF: nunca se «abre» un ejecutable o acceso directo con el Explorador.
    if (!st.isDirectory() && !(st.isFile() && /\.pdf$/i.test(target))) throw new ToolError(L('Solo se pueden mostrar carpetas o PDF.', 'Only folders or PDFs can be shown.'));
    const isFile = st.isFile();
    if (opener) opener(target, isFile);
    else if (process.platform === 'win32') spawn('explorer.exe', [isFile ? `/select,"${target}"` : `"${target}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref(); // las rutas de Windows no admiten comillas
    else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [isFile ? path.dirname(target) : target], { detached: true, stdio: 'ignore' }).unref();
    return { ok: true, path: target };
  }

  async function handle(req, readBody, send) {
    const url = new URL(req.url, 'http://x').pathname;
    if (!url.startsWith('/bridge/papers')) return undefined;
    if (url === '/bridge/papers' && req.method === 'GET') {
      const root = await base();
      return send(200, { dir: root, today: path.join(root, dayFolder()), scihub: SCIHUB_BASE });
    }
    if (req.method !== 'POST') return undefined;
    if (url === '/bridge/papers/download') return send(200, await fetchPaper(await readBody(req, 64 * 1024)));
    if (url === '/bridge/papers/import') return send(200, await importLatest(await readBody(req, 64 * 1024)));
    if (url === '/bridge/papers/open') return send(200, await reveal(await readBody(req, 16 * 1024)));
    return undefined;
  }

  return { handle, fetchPaper, importLatest, reveal, base };
}
