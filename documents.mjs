// Documentos propios: PDF, DOCX, TXT, MD y CSV adjuntos al chat.
// - POST   /bridge/doc?name=archivo.pdf   cuerpo en bruto (máx. 25 MB): guarda y extrae el texto.
// - GET    /bridge/doc/<id>               el archivo original (para el visor de PDF).
// - GET    /bridge/doc/<id>/text          el texto extraído.
// - DELETE /bridge/doc/<id>               quitar un adjunto que no se llegó a enviar.
// - Herramienta read_document {id, from_page, to_page, offset, max_chars}.
// Los documentos viven en data/docs/<id>/, con id = 24 cifras hexadecimales
// aleatorias: nunca se construye una ruta con texto que venga del cliente.
import fs from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import zlib from 'node:zlib';
import { pdfToText, ToolError } from './tools.mjs';
import { L } from './lang.mjs';

const MAX_UPLOAD = 25 * 1024 * 1024;
const MAX_TEXT_CHARS = 8 * 1024 * 1024;
const MAX_PDF_PAGES_TOTAL = 3000;
const EXTRACT_TIMEOUT_MS = 90_000;
const INLINE_CHARS = 12_000;          // por debajo, el texto va dentro del mensaje
const PREVIEW_CHARS = 400_000;        // lo que recibe el cliente para la comprobación de privacidad
const READ_DEFAULT_CHARS = 30_000;
const READ_MAX_CHARS = 60_000;
const READ_MAX_PAGES = 30;
const ID_RE = /^[a-f0-9]{24}$/;

// Extensión -> tipo. El tipo de la petición debe ser uno de CONTENT_TYPES y el
// contenido debe coincidir con la extensión (cabecera %PDF, zip con word/document.xml, texto sin NUL).
const KINDS = {
  '.pdf': { kind: 'pdf', mime: 'application/pdf' },
  '.docx': { kind: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  '.txt': { kind: 'txt', mime: 'text/plain; charset=utf-8' },
  '.md': { kind: 'md', mime: 'text/markdown; charset=utf-8' },
  '.markdown': { kind: 'md', mime: 'text/markdown; charset=utf-8' },
  '.csv': { kind: 'csv', mime: 'text/csv; charset=utf-8' },
};
const CONTENT_TYPES = new Set([
  'application/octet-stream', 'application/pdf', 'application/x-pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain', 'text/markdown', 'text/x-markdown', 'text/csv', 'application/csv', 'application/vnd.ms-excel',
]);

function withTimeout(promise, ms, msg) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new ToolError(msg)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

// ---------- Lector mínimo de ZIP (solo lo necesario para DOCX) ----------
const MAX_ENTRY_BYTES = 64 * 1024 * 1024; // contra «zip bombs»

export function readZipEntry(buf, wanted) {
  const minEocd = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minEocd; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ToolError(L('El archivo DOCX está dañado (no es un ZIP válido).', 'The DOCX file is damaged (not a valid ZIP).'));
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  let p = buf.readUInt32LE(eocd + 16);
  if (p === 0xffffffff || p + cdSize > buf.length) throw new ToolError(L('Formato ZIP no admitido (ZIP64 o dañado).', 'Unsupported ZIP format (ZIP64 or damaged).'));
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) break;
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (name !== wanted) continue;
    if (flags & 1) throw new ToolError(L('El DOCX está cifrado.', 'The DOCX is encrypted.'));
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new ToolError(L('El archivo DOCX está dañado.', 'The DOCX file is damaged.'));
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (start + compSize > buf.length) throw new ToolError(L('El archivo DOCX está dañado.', 'The DOCX file is damaged.'));
    if (size > MAX_ENTRY_BYTES) throw new ToolError(L('El DOCX es demasiado grande por dentro.', 'The DOCX is too large inside.'));
    const data = buf.subarray(start, start + compSize);
    if (method === 0) return Buffer.from(data);
    if (method === 8) {
      try { return zlib.inflateRawSync(data, { maxOutputLength: MAX_ENTRY_BYTES }); }
      catch { throw new ToolError(L('No se pudo descomprimir el DOCX.', 'Could not decompress the DOCX.')); }
    }
    throw new ToolError(L('Compresión del DOCX no admitida.', 'Unsupported DOCX compression.'));
  }
  return null;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeXml(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    }
    return ENTITIES[e] ?? m;
  });
}

// word/document.xml -> texto: un párrafo por línea; cada fila de tabla en una
// línea con las celdas separadas por « | ».
export function docxXmlToText(xml) {
  const body = xml.replace(/<w:(?:instrText|delText)\b[^>]*>[\s\S]*?<\/w:(?:instrText|delText)>/g, '')
    .replace(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/g, '');
  const out = [];
  const rows = []; // pila de tablas anidadas: { cells, cell }
  let para = '';
  const re = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>|<(\/?)w:(p|tc|tr)\b[^>]*?(\/?)>/g;
  let m;
  while ((m = re.exec(body))) {
    if (m[1] !== undefined) { para += decodeXml(m[1]); continue; }
    if (m[2] === 'tab') { para += '\t'; continue; }
    if (m[2]) { para += '\n'; continue; }
    const closing = m[3] === '/' || m[5] === '/';
    const tag = m[4];
    const row = rows[rows.length - 1];
    if (tag === 'tr' && !closing) rows.push({ cells: [], cell: [] });
    else if (tag === 'tr') { const r = rows.pop(); if (r) (rows.length ? rows[rows.length - 1].cell : out).push(r.cells.join(' | ')); }
    else if (tag === 'tc' && closing && row) { row.cells.push(row.cell.join(' ').trim()); row.cell = []; }
    else if (tag === 'p' && closing) { (row ? row.cell : out).push(para); para = ''; }
  }
  if (para) out.push(para);
  return out.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function extractPdf(buf) {
  if (buf.subarray(0, 1024).indexOf('%PDF-') < 0) throw new ToolError(L('El archivo no es un PDF válido.', 'The file is not a valid PDF.'));
  const parts = [];
  let total = 0, next = 1, chars = 0, note;
  for (;;) {
    // Copia nueva en cada llamada: pdf.js puede quedarse con el búfer.
    const r = await pdfToText(new Uint8Array(buf), next, 40);
    total = r.total_pages;
    parts.push(r.content);
    chars += r.content.length;
    const marks = [...r.content.matchAll(/\[p\. (\d+)\]\n/g)];
    const last = marks.length ? Number(marks[marks.length - 1][1]) : next;
    if (r.note && /escaneado|scanned/i.test(r.note) && !note) note = r.note.split(/(?<=\.)\s/)[0];
    if (last >= total) break;
    if (last >= MAX_PDF_PAGES_TOTAL || chars >= MAX_TEXT_CHARS) { note = L(`Solo se extrajeron las primeras ${last} páginas.`, `Only the first ${last} pages were extracted.`); break; }
    next = last + 1;
  }
  return { text: parts.join('\n\n'), pages: total, note };
}

function extractDocx(buf) {
  if (buf.readUInt32LE(0) !== 0x04034b50) throw new ToolError(L('El archivo no es un DOCX válido.', 'The file is not a valid DOCX.'));
  const xml = readZipEntry(buf, 'word/document.xml');
  if (!xml) throw new ToolError(L('El archivo no es un DOCX válido (falta word/document.xml).', 'The file is not a valid DOCX (word/document.xml is missing).'));
  return { text: docxXmlToText(xml.toString('utf8')) };
}

function extractPlain(buf) {
  const n = Math.min(buf.length, 64 * 1024);
  for (let i = 0; i < n; i++) if (buf[i] === 0) throw new ToolError(L('El archivo parece binario, no de texto.', 'The file looks binary, not text.'));
  let text = buf.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return { text: text.replace(/\r\n?/g, '\n') };
}

function safeName(raw) {
  const base = String(raw || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').trim();
  return base.slice(-200) || 'documento';
}

function splitPages(text) {
  const out = [];
  const re = /\[p\. (\d+)\]\n/g;
  let m, last = null;
  while ((m = re.exec(text))) {
    if (last) out.push({ page: last.page, start: last.start, end: m.index });
    last = { page: Number(m[1]), start: m.index };
  }
  if (last) out.push({ page: last.page, start: last.start, end: text.length });
  return out;
}

export function createDocuments({ dataDir }) {
  const root = path.join(dataDir, 'docs');
  mkdirSync(root, { recursive: true });
  const dirOf = (id) => {
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new ToolError(L('Identificador de documento no válido.', 'Invalid document id.'));
    return path.join(root, id);
  };
  const textCache = new Map(); // id -> texto (los últimos usados)

  async function loadMeta(id) {
    try { return JSON.parse(await fs.readFile(path.join(dirOf(id), 'meta.json'), 'utf8')); }
    catch (err) {
      if (err instanceof ToolError) throw err;
      throw new ToolError(L('Ese documento no existe (puede que se haya borrado).', 'That document does not exist (it may have been deleted).'));
    }
  }
  async function loadText(id) {
    if (textCache.has(id)) return textCache.get(id);
    const text = await fs.readFile(path.join(dirOf(id), 'text.txt'), 'utf8');
    textCache.set(id, text);
    if (textCache.size > 8) textCache.delete(textCache.keys().next().value);
    return text;
  }

  async function upload(req, nameParam) {
    const ctype = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!CONTENT_TYPES.has(ctype)) throw new ToolError(L('Tipo de contenido no admitido: ', 'Unsupported content type: ') + (ctype || '-'));
    const name = safeName(nameParam);
    const ext = path.extname(name).toLowerCase();
    const k = KINDS[ext];
    if (!k) throw new ToolError(L('Solo se pueden adjuntar PDF, DOCX, TXT, MD y CSV.', 'Only PDF, DOCX, TXT, MD and CSV files can be attached.'));
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > MAX_UPLOAD) throw new ToolError(L('El archivo supera 25 MB.', 'The file exceeds 25 MB.'));
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_UPLOAD) throw new ToolError(L('El archivo supera 25 MB.', 'The file exceeds 25 MB.'));
      chunks.push(c);
    }
    if (!size) throw new ToolError(L('El archivo está vacío.', 'The file is empty.'));
    const buf = Buffer.concat(chunks);

    const work = k.kind === 'pdf' ? extractPdf(buf) : Promise.resolve().then(() => (k.kind === 'docx' ? extractDocx(buf) : extractPlain(buf)));
    const ex = await withTimeout(work, EXTRACT_TIMEOUT_MS, L('La extracción del texto tardó demasiado.', 'Text extraction took too long.'));
    let text = ex.text || '';
    if (text.length > MAX_TEXT_CHARS) text = text.slice(0, MAX_TEXT_CHARS);

    const id = randomBytes(12).toString('hex');
    const dir = dirOf(id);
    await fs.mkdir(dir);
    const meta = { id, name, kind: k.kind, size, chars: text.length, ...(ex.pages ? { pages: ex.pages } : {}), ...(ex.note ? { note: ex.note } : {}), created: Date.now() };
    await fs.writeFile(path.join(dir, 'file'), buf);
    await fs.writeFile(path.join(dir, 'text.txt'), text, 'utf8');
    await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta));
    return {
      ...meta,
      inline: text.length <= INLINE_CHARS,
      text: text.slice(0, PREVIEW_CHARS),
    };
  }

  async function readDocument({ id, from_page, to_page, offset, max_chars } = {}) {
    const meta = await loadMeta(id);
    const text = await loadText(meta.id);
    const head = { id: meta.id, name: meta.name, kind: meta.kind };
    const pages = meta.kind === 'pdf' ? splitPages(text) : [];
    if (pages.length && offset == null) {
      const total = meta.pages || pages[pages.length - 1].page;
      const from = Math.min(Math.max(1, Number(from_page) || 1), total);
      const to = Math.min(total, Math.max(from, Number(to_page) || from + 9), from + READ_MAX_PAGES - 1);
      const sel = pages.filter((p) => p.page >= from && p.page <= to);
      let content = '', last = from - 1;
      for (const p of sel) {
        const block = text.slice(p.start, p.end).trim();
        if (content && content.length + block.length > READ_MAX_CHARS) break;
        content += (content ? '\n\n' : '') + block.slice(0, READ_MAX_CHARS);
        last = p.page;
      }
      return {
        ...head, total_pages: total,
        showing: L(`páginas ${from}-${last}`, `pages ${from}-${last}`),
        content,
        note: last < total ? L(`Hay más páginas: vuelve a llamar con from_page=${last + 1}. Cita las páginas como (p. N).`, `There are more pages: call again with from_page=${last + 1}. Cite pages as (p. N).`) : L('Cita las páginas como (p. N).', 'Cite pages as (p. N).'),
      };
    }
    const start = Math.min(Math.max(0, Number(offset) || 0), text.length);
    const count = Math.max(1000, Math.min(Number(max_chars) || READ_DEFAULT_CHARS, READ_MAX_CHARS));
    const end = Math.min(text.length, start + count);
    return {
      ...head, total_chars: text.length,
      showing: L(`caracteres ${start}-${end}`, `characters ${start}-${end}`),
      content: text.slice(start, end),
      note: end < text.length ? L(`Hay más texto: vuelve a llamar con offset=${end}.`, `There is more text: call again with offset=${end}.`) : undefined,
    };
  }

  // Devuelve true si atendió la petición.
  async function handle(req, res, sendJson) {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/bridge/doc' && req.method === 'POST') {
      sendJson(res, 200, await upload(req, u.searchParams.get('name')));
      return true;
    }
    const m = u.pathname.match(/^\/bridge\/doc\/([^/]+)(\/text)?$/);
    if (!m) return false;
    const id = m[1];
    const meta = await loadMeta(id);
    if (req.method === 'DELETE' && !m[2]) {
      await fs.rm(dirOf(meta.id), { recursive: true, force: true });
      textCache.delete(meta.id);
      sendJson(res, 200, { ok: true });
      return true;
    }
    if (req.method !== 'GET') return false;
    if (m[2]) {
      sendJson(res, 200, { ...meta, text: await loadText(meta.id) });
      return true;
    }
    const body = await fs.readFile(path.join(dirOf(meta.id), 'file'));
    const ext = Object.entries(KINDS).find(([, v]) => v.kind === meta.kind);
    res.writeHead(200, {
      'Content-Type': ext ? ext[1].mime : 'application/octet-stream',
      'Content-Length': body.length,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, max-age=3600',
    });
    res.end(body);
    return true;
  }

  // Guardar un PDF generado por BridgeAI (latex.mjs): mismo almacén y mismo visor que los adjuntos.
  async function saveFile(name, buf) {
    const n = safeName(name);
    const k = KINDS[path.extname(n).toLowerCase()];
    if (!k || k.kind !== 'pdf') throw new ToolError('saveFile: solo PDF');
    let ex = { text: '' };
    try { ex = await withTimeout(extractPdf(buf), 20_000, 'timeout'); } catch { /* sin texto: el visor sigue funcionando */ }
    const text = (ex.text || '').slice(0, MAX_TEXT_CHARS);
    const id = randomBytes(12).toString('hex');
    const dir = dirOf(id);
    await fs.mkdir(dir);
    const meta = { id, name: n, kind: 'pdf', size: buf.length, chars: text.length, ...(ex.pages ? { pages: ex.pages } : {}), generated: true, created: Date.now() };
    await fs.writeFile(path.join(dir, 'file'), buf);
    await fs.writeFile(path.join(dir, 'text.txt'), text, 'utf8');
    await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta));
    return meta;
  }

  const tools = {
    read_document: { mutating: false, run: (_store, args) => readDocument(args || {}) },
  };
  return { handle, tools, readDocument, saveFile };
}
