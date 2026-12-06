// Herramientas de archivos de BridgeAI. Todo acceso queda limitado a las
// carpetas que el usuario autoriza en Ajustes (y a lo que cuelga de ellas).
import fs from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fetchUrl } from './web.mjs';
import { L } from './lang.mjs';

const IS_WIN = process.platform === 'win32';
const MAX_READ_BYTES = 512 * 1024;
const MAX_READ_LINES = 2000;
const MAX_WRITE_BYTES = 2 * 1024 * 1024;
const MAX_LIST_ENTRIES = 400;
const MAX_SEARCH_RESULTS = 100;
const MAX_SEARCH_FILES = 8000;
const SKIP_DIRS = new Set(['node_modules', '.git', '$RECYCLE.BIN', 'System Volume Information', '__pycache__', '.venv']);

export class ToolError extends Error {}

// ---------- Configuración (carpetas permitidas) ----------
export function createConfigStore(dataDir) {
  const file = path.join(dataDir, 'config.json');
  mkdirSync(dataDir, { recursive: true });
  let config = { folders: [] };
  try { config = { folders: [], ...JSON.parse(readFileSync(file, 'utf8')) }; } catch { /* primera vez */ }
  return {
    get folders() { return [...config.folders]; },
    async setFolders(list) {
      const clean = [];
      for (const raw of list) {
        const p = String(raw || '').trim().replace(/^"(.*)"$/, '$1');
        if (!p) continue;
        if (!path.isAbsolute(p)) throw new ToolError(L(`"${p}" no es una ruta completa (por ejemplo C:\\Users\\Tu\\Desktop).`, `"${p}" is not a full path (for example C:\\Users\\You\\Desktop).`));
        let real;
        try { real = await fs.realpath(p); } catch { throw new ToolError(L(`La carpeta "${p}" no existe.`, `The folder "${p}" does not exist.`)); }
        const st = await fs.stat(real);
        if (!st.isDirectory()) throw new ToolError(L(`"${p}" es un archivo, no una carpeta.`, `"${p}" is a file, not a folder.`));
        if (!clean.some((c) => same(c, real))) clean.push(real);
      }
      config.folders = clean;
      writeFileSync(file, JSON.stringify(config, null, 2));
      return this.folders;
    },
  };
}

const norm = (p) => (IS_WIN ? p.toLowerCase() : p);
const same = (a, b) => norm(path.resolve(a)) === norm(path.resolve(b));

function inside(root, target) {
  const rel = path.relative(norm(root), norm(target));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// Resuelve una ruta y verifica que cae dentro de una carpeta permitida,
// también después de seguir enlaces simbólicos y uniones.
async function resolveSafe(store, input, { mustExist = true } = {}) {
  const roots = store.folders;
  if (!roots.length) throw new ToolError(L('No hay carpetas autorizadas. El usuario debe añadir alguna en Ajustes.', 'There are no authorized folders. The user must add one in Settings.'));
  if (typeof input !== 'string' || !input.trim()) throw new ToolError(L('Falta la ruta.', 'The path is missing.'));
  const raw = input.trim().replace(/^"(.*)"$/, '$1');
  const abs = path.resolve(path.isAbsolute(raw) ? raw : path.join(roots[0], raw));

  let real;
  try {
    real = await fs.realpath(abs);
  } catch {
    if (mustExist) throw new ToolError(L(`No existe: ${abs}`, `Does not exist: ${abs}`));
    // Para algo que se va a crear: resolver el antepasado más cercano que exista.
    let dir = path.dirname(abs);
    const rest = [path.basename(abs)];
    for (;;) {
      try { real = path.join(await fs.realpath(dir), ...rest); break; }
      catch {
        const up = path.dirname(dir);
        if (up === dir) throw new ToolError(L(`Ruta no válida: ${abs}`, `Invalid path: ${abs}`));
        rest.unshift(path.basename(dir));
        dir = up;
      }
    }
  }
  const root = roots.find((r) => inside(r, real));
  if (!root) throw new ToolError(L(`Acceso denegado: ${abs} está fuera de las carpetas autorizadas (${roots.join('; ')}).`, `Access denied: ${abs} is outside the authorized folders (${roots.join('; ')}).`));
  return { path: real, root, isRoot: same(root, real) };
}

function looksBinary(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

async function readText(p) {
  const st = await fs.stat(p);
  if (st.isDirectory()) throw new ToolError(L(`${p} es una carpeta. Usa list_directory.`, `${p} is a folder. Use list_directory.`));
  const buf = await fs.readFile(p);
  if (looksBinary(buf)) throw new ToolError(L(`${path.basename(p)} es un archivo binario (${path.extname(p) || 'sin extensión'}); solo puedo leer archivos de texto (.md, .txt, código, .csv, .json…) y PDF.`, `${path.basename(p)} is a binary file (${path.extname(p) || 'no extension'}); I can only read text files (.md, .txt, code, .csv, .json…) and PDFs.`));
  let text = buf.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return { text, size: st.size };
}

// ---------- PDF ----------
const MAX_PDF_PAGES = 40;
let pdfjs = null; // se carga solo la primera vez que hace falta

async function readPdf(p, startPage, maxPages) {
  return pdfToText(new Uint8Array(await fs.readFile(p)), startPage, maxPages);
}

export async function pdfToText(data, startPage = 1, maxPages = MAX_PDF_PAGES) {
  pdfjs ??= await import('pdfjs-dist/legacy/build/pdf.mjs');
  let doc;
  try {
    doc = await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false, verbosity: 0 }).promise;
  } catch (err) {
    if (err?.name === 'PasswordException') throw new ToolError(L('El PDF está protegido con contraseña.', 'The PDF is password protected.'));
    throw new ToolError(L('No se pudo abrir el PDF: ', 'Could not open the PDF: ') + (err?.message || err));
  }
  try {
    const total = doc.numPages;
    const start = Math.min(Math.max(1, Number(startPage) || 1), total);
    const end = Math.min(total, start - 1 + Math.max(1, Math.min(Number(maxPages) || MAX_PDF_PAGES, MAX_PDF_PAGES)));
    const parts = [];
    let chars = 0, bytes = 0, lastPage = start - 1;
    for (let n = start; n <= end; n++) {
      const tc = await (await doc.getPage(n)).getTextContent();
      const text = tc.items.map((i) => (i.str ?? '') + (i.hasEOL ? '\n' : '')).join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      const block = `[p. ${n}]\n${text}`; // marcador citable: el modelo puede citar «p. N»
      bytes += Buffer.byteLength(block);
      if (bytes > MAX_READ_BYTES && parts.length) break;
      parts.push(block);
      chars += text.length;
      lastPage = n;
    }
    const pagesRead = lastPage - start + 1;
    const scanned = chars < pagesRead * 15;
    return {
      total_pages: total,
      showing: L(`páginas ${start}-${lastPage}`, `pages ${start}-${lastPage}`),
      content: parts.join('\n\n'),
      note: [
        scanned ? L('Apenas hay texto: probablemente es un PDF escaneado (imágenes). No puedo leer el texto de imágenes.', 'There is hardly any text: this is probably a scanned PDF (images). I cannot read text inside images.') : '',
        lastPage < total ? L(`Hay más páginas: vuelve a llamar con start_page=${lastPage + 1}.`, `There are more pages: call again with start_page=${lastPage + 1}.`) : '',
      ].filter(Boolean).join(' ') || undefined,
    };
  } finally {
    doc.destroy();
  }
}

const fmtSize = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB');

function wildcard(pattern) {
  const re = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp('^' + re + '$', 'i');
}

async function* walk(dir, depth, maxDepth) {
  let entries;
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
  entries.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
  for (const e of entries) {
    const full = path.join(dir, e.name);
    yield { entry: e, full, depth };
    if (e.isDirectory() && !SKIP_DIRS.has(e.name) && depth < maxDepth) yield* walk(full, depth + 1, maxDepth);
  }
}

function sendToRecycleBin(p, isDir) {
  return new Promise((resolve, reject) => {
    const method = isDir ? 'DeleteDirectory' : 'DeleteFile';
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::${method}($env:BRIDGEAI_TARGET, 'OnlyErrorDialogs', 'SendToRecycleBin')`],
    { env: { ...process.env, BRIDGEAI_TARGET: p }, windowsHide: true });
    let err = '';
    ps.stderr.on('data', (d) => { err += d; });
    ps.on('error', reject);
    ps.on('close', (code) => (code === 0 ? resolve() : reject(new ToolError(L('No se pudo enviar a la Papelera: ', 'Could not send to the Recycle Bin: ') + err.trim()))));
  });
}

// ---------- Herramientas ----------
// mutating: requiere la aprobación del usuario (el cliente muestra la vista previa).
export const TOOLS = {
  list_allowed_folders: {
    mutating: false,
    async run(store) {
      return { folders: store.folders };
    },
  },

  list_directory: {
    mutating: false,
    async run(store, { path: p, recursive = false, max_depth = 3 }) {
      const t = await resolveSafe(store, p);
      const st = await fs.stat(t.path);
      if (!st.isDirectory()) throw new ToolError(L(`${t.path} es un archivo, no una carpeta.`, `${t.path} is a file, not a folder.`));
      const maxDepth = recursive ? Math.max(0, Math.min(Number(max_depth) || 3, 6)) - 1 : 0;
      const out = [];
      let truncated = false;
      for await (const { entry, full, depth } of walk(t.path, 0, maxDepth)) {
        if (out.length >= MAX_LIST_ENTRIES) { truncated = true; break; }
        const rel = path.relative(t.path, full);
        if (entry.isDirectory()) out.push(`${'  '.repeat(depth)}[${L('carpeta', 'folder')}] ${rel}`);
        else {
          let size = '';
          try { size = fmtSize((await fs.stat(full)).size); } catch { /* sin acceso */ }
          out.push(`${'  '.repeat(depth)}${rel}${size ? '  (' + size + ')' : ''}`);
        }
      }
      return { path: t.path, entries: out, truncated, note: truncated ? L(`Mostrando las primeras ${MAX_LIST_ENTRIES} entradas.`, `Showing the first ${MAX_LIST_ENTRIES} entries.`) : undefined };
    },
  },

  read_file: {
    mutating: false,
    async run(store, { path: p, start_line = 1, max_lines = MAX_READ_LINES, start_page = 1, max_pages = MAX_PDF_PAGES }) {
      const t = await resolveSafe(store, p);
      if (path.extname(t.path).toLowerCase() === '.pdf') {
        const st = await fs.stat(t.path);
        if (st.size > 100 * 1024 * 1024) throw new ToolError(L('El PDF es demasiado grande (más de 100 MB).', 'The PDF is too large (over 100 MB).'));
        return { path: t.path, ...(await readPdf(t.path, start_page, max_pages)) };
      }
      const { text, size } = await readText(t.path);
      if (size > 20 * 1024 * 1024) throw new ToolError(L('El archivo es demasiado grande (más de 20 MB).', 'The file is too large (over 20 MB).'));
      const lines = text.split(/\r?\n/);
      const start = Math.max(1, Number(start_line) || 1);
      const count = Math.max(1, Math.min(Number(max_lines) || MAX_READ_LINES, MAX_READ_LINES));
      let slice = lines.slice(start - 1, start - 1 + count).join('\n');
      let cut = false;
      if (Buffer.byteLength(slice) > MAX_READ_BYTES) { slice = slice.slice(0, MAX_READ_BYTES); cut = true; }
      const end = Math.min(lines.length, start - 1 + count);
      return {
        path: t.path,
        total_lines: lines.length,
        showing: L(`líneas ${start}-${end}`, `lines ${start}-${end}`),
        content: slice,
        note: end < lines.length || cut ? L(`Hay más contenido: vuelve a llamar con start_line=${end + 1}.`, `There is more content: call again with start_line=${end + 1}.`) : undefined,
      };
    },
  },

  search_files: {
    mutating: false,
    async run(store, { path: p, name_pattern, content }) {
      const t = await resolveSafe(store, p);
      if (!name_pattern && !content) throw new ToolError(L('Indica name_pattern o content.', 'Provide name_pattern or content.'));
      const nameRe = name_pattern ? wildcard(name_pattern.includes('*') || name_pattern.includes('?') ? name_pattern : `*${name_pattern}*`) : null;
      const needle = content ? String(content).toLowerCase() : null;
      const results = [];
      let scanned = 0;
      for await (const { entry, full } of walk(t.path, 0, 12)) {
        if (results.length >= MAX_SEARCH_RESULTS || scanned >= MAX_SEARCH_FILES) break;
        if (entry.isDirectory()) {
          if (!needle && nameRe?.test(entry.name)) results.push({ path: full, type: L('carpeta', 'folder') });
          continue;
        }
        scanned++;
        if (nameRe && !nameRe.test(entry.name)) continue;
        if (!needle) { results.push({ path: full }); continue; }
        try {
          const st = await fs.stat(full);
          if (st.size > 2 * 1024 * 1024) continue;
          const buf = await fs.readFile(full);
          if (looksBinary(buf)) continue;
          const lines = buf.toString('utf8').split(/\r?\n/);
          const hits = [];
          lines.forEach((l, i) => { if (hits.length < 5 && l.toLowerCase().includes(needle)) hits.push(`${i + 1}: ${l.trim().slice(0, 200)}`); });
          if (hits.length) results.push({ path: full, matches: hits });
        } catch { /* ilegible */ }
      }
      return { results, truncated: results.length >= MAX_SEARCH_RESULTS || scanned >= MAX_SEARCH_FILES };
    },
  },

  write_file: {
    mutating: true,
    async preview(store, { path: p, content }) {
      if (typeof content !== 'string') throw new ToolError(L('Falta content.', 'content is missing.'));
      if (Buffer.byteLength(content) > MAX_WRITE_BYTES) throw new ToolError(L('El contenido supera 2 MB.', 'The content exceeds 2 MB.'));
      const t = await resolveSafe(store, p, { mustExist: false });
      let before = null;
      if (existsSync(t.path)) {
        const st = await fs.stat(t.path);
        if (st.isDirectory()) throw new ToolError(L(`${t.path} es una carpeta.`, `${t.path} is a folder.`));
        before = (await readText(t.path)).text;
      }
      return { action: before === null ? L('Crear archivo', 'Create file') : L('Sobrescribir archivo', 'Overwrite file'), path: t.path, before, after: content };
    },
    async run(store, args) {
      const pv = await this.preview(store, args);
      await fs.mkdir(path.dirname(pv.path), { recursive: true });
      await fs.writeFile(pv.path, args.content, 'utf8');
      return { ok: true, path: pv.path, created: pv.before === null, bytes: Buffer.byteLength(args.content) };
    },
  },

  edit_file: {
    mutating: true,
    async preview(store, { path: p, old_text, new_text, replace_all = false }) {
      if (typeof old_text !== 'string' || !old_text) throw new ToolError(L('Falta old_text.', 'old_text is missing.'));
      if (typeof new_text !== 'string') throw new ToolError(L('Falta new_text.', 'new_text is missing.'));
      const t = await resolveSafe(store, p);
      const before = (await readText(t.path)).text;
      // Tolerar diferencias de saltos de línea entre el modelo y el archivo.
      const crlf = before.includes('\r\n');
      const fix = (s) => (crlf ? s.replace(/\r?\n/g, '\r\n') : s.replace(/\r\n/g, '\n'));
      const oldT = fix(old_text), newT = fix(new_text);
      const count = before.split(oldT).length - 1;
      if (count === 0) throw new ToolError(L('old_text no aparece en el archivo. Léelo otra vez con read_file y copia el texto exacto.', 'old_text does not appear in the file. Read it again with read_file and copy the exact text.'));
      if (count > 1 && !replace_all) throw new ToolError(L(`old_text aparece ${count} veces. Añade más contexto para que sea único o usa replace_all=true.`, `old_text appears ${count} times. Add more context so it is unique, or use replace_all=true.`));
      const after = replace_all ? before.split(oldT).join(newT) : before.replace(oldT, () => newT);
      return { action: L('Modificar archivo', 'Edit file'), path: t.path, before, after, replacements: replace_all ? count : 1 };
    },
    async run(store, args) {
      const pv = await this.preview(store, args);
      await fs.writeFile(pv.path, pv.after, 'utf8');
      return { ok: true, path: pv.path, replacements: pv.replacements };
    },
  },

  create_folder: {
    mutating: true,
    async preview(store, { path: p }) {
      const t = await resolveSafe(store, p, { mustExist: false });
      if (existsSync(t.path)) throw new ToolError(L(`Ya existe: ${t.path}`, `Already exists: ${t.path}`));
      return { action: L('Crear carpeta', 'Create folder'), path: t.path };
    },
    async run(store, args) {
      const pv = await this.preview(store, args);
      await fs.mkdir(pv.path, { recursive: true });
      return { ok: true, path: pv.path };
    },
  },

  move_path: {
    mutating: true,
    async preview(store, { from, to }) {
      const a = await resolveSafe(store, from);
      if (a.isRoot) throw new ToolError(L('No se puede mover una carpeta autorizada completa.', 'An entire authorized folder cannot be moved.'));
      const b = await resolveSafe(store, to, { mustExist: false });
      if (existsSync(b.path)) throw new ToolError(L(`El destino ya existe: ${b.path}`, `The destination already exists: ${b.path}`));
      return { action: L('Mover / renombrar', 'Move / rename'), path: a.path, to: b.path };
    },
    async run(store, args) {
      const pv = await this.preview(store, args);
      await fs.mkdir(path.dirname(pv.to), { recursive: true });
      await fs.rename(pv.path, pv.to);
      return { ok: true, from: pv.path, to: pv.to };
    },
  },

  delete_path: {
    mutating: true,
    async preview(store, { path: p }) {
      const t = await resolveSafe(store, p);
      if (t.isRoot) throw new ToolError(L('No se puede borrar una carpeta autorizada completa.', 'An entire authorized folder cannot be deleted.'));
      const st = await fs.stat(t.path);
      return { action: st.isDirectory() ? L('Enviar carpeta a la Papelera', 'Send folder to the Recycle Bin') : L('Enviar archivo a la Papelera', 'Send file to the Recycle Bin'), path: t.path, isDir: st.isDirectory() };
    },
    async run(store, args) {
      const pv = await this.preview(store, args);
      await sendToRecycleBin(pv.path, pv.isDir);
      return { ok: true, path: pv.path, note: L('Enviado a la Papelera de reciclaje.', 'Sent to the Recycle Bin.') };
    },
  },
};

// Herramientas que no tocan archivos: no necesitan carpetas autorizadas.
TOOLS.fetch_url = {
  mutating: false,
  run: (_store, args) => fetchUrl(args || {}),
};

// ---------- verify_quote: ¿aparece la cita literalmente en el documento? ----------
const MAX_VQ_FETCH_CALLS = 8;

// Normaliza para comparar: guiones de fin de línea, comillas, guiones, espacios y mayúsculas.
function normQuote(s) {
  return String(s ?? '').normalize('NFKC')
    .replace(/­/g, '')
    .replace(/(\p{L})[-‐‑]\s*\n\s*(\p{L})/gu, '$1$2')
    .replace(/[‘’‚‛′`´]/g, "'")
    .replace(/[“”„‟″«»]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}
const looseKey = (s) => normQuote(s).replace(/[^\p{L}\p{N}]+/gu, '');

function levenshtein(a, b) {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

// Trozos {page, text} de un contenido que lleva marcadores "[p. N]" (PDF).
function splitPages(content) {
  const out = [];
  const re = /\[p\. (\d+)\]\n/g;
  let m, last = null;
  while ((m = re.exec(content))) {
    if (last) out.push({ page: last.page, text: content.slice(last.end, m.index) });
    last = { page: Number(m[1]), end: re.lastIndex };
  }
  if (last) out.push({ page: last.page, text: content.slice(last.end) });
  return out.length ? out : [{ page: null, text: content }];
}

async function loadQuoteSource(store, source) {
  const src = String(source || '').trim();
  if (!src) throw new ToolError(L('Falta source (ruta de archivo o URL).', 'source is missing (file path or URL).'));
  const segs = [];
  if (/^https?:\/\//i.test(src)) {
    // Misma ruta (y mismas comprobaciones de seguridad) que fetch_url.
    let start_char = 0, start_page = 1, calls = 0;
    for (;;) {
      const r = await fetchUrl({ url: src, start_char, start_page, max_chars: 60000 });
      calls++;
      if (r.type === 'pdf') {
        const pages = splitPages(r.content || '');
        segs.push(...pages);
        const lastP = pages[pages.length - 1]?.page ?? start_page;
        if (lastP >= r.total_pages || calls >= MAX_VQ_FETCH_CALLS) return { segs, truncated: lastP < r.total_pages, label: r.url };
        start_page = lastP + 1;
      } else {
        segs.push({ page: null, text: r.content || '' });
        const end = start_char + (r.content || '').length;
        if (end >= r.total_chars || calls >= MAX_VQ_FETCH_CALLS || !r.content) return { segs, truncated: end < r.total_chars, label: r.url };
        start_char = end;
      }
    }
  }
  const t = await resolveSafe(store, src);
  if (path.extname(t.path).toLowerCase() === '.pdf') {
    const st = await fs.stat(t.path);
    if (st.size > 100 * 1024 * 1024) throw new ToolError(L('El PDF es demasiado grande (más de 100 MB).', 'The PDF is too large (over 100 MB).'));
    let start = 1;
    for (;;) {
      const r = await readPdf(t.path, start, MAX_PDF_PAGES);
      const pages = splitPages(r.content || '');
      segs.push(...pages);
      const lastP = pages[pages.length - 1]?.page ?? start;
      if (lastP >= r.total_pages) return { segs, truncated: false, label: t.path };
      start = lastP + 1;
    }
  }
  const { text, size } = await readText(t.path);
  if (size > 20 * 1024 * 1024) throw new ToolError(L('El archivo es demasiado grande (más de 20 MB).', 'The file is too large (over 20 MB).'));
  return { segs: [{ page: null, text }], truncated: false, label: t.path };
}

function verifyQuoteIn(segs, quote) {
  const q = normQuote(quote);
  const qLoose = looseKey(quote);
  // Texto unido con el desplazamiento de cada trozo, para citas que cruzan de página.
  let joined = '';
  const starts = [];
  for (const s of segs) { starts.push({ at: joined.length, page: s.page }); joined += normQuote(s.text) + ' '; }
  const pageAt = (pos) => { let pg = null; for (const x of starts) { if (x.at <= pos) pg = x.page; else break; } return pg; };
  const excerpt = (pos, len) => joined.slice(Math.max(0, pos), pos + len).trim();

  const idx = joined.indexOf(q);
  if (idx >= 0) {
    const p1 = pageAt(idx), p2 = pageAt(idx + q.length - 1);
    return { found: true, match: 'exact', similarity: 1, page: p1, ...(p2 !== p1 ? { page_end: p2 } : {}), excerpt: excerpt(idx, q.length) };
  }
  if (qLoose.length >= 8) {
    for (const s of segs) {
      if (looseKey(s.text).includes(qLoose)) return { found: true, match: 'loose', similarity: 0.98, page: s.page, note: L('Coincide salvo diferencias de puntuación o espaciado.', 'Matches apart from punctuation or spacing differences.') };
    }
  }
  // Coincidencia aproximada: ventana deslizante de palabras con más solapamiento.
  const qw = q.split(' ').filter(Boolean);
  const dw = joined.split(' ');
  const n = qw.length;
  if (!n || dw.length < 1) return { found: false, match: 'none', similarity: 0 };
  const need = new Map();
  for (const w of qw) need.set(w, (need.get(w) || 0) + 1);
  const have = new Map();
  let score = 0, best = -1, bestAt = 0;
  const add = (w, d) => {
    if (!need.has(w)) return;
    const c = have.get(w) || 0;
    if (d > 0 && c < need.get(w)) score++;
    if (d < 0 && c <= need.get(w)) score--;
    have.set(w, c + d);
  };
  for (let i = 0; i < dw.length; i++) {
    add(dw[i], 1);
    if (i >= n) add(dw[i - n], -1);
    const start = Math.max(0, i - n + 1);
    if (score > best) { best = score; bestAt = start; }
  }
  const win = dw.slice(bestAt, bestAt + n).join(' ');
  let offset = 0;
  for (let i = 0; i < bestAt; i++) offset += dw[i].length + 1;
  const sim = win.length <= 3000 && q.length <= 3000 ? 1 - levenshtein(q, win) / Math.max(q.length, win.length) : best / n;
  const similarity = Math.round(Math.max(0, sim) * 100) / 100;
  const close = similarity >= 0.5;
  return {
    found: false,
    match: close ? 'approximate' : 'none',
    similarity,
    ...(close ? { page: pageAt(offset), closest_text: win.slice(0, 600) } : {}),
  };
}

TOOLS.verify_quote = {
  mutating: false,
  async run(store, { quote, source } = {}) {
    if (typeof quote !== 'string' || !quote.trim()) throw new ToolError(L('Falta la cita (quote).', 'The quote is missing.'));
    const { segs, truncated, label } = await loadQuoteSource(store, source);
    const r = verifyQuoteIn(segs, quote);
    const notes = [];
    if (r.found) notes.push(r.page != null ? L(`La cita aparece en el documento (p. ${r.page}).`, `The quote appears in the document (p. ${r.page}).`) : L('La cita aparece en el documento.', 'The quote appears in the document.'));
    else if (r.match === 'approximate') notes.push(L('La cita NO aparece literalmente; hay un pasaje parecido (closest_text). No la presentes como cita textual: corrígela o parafrasea.', 'The quote does NOT appear verbatim; there is a similar passage (closest_text). Do not present it as a literal quote: fix it or paraphrase.'));
    else notes.push(L('La cita no aparece en el documento leído.', 'The quote does not appear in the document that was read.'));
    if (truncated) notes.push(L('Solo se pudo leer el principio del documento; la cita podría estar más adelante.', 'Only the beginning of the document could be read; the quote might be further on.'));
    return { source: label, ...r, note: notes.join(' ') };
  },
};

export async function runTool(store, name, args, mode) {
  const tool = TOOLS[name];
  if (!tool) throw new ToolError(L(`Herramienta desconocida: ${name}`, `Unknown tool: ${name}`));
  if (mode === 'preview') {
    if (!tool.mutating) return { readOnly: true };
    return tool.preview(store, args || {});
  }
  return tool.run(store, args || {});
}
