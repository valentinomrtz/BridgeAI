// LaTeX: compilar documentos con Tectonic y verlos como PDF dentro de BridgeAI.
//
// Tectonic (https://tectonic-typesetting.github.io) es un motor TeX/LaTeX de un solo
// ejecutable. No viene con BridgeAI: se descarga solo si el usuario lo confirma, desde la
// versión publicada en GitHub por el proyecto, y se comprueba con un SHA-256 fijado aquí.
// Se guarda en data/tools/tectonic/ (ejecutable y caché de paquetes LaTeX).
//
// Rutas (las sirve server.mjs dentro de /bridge, con la misma autorización):
//   GET  /bridge/latex/status    { installed, version, platform, supported, size, installing }
//   POST /bridge/latex/install   descarga, verifica y descomprime Tectonic
//   POST /bridge/latex/compile   { files: { "main.tex": "...", "refs.bib": "..." }, main, name }
//                                -> { ok, docId, name, errors: [{file,line,message}], warnings, log }
//
// La compilación va en modo restringido (--untrusted: sin \write18 ni otras funciones
// inseguras), en una carpeta temporal nueva que se borra al terminar, con límite de tiempo.
// La primera vez Tectonic descarga de internet los paquetes LaTeX que necesita (de su
// servidor de paquetes, relay.fullyjustified.net) y los guarda en la caché; después
// funciona sin conexión con los paquetes ya usados.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { L } from './lang.mjs';
import { ToolError } from './tools.mjs';

// 0.17.0 es la última versión estable (crates.io: max_stable_version). Se descartó 0.15.0:
// su BibTeX (recién portado a Rust) falla con biblatex («You can't mess with entries here»)
// y las citas salen sin autor. Las sumas se calcularon con los archivos oficiales.
export const TECTONIC_VERSION = '0.17.0';
const RELEASE = 'https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40' + TECTONIC_VERSION + '/';
export const ASSETS = {
  'win32-x64': { file: 'tectonic-0.17.0-x86_64-pc-windows-msvc.zip', size: 21060223, sha256: 'f61ce51f0b0ade1015b7de7ef368541c5424e9756ecbd0d7af97d6d48030845f' },
  'linux-x64': { file: 'tectonic-0.17.0-x86_64-unknown-linux-musl.tar.gz', size: 10151914, sha256: '8533d07f9ccbd7a65824b9e0459041bca34af1eb33daba48f59215593753a3b7' },
  'linux-arm64': { file: 'tectonic-0.17.0-aarch64-unknown-linux-musl.tar.gz', size: 9926834, sha256: 'b10954a95404f3ab2328d2fa59a5ebab8e657f893fab096f98be8db7c0c979b8' },
  'darwin-x64': { file: 'tectonic-0.17.0-x86_64-apple-darwin.tar.gz', size: 21790177, sha256: '7c90ef5b6ddb1eb1937e4337add5237b79338e4b9676459fa91187d24d6cdf80' },
  'darwin-arm64': { file: 'tectonic-0.17.0-aarch64-apple-darwin.tar.gz', size: 21704674, sha256: 'a3f1cac7c5678f01661a92212f58480ae3b0634115d880dbc59e2953ded45667' },
};

const COMPILE_TIMEOUT_MS = 120_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
export const LIMITS = { files: 20, fileBytes: 1024 * 1024, totalBytes: 4 * 1024 * 1024 };
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.(tex|bib|bst|bbx|cbx|cls|sty|clo|cfg|def|csv|dat|txt)$/;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i; // nombres prohibidos en Windows

// ---------- Partes puras (con pruebas en test/latex.test.mjs) ----------

// Valida los archivos que manda el cliente. Devuelve { files: [[nombre, texto]], main } o lanza ToolError.
export function validateFiles(files, main) {
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw new ToolError(L('Faltan los archivos del documento.', 'The document files are missing.'));
  const entries = Object.entries(files);
  if (!entries.length) throw new ToolError(L('Faltan los archivos del documento.', 'The document files are missing.'));
  if (entries.length > LIMITS.files) throw new ToolError(L(`Demasiados archivos (máximo ${LIMITS.files}).`, `Too many files (maximum ${LIMITS.files}).`));
  let total = 0;
  const seen = new Set();
  for (const [name, text] of entries) {
    if (!validName(name)) throw new ToolError(L('Nombre de archivo no permitido: ', 'File name not allowed: ') + String(name).slice(0, 80));
    if (seen.has(name.toLowerCase())) throw new ToolError(L('Nombre de archivo repetido: ', 'Duplicate file name: ') + name);
    seen.add(name.toLowerCase());
    if (typeof text !== 'string') throw new ToolError(L('El contenido de «' + name + '» no es texto.', 'The content of "' + name + '" is not text.'));
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes > LIMITS.fileBytes) throw new ToolError(L(`«${name}» supera 1 MB.`, `"${name}" exceeds 1 MB.`));
    total += bytes;
  }
  if (total > LIMITS.totalBytes) throw new ToolError(L('Los archivos suman más de 4 MB.', 'The files add up to more than 4 MB.'));
  const m = main == null || main === '' ? (files['main.tex'] != null ? 'main.tex' : entries.find(([n]) => n.endsWith('.tex'))?.[0]) : main;
  if (typeof m !== 'string' || !m.endsWith('.tex') || !Object.hasOwn(files, m)) throw new ToolError(L('Falta el archivo .tex principal.', 'The main .tex file is missing.'));
  for (const [name, text] of entries) {
    const bad = unsafeInclude(text);
    if (bad) throw new ToolError(L(`«${name}» intenta leer un archivo fuera del documento (${bad}). Solo se pueden usar los archivos del propio documento.`, `"${name}" tries to read a file outside the document (${bad}). Only the document's own files can be used.`));
  }
  return { files: entries, main: m };
}

export function validName(name) {
  return typeof name === 'string' && NAME_RE.test(name) && !RESERVED.test(name.split('.')[0]);
}

// Defensa adicional al modo restringido: Tectonic deja leer rutas absolutas del disco
// (\input{/etc/...} o \input{C:/Users/...}). Se rechazan rutas absolutas, con «..» o con ~
// en las órdenes que leen archivos, y las lecturas de bajo nivel (\openin, \read).
const READ_CMD = /\\(?:input|include|InputIfFileExists|IfFileExists|includegraphics|includepdf|lstinputlisting|verbatiminput|VerbatimInput|inputminted|addbibresource|bibliography|subfile|import|subimport|usepackage|RequirePackage|documentclass|LoadClass)\s*(?:\[[^\]]*\]\s*)*\{([^}]*)\}/g;
export function unsafeInclude(text) {
  const src = String(text).replace(/(^|[^\\])%.*$/gm, '$1'); // sin comentarios
  const low = src.match(/\\(?:openin|openout|write18)(?![a-zA-Z@])/);
  if (low) return low[0];
  for (const m of src.matchAll(READ_CMD)) {
    for (const p of m[1].split(',')) {
      const s = p.trim();
      if (/^(?:[a-zA-Z]:|[\\/~])|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(s)) return s;
    }
  }
  return '';
}

// Errores del registro de TeX (.log) y de la salida de Tectonic.
// - En el .log: «! Mensaje» y, unas líneas después, «l.N ...».
// - En la salida: «error: main.tex:4: Undefined control sequence».
const clean = (m) => String(m || '').replace(/\s+/g, ' ').trim().replace(/^(?:!\s*)+/, '').replace(/\.{2,}$/, '.').slice(0, 300);

export function parseLog(log, stderr = '', mainName = 'main.tex') {
  const errors = [];
  const add = (e) => {
    const message = clean(e.message);
    if (!message) return;
    if (errors.some((x) => x.message === message && (x.line === e.line || x.line == null || e.line == null))) return;
    errors.push({ file: e.file || null, line: e.line ?? null, message });
  };
  for (const raw of String(stderr).split(/\r?\n/)) {
    const m = raw.match(/^error: (?:(.+?\.(?:tex|sty|cls|bbx|cbx|def|bib)):(\d+): )?(.+)$/);
    if (!m) continue;
    const msg = m[3].trim();
    // Mensajes genéricos de Tectonic que no dicen nada al usuario.
    if (/^halted on potentially-recoverable error|^something bad happened inside|^the \w+ engine had an unrecoverable error|^caused by: halted/i.test(msg)) continue;
    add({ file: m[1] ? path.basename(m[1]) : null, line: m[2] ? Number(m[2]) : null, message: msg });
  }
  const lines = String(log).split(/\r?\n/);
  for (let i = 0; i < lines.length && errors.length < 20; i++) {
    const m = lines[i].match(/^! (.*)$/);
    if (!m) continue;
    let message = m[1].replace(/^(?:!\s*)+/, '');
    // Mensajes que siguen en la línea siguiente (p. ej. «! LaTeX Error: File `x.sty' not found.»).
    if (!/[.!)]\s*$/.test(message) && lines[i + 1] && !/^(l\.\d+|\s*$)/.test(lines[i + 1])) message += ' ' + lines[i + 1].trim();
    let line = null;
    for (let j = i + 1; j < Math.min(lines.length, i + 30); j++) {
      const l = lines[j].match(/^l\.(\d+)/);
      if (l) { line = Number(l[1]); break; }
      if (/^! /.test(lines[j])) break;
    }
    const same = errors.find((x) => x.line === line && (message.includes(x.message.replace(/\.$/, '')) || x.message.includes(message.replace(/\.$/, ''))));
    if (same) { if (message.length > same.message.length) same.message = clean(message); continue; }
    add({ file: null, line, message });
  }
  if (!errors.length) {
    const fatal = lines.find((l) => /^!/.test(l)) || String(stderr).split(/\r?\n/).find((l) => /^error:/.test(l) && !/halted on/.test(l));
    if (fatal) add({ message: fatal.replace(/^(!|error:)\s*/, '') });
  }
  const warnings = [];
  for (const l of lines) {
    const w = l.match(/^(?:LaTeX|Package \w+) Warning: (.*)$/);
    if (w && !/inputenc package ignored|Using fall-back BibTeX/i.test(w[1]) && warnings.length < 10 && !warnings.includes(w[1])) warnings.push(w[1].slice(0, 200));
  }
  for (const e of errors) if (e.file == null && e.line != null) e.file = mainName;
  return { errors, warnings };
}

// Un trozo del registro alrededor del primer error (o el final), para mostrarlo plegado.
export function logExcerpt(log, max = 40) {
  const lines = String(log).split(/\r?\n/);
  const i = lines.findIndex((l) => /^! /.test(l));
  const part = i >= 0 ? lines.slice(Math.max(0, i - 8), i + 12) : lines.slice(-max);
  return part.join('\n').slice(0, 6000);
}

// ---------- Módulo ----------

const platformKey = () => process.platform + '-' + process.arch;

function run(cmd, args, opts) {
  return new Promise((ok) => {
    execFile(cmd, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024, ...opts }, (err, stdout, stderr) => ok({ err, stdout: String(stdout || ''), stderr: String(stderr || '') }));
  });
}

export function createLatex({ dataDir, root, documents }) {
  const base = path.join(dataDir, 'tools', 'tectonic');
  const binDir = path.join(base, 'bin');
  const cacheDir = path.join(base, 'cache');
  const exe = path.join(binDir, process.platform === 'win32' ? 'tectonic.exe' : 'tectonic');
  const infoFile = path.join(base, 'installed.json');
  const asset = ASSETS[platformKey()] || null;
  let installing = null; // { phase, received, total }
  let queue = Promise.resolve();

  async function status() {
    let info = null;
    try { info = JSON.parse(await fs.readFile(infoFile, 'utf8')); } catch { /* no instalado */ }
    const installed = !!info && existsSync(exe);
    return {
      installed,
      version: installed ? info.version : null,
      latest: TECTONIC_VERSION,
      outdated: installed && info.version !== TECTONIC_VERSION,
      platform: platformKey(),
      supported: !!asset,
      size: asset?.size || null,
      source: asset ? RELEASE + asset.file : null,
      installing,
    };
  }

  async function install() {
    if (!asset) throw new ToolError(L('Tectonic no tiene versión oficial para este sistema (' + platformKey() + ').', 'Tectonic has no official build for this system (' + platformKey() + ').'));
    if (installing) throw new ToolError(L('Ya se está instalando.', 'Already installing.'));
    installing = { phase: 'download', received: 0, total: asset.size };
    const work = path.join(base, 'download');
    try {
      await fs.rm(work, { recursive: true, force: true });
      await fs.mkdir(path.join(work, 'x'), { recursive: true });
      let res;
      try {
        res = await fetch(RELEASE + asset.file, { headers: { 'User-Agent': 'BridgeAI' }, redirect: 'follow', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
      } catch (err) {
        throw new ToolError(L('No se pudo descargar Tectonic desde GitHub: ', 'Could not download Tectonic from GitHub: ') + (err.cause?.code || err.message));
      }
      if (!res.ok || !res.body) throw new ToolError(L('GitHub respondió ', 'GitHub replied ') + res.status + L(' al descargar Tectonic.', ' while downloading Tectonic.'));
      const hash = createHash('sha256');
      const chunks = [];
      for await (const c of res.body) {
        installing.received += c.length;
        if (installing.received > asset.size * 1.5) throw new ToolError(L('La descarga es mayor de lo esperado; se cancela.', 'The download is larger than expected; cancelled.'));
        hash.update(c);
        chunks.push(c);
      }
      const digest = hash.digest('hex');
      if (digest !== asset.sha256) throw new ToolError(L('La descarga de Tectonic no supera la comprobación de integridad (SHA-256 distinto). No se ha instalado nada.', 'The Tectonic download failed the integrity check (SHA-256 mismatch). Nothing was installed.'));
      installing.phase = 'extract';
      const archive = path.join(work, asset.file);
      await fs.writeFile(archive, Buffer.concat(chunks));
      // Igual que update.mjs: en Windows 10/11, el tar del sistema (bsdtar) abre ZIP.
      const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
      const r = await run(tar, [asset.file.endsWith('.zip') ? '-xf' : '-xzf', archive, '-C', path.join(work, 'x')], { cwd: work, timeout: 120_000 });
      if (r.err) throw new ToolError(L('No se pudo descomprimir Tectonic: ', 'Could not unpack Tectonic: ') + (r.stderr.split('\n')[0] || r.err.message));
      const name = path.basename(exe);
      const got = path.join(work, 'x', name);
      if (!existsSync(got)) throw new ToolError(L('El archivo descargado no contiene ', 'The download does not contain ') + name);
      if (process.platform !== 'win32') await fs.chmod(got, 0o755);
      const v = await run(got, ['--version'], { timeout: 30_000 });
      if (v.err || !v.stdout.includes(TECTONIC_VERSION)) throw new ToolError(L('Tectonic no arranca en este equipo: ', 'Tectonic does not start on this computer: ') + (v.stderr.split('\n')[0] || v.err?.message || v.stdout.slice(0, 100)));
      await fs.mkdir(binDir, { recursive: true });
      await fs.rm(exe, { force: true });
      await fs.rename(got, exe);
      await fs.writeFile(infoFile, JSON.stringify({ version: TECTONIC_VERSION, file: asset.file, sha256: digest, installed: new Date().toISOString() }, null, 2));
      return status();
    } finally {
      installing = null;
      await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function compileNow(body) {
    const st = await status();
    if (!st.installed) throw new ToolError(L('Tectonic no está instalado.', 'Tectonic is not installed.'));
    const { files, main } = validateFiles(body?.files, body?.main);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bridgeai-latex-'));
    try {
      for (const [name, text] of files) await fs.writeFile(path.join(dir, name), text, 'utf8');
      await fs.mkdir(cacheDir, { recursive: true });
      const started = Date.now();
      const r = await run(exe, ['-X', 'compile', '--untrusted', '--keep-logs', main], {
        cwd: dir,
        timeout: COMPILE_TIMEOUT_MS,
        killSignal: 'SIGKILL',
        env: { ...process.env, TECTONIC_CACHE_DIR: cacheDir, TECTONIC_UNTRUSTED_MODE: '1' },
      });
      const stem = main.replace(/\.tex$/, '');
      const log = await fs.readFile(path.join(dir, stem + '.log'), 'utf8').catch(() => '');
      const pdf = await fs.readFile(path.join(dir, stem + '.pdf')).catch(() => null);
      const { errors, warnings } = parseLog(log, r.stderr, main);
      const seconds = Math.round((Date.now() - started) / 100) / 10;
      if (r.err?.killed || (r.err && r.err.signal)) {
        return { ok: false, errors: [{ file: null, line: null, message: L(`La compilación tardó más de ${COMPILE_TIMEOUT_MS / 1000} s y se detuvo. Si es la primera vez, puede que aún esté descargando paquetes: vuelve a intentarlo.`, `Compilation took longer than ${COMPILE_TIMEOUT_MS / 1000} s and was stopped. If this is the first time it may still be downloading packages: try again.`) }], warnings, log: logExcerpt(log), seconds };
      }
      if (r.err || !pdf) {
        const net = /failed to (?:open|download|fetch|connect)|error sending request|dns error|connection (?:refused|reset)|timed out|network/i.test(r.stderr) && !errors.some((e) => e.line != null);
        if (net) errors.unshift({ file: null, line: null, message: L('No se pudieron descargar los paquetes LaTeX necesarios. La primera compilación de cada paquete necesita internet (servidor de paquetes de Tectonic).', 'Could not download the required LaTeX packages. The first compilation with each package needs internet (Tectonic package server).') });
        if (!errors.length) errors.push({ file: null, line: null, message: (r.stderr.split(/\r?\n/).filter((l) => /^error/.test(l)).pop() || r.err?.message || L('La compilación falló.', 'Compilation failed.')).replace(/^error:\s*/, '') });
        return { ok: false, errors, warnings, log: logExcerpt(log || r.stderr), seconds };
      }
      const display = String(body?.name || '').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '').trim().slice(0, 80).replace(/\.pdf$/i, '') || stem;
      const meta = await documents.saveFile(display + '.pdf', pdf);
      return { ok: true, docId: meta.id, name: meta.name, pages: meta.pages || null, size: pdf.length, errors: [], warnings, log: logExcerpt(log), seconds };
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  // Una compilación cada vez (la caché de paquetes es compartida).
  function compile(body) {
    const p = queue.then(() => compileNow(body));
    queue = p.catch(() => {});
    return p;
  }

  async function handle(req, readBody, send) {
    const p = req.url.split('?')[0];
    if (!p.startsWith('/bridge/latex/')) return undefined;
    if (p === '/bridge/latex/status' && req.method === 'GET') return send(200, await status());
    if (p === '/bridge/latex/install' && req.method === 'POST') return send(200, await install());
    if (p === '/bridge/latex/compile' && req.method === 'POST') return send(200, await compile(await readBody(req, 6 * 1024 * 1024)));
    return send(404, { error: L('No encontrado', 'Not found') });
  }

  return { handle, status, install, compile, paths: { base, exe, cacheDir } };
}
