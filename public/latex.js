// LaTeX en BridgeAI: los bloques ```latex / ```tex (o un documento con \documentclass) de las
// respuestas se muestran como una tarjeta «Documento LaTeX». «Ver PDF» lo compila en el
// servidor con Tectonic (latex.mjs) y abre el PDF en el panel lateral (artifacts.js openDoc),
// con pestañas Vista previa / Código y botones Descargar PDF / Descargar .tex.
// Si Tectonic no está instalado, un diálogo explica la descarga y pide confirmación.
// Si falla la compilación: lista de errores (línea + mensaje) y «Pedir al modelo que lo corrija».
// app.js llama a enhance() tras pintar cada respuesta y a systemNote(); deliver.js llama a openFiles().
(function () {
  'use strict';

  // ---------- Partes puras (test/latex.test.mjs) ----------
  const LATEX_LANGS = new Set(['latex', 'tex']);
  const LOOSE_LANGS = new Set(['', 'text', 'plaintext', 'txt']);

  function isDocument(src) { return /\\documentclass\s*(\[[^\]]*\])?\s*\{/.test(stripComments(src)); }
  function stripComments(src) { return String(src || '').replace(/(^|[^\\])%.*$/gm, '$1'); }

  // ¿Es este bloque de código un documento LaTeX que merece tarjeta?
  function isLatexBlock(lang, src) {
    const l = String(lang || '').toLowerCase();
    if (!String(src || '').trim()) return LATEX_LANGS.has(l);
    if (LATEX_LANGS.has(l)) return true;
    return LOOSE_LANGS.has(l) && isDocument(src) && /\\begin\s*\{document\}/.test(src);
  }

  const BASE_PKGS = ['amsmath', 'amssymb', 'mhchem', 'graphicx', 'booktabs', 'hyperref', 'babel', 'fontspec', 'iftex', 'fontenc', 'inputenc', 'lmodern'];

  // Un fragmento (sin \documentclass) -> documento completo con un preámbulo mínimo.
  // Las líneas \usepackage del fragmento suben al preámbulo (salvo los paquetes que ya carga).
  // Una fórmula suelta (sin texto ni entornos) va en modo matemático de bloque.
  function wrapFragment(src, lang) {
    let body = String(src || '').replace(/\r\n?/g, '\n');
    if (isDocument(body)) return body;
    const m = body.match(/\\begin\s*\{document\}([\s\S]*?)(\\end\s*\{document\}|$)/);
    const pre = [];
    if (m) { pre.push(body.slice(0, m.index)); body = m[1]; }
    const extra = [];
    body = body.replace(/^[ \t]*\\(?:usepackage|RequirePackage)\s*(\[[^\]]*\])?\s*\{([^}]*)\}[ \t]*\n?/gm, (line, opts, names) => {
      const keep = names.split(',').map((s) => s.trim()).filter((n) => n && !BASE_PKGS.includes(n));
      if (keep.length) extra.push('\\usepackage' + (opts || '') + '{' + keep.join(',') + '}');
      return '';
    });
    for (const p of pre) for (const l of p.split('\n')) {
      const u = l.match(/^\s*\\usepackage\s*(\[[^\]]*\])?\s*\{([^}]*)\}/);
      if (u) { const keep = u[2].split(',').map((s) => s.trim()).filter((n) => n && !BASE_PKGS.includes(n)); if (keep.length) extra.push('\\usepackage' + (u[1] || '') + '{' + keep.join(',') + '}'); }
      else if (/^\s*\\(newcommand|renewcommand|DeclareMathOperator|def|title|author|date)\b/.test(l)) extra.push(l.trim());
    }
    body = body.trim();
    const text = stripComments(body);
    const prose = /[A-Za-zÀ-ÿ]{3,}\s+[A-Za-zÀ-ÿ]{3,}/.test(text.replace(/\\[a-zA-Z]+\*?/g, ' ').replace(/\{[^{}]*\}/g, ' '));
    const mathOnly = text && !prose && !/\\begin\s*\{|\\(section|subsection|chapter|paragraph|item|par|maketitle|textbf|emph|title|text)\b|\$|\\\[|\\\(|\n\s*\n/.test(text) &&
      /[\^_=]|\\(frac|dfrac|int|iint|oint|sum|prod|sqrt|lim|partial|nabla|infty|cdot|times|pm|leq|geq|neq|approx|left|right|alpha|beta|gamma|delta|epsilon|theta|lambda|mu|pi|sigma|omega|Delta|Omega|mathbb|mathrm|mathbf|vec|hat|bar|ce)\b/.test(text);
    if (mathOnly) body = '\\[\n' + body + '\n\\]';
    const en = String(lang || '').toLowerCase().startsWith('en');
    return [
      '\\documentclass[11pt,a4paper]{article}',
      '\\usepackage{iftex}',
      '\\ifXeTeX\\usepackage{fontspec}\\else\\usepackage[T1]{fontenc}\\usepackage[utf8]{inputenc}\\usepackage{lmodern}\\fi',
      en ? '\\usepackage[english]{babel}' : '\\usepackage[spanish,es-noshorthands]{babel}',
      '\\usepackage{amsmath,amssymb}',
      '\\usepackage[version=4]{mhchem}',
      '\\usepackage{graphicx}',
      '\\usepackage{booktabs}',
      ...extra,
      '\\usepackage{hyperref}',
      '',
      '\\begin{document}',
      body,
      '\\end{document}',
      '',
    ].join('\n');
  }

  function guessTitle(src) {
    const s = stripComments(src);
    const m = s.match(/\\title\s*(?:\[[^\]]*\])?\s*\{((?:[^{}]|\{[^{}]*\})+)\}/) || s.match(/\\(?:section|chapter)\*?\s*\{((?:[^{}]|\{[^{}]*\})+)\}/);
    if (!m) return '';
    return m[1].replace(/\\\\/g, ' ').replace(/\\[a-zA-Z]+\*?\s*/g, '').replace(/[{}~]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
  }

  function hashOf(str) { // FNV-1a de 53 bits: identifica un documento en la caché
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519); }
    return ((h2 >>> 0).toString(36) + (h1 >>> 0).toString(36));
  }

  const core = { isLatexBlock, isDocument, wrapFragment, guessTitle, hashOf };
  if (typeof document === 'undefined' || typeof BridgeI18n === 'undefined') {
    (typeof window !== 'undefined' ? window : globalThis).BridgeLatex = { _core: core };
    return;
  }

  // ---------- Textos ----------
  Object.assign(BridgeI18n.DICT.es, {
    'ltx.type': 'Documento LaTeX',
    'ltx.view': 'Ver PDF',
    'ltx.code': 'Código',
    'ltx.lines': '{n} líneas',
    'ltx.generating': 'Generando…',
    'ltx.compiling': 'Compilando…',
    'ltx.ready': 'PDF listo',
    'ltx.pages': '{n} págs.',
    'ltx.page1': '1 pág.',
    'ltx.failed': 'Error de compilación',
    'ltx.dlPdf': 'Descargar PDF',
    'ltx.dlTex': 'Descargar .tex',
    'ltx.dlZip': 'Descargar .zip',
    'ltx.compilingLong': 'Compilando el documento con Tectonic…',
    'ltx.firstNote': 'La primera vez que se usa un paquete LaTeX, Tectonic lo descarga de internet y lo guarda; puede tardar un minuto.',
    'ltx.notCompiled': 'Todavía no se ha compilado este documento.',
    'ltx.compileNow': 'Compilar y ver el PDF',
    'ltx.errTitle': 'No se pudo compilar el documento',
    'ltx.errLine': 'Línea {n}',
    'ltx.fix': 'Pedir al modelo que lo corrija',
    'ltx.retry': 'Volver a compilar',
    'ltx.log': 'Registro de LaTeX',
    'ltx.warnings': 'Avisos',
    'ltx.fixPrompt': 'Al compilar el documento LaTeX salieron estos errores:\n\n{errors}\n\nCorrígelo y devuélvelo completo y compilable en un único bloque ```latex.\n\n```latex\n{code}\n```',
    'ltx.fixFilled': 'He puesto los errores y el código en el cuadro de mensaje: revísalo y envíalo.',
    'ltx.missing': 'El PDF ya no está en este equipo; se vuelve a compilar.',
    'ltx.install.title': 'Instalar el compilador de LaTeX',
    'ltx.install.body': 'Para ver los documentos LaTeX como PDF, BridgeAI necesita Tectonic, un compilador de LaTeX libre y de código abierto.',
    'ltx.install.what1': 'Se descarga una sola vez (unos {mb} MB) desde la página oficial del proyecto en GitHub (versión {v}).',
    'ltx.install.what2': 'Se comprueba su integridad (SHA-256) antes de instalarlo y se guarda solo en la carpeta de BridgeAI (data/tools/tectonic).',
    'ltx.install.what3': 'Compila en modo restringido: no puede ejecutar programas ni leer archivos fuera del documento.',
    'ltx.install.what4': 'La primera vez que un documento usa un paquete LaTeX, Tectonic lo descarga de su servidor de paquetes y lo guarda para las siguientes.',
    'ltx.install.ok': 'Instalar',
    'ltx.install.downloading': 'Descargando… {got} de {total} MB',
    'ltx.install.extracting': 'Comprobando y descomprimiendo…',
    'ltx.install.done': 'Tectonic instalado.',
    'ltx.install.unsupported': 'Tectonic no tiene versión oficial para este sistema ({p}).',
    'ltx.set.title': 'LaTeX',
    'ltx.set.note': 'Los documentos LaTeX de las respuestas se compilan con Tectonic y se ven como PDF en el panel lateral.',
    'ltx.set.installed': 'Tectonic {v} instalado.',
    'ltx.set.outdated': 'Tectonic {v} instalado (hay una versión más nueva: {latest}).',
    'ltx.set.missing': 'Tectonic no está instalado. Se instala la primera vez que pulses «Ver PDF» o desde aquí.',
    'ltx.set.install': 'Instalar Tectonic',
    'ltx.set.reinstall': 'Reinstalar',
    'ltx.set.unknown': 'No se pudo consultar el estado.',
    'ltx.note': 'Los bloques ```latex de tus respuestas se compilan con LaTeX (Tectonic, motor XeTeX) dentro de BridgeAI y el usuario ve el PDF en un panel lateral. Cuando te pidan un documento LaTeX, entrega un documento completo y compilable (de \\documentclass a \\end{document}) en un único bloque ```latex: sin imágenes ni archivos externos, sin shell-escape (nada de minted). Para la bibliografía usa thebibliography dentro del mismo documento. Para fórmulas sueltas en la conversación usa $…$, no bloques latex.',
  });
  Object.assign(BridgeI18n.DICT.en, {
    'ltx.type': 'LaTeX document',
    'ltx.view': 'View PDF',
    'ltx.code': 'Code',
    'ltx.lines': '{n} lines',
    'ltx.generating': 'Generating…',
    'ltx.compiling': 'Compiling…',
    'ltx.ready': 'PDF ready',
    'ltx.pages': '{n} pp.',
    'ltx.page1': '1 p.',
    'ltx.failed': 'Compilation error',
    'ltx.dlPdf': 'Download PDF',
    'ltx.dlTex': 'Download .tex',
    'ltx.dlZip': 'Download .zip',
    'ltx.compilingLong': 'Compiling the document with Tectonic…',
    'ltx.firstNote': 'The first time a LaTeX package is used, Tectonic downloads it from the internet and keeps it; this can take a minute.',
    'ltx.notCompiled': 'This document has not been compiled yet.',
    'ltx.compileNow': 'Compile and view the PDF',
    'ltx.errTitle': 'The document could not be compiled',
    'ltx.errLine': 'Line {n}',
    'ltx.fix': 'Ask the model to fix it',
    'ltx.retry': 'Compile again',
    'ltx.log': 'LaTeX log',
    'ltx.warnings': 'Warnings',
    'ltx.fixPrompt': 'Compiling the LaTeX document produced these errors:\n\n{errors}\n\nFix it and return the complete, compilable document in a single ```latex block.\n\n```latex\n{code}\n```',
    'ltx.fixFilled': 'The errors and the code are in the message box: review it and send it.',
    'ltx.missing': 'The PDF is no longer on this computer; compiling again.',
    'ltx.install.title': 'Install the LaTeX compiler',
    'ltx.install.body': 'To show LaTeX documents as PDF, BridgeAI needs Tectonic, a free and open-source LaTeX compiler.',
    'ltx.install.what1': 'It is downloaded once (about {mb} MB) from the project\'s official GitHub release page (version {v}).',
    'ltx.install.what2': 'Its integrity (SHA-256) is checked before installing, and it is stored only in the BridgeAI folder (data/tools/tectonic).',
    'ltx.install.what3': 'It compiles in restricted mode: it cannot run programs or read files outside the document.',
    'ltx.install.what4': 'The first time a document uses a LaTeX package, Tectonic downloads it from its package server and keeps it for next time.',
    'ltx.install.ok': 'Install',
    'ltx.install.downloading': 'Downloading… {got} of {total} MB',
    'ltx.install.extracting': 'Verifying and unpacking…',
    'ltx.install.done': 'Tectonic installed.',
    'ltx.install.unsupported': 'Tectonic has no official build for this system ({p}).',
    'ltx.set.title': 'LaTeX',
    'ltx.set.note': 'LaTeX documents in answers are compiled with Tectonic and shown as PDF in the side panel.',
    'ltx.set.installed': 'Tectonic {v} installed.',
    'ltx.set.outdated': 'Tectonic {v} installed (a newer version is available: {latest}).',
    'ltx.set.missing': 'Tectonic is not installed. It is installed the first time you click "View PDF", or from here.',
    'ltx.set.install': 'Install Tectonic',
    'ltx.set.reinstall': 'Reinstall',
    'ltx.set.unknown': 'Could not check the status.',
    'ltx.note': '```latex blocks in your answers are compiled with LaTeX (Tectonic, XeTeX engine) inside BridgeAI and the user sees the PDF in a side panel. When asked for a LaTeX document, deliver a complete, compilable document (from \\documentclass to \\end{document}) in a single ```latex block: no external images or files, no shell-escape (no minted). For a bibliography use thebibliography inside the same document. For standalone formulas in the conversation use $…$, not latex blocks.',
  });

  // ---------- Utilidades ----------
  const $ = (id) => document.getElementById(id);
  const H = () => window.BridgeHost;
  const STORE_KEY = 'bridgeai.latex.docs';
  const ICON_TEX = '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M8 12h4M10 12v5M13 12l3 5M16 12l-3 5"/></svg>';
  const ICON_DOWN = '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg>';
  const toast = (m, ms) => H()?.toast(m, ms);
  const token = () => H()?.state?.token || localStorage.getItem('bridgeai.token') || '';

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function button(cls, label, onClick, html) {
    const b = el('button', cls);
    b.type = 'button';
    if (html) b.innerHTML = html;
    b.append(label);
    b.addEventListener('click', onClick);
    return b;
  }

  async function call(path, method = 'GET', body) {
    const res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token(), 'X-BridgeAI-Lang': BridgeI18n.lang },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
    return data;
  }

  const slug = (s) => (s || 'documento').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 50) || 'documento';

  function save(name, data, mime) {
    const url = typeof data === 'string' && data.startsWith('blob:') ? data : URL.createObjectURL(new Blob([data], { type: mime }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    if (!(typeof data === 'string' && data.startsWith('blob:'))) setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // PDF ya compilados (hash del documento -> id en /bridge/doc), para no recompilar al recargar.
  function stored() { try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; } }
  function remember(h, id) {
    const s = stored();
    delete s[h];
    s[h] = id;
    const keys = Object.keys(s);
    for (const k of keys.slice(0, Math.max(0, keys.length - 80))) delete s[k];
    localStorage.setItem(STORE_KEY, JSON.stringify(s));
  }
  function forget(h) { const s = stored(); delete s[h]; localStorage.setItem(STORE_KEY, JSON.stringify(s)); }

  const blobs = new Map(); // docId -> Promise<blob URL>
  function pdfUrl(id) {
    if (!blobs.has(id)) {
      const p = (async () => {
        const res = await fetch('/bridge/doc/' + encodeURIComponent(id), { headers: { Authorization: 'Bearer ' + token(), 'X-BridgeAI-Lang': BridgeI18n.lang } });
        if (!res.ok) throw Object.assign(new Error(t('ltx.missing')), { missing: true });
        return URL.createObjectURL(new Blob([await res.arrayBuffer()], { type: 'application/pdf' }));
      })();
      p.catch(() => blobs.delete(id));
      blobs.set(id, p);
    }
    return blobs.get(id);
  }

  // ---------- Estado de Tectonic e instalación ----------
  let status = null;
  async function getStatus(force) {
    if (!status || force) status = await call('/bridge/latex/status');
    return status;
  }

  function installDialog() {
    return new Promise((resolve) => {
      document.querySelector('.ltx-modal')?.remove();
      const modal = el('div', 'modal ltx-modal');
      const card = el('div', 'modal-card ltx-dialog');
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'true');
      const h = el('h2', null, t('ltx.install.title'));
      const p = el('p', null, t('ltx.install.body'));
      const ul = el('ul', 'ltx-points');
      const mb = status?.size ? Math.round(status.size / 1048576) : 20;
      for (const k of ['what1', 'what2', 'what3', 'what4']) ul.appendChild(el('li', null, t('ltx.install.' + k, { mb, v: status?.latest || '' })));
      const src = el('div', 'ltx-source');
      if (status?.source) { const a = el('a', null, status.source); a.href = status.source; a.target = '_blank'; a.rel = 'noopener'; src.appendChild(a); }
      const prog = el('div', 'ltx-progress hidden');
      const bar = el('div', 'ltx-bar'); const fill = el('i'); bar.appendChild(fill);
      const ptxt = el('div', 'ltx-ptext');
      prog.append(bar, ptxt);
      const err = el('div', 'error-text');
      const actions = el('div', 'modal-actions');
      const spacer = el('span', 'spacer'); spacer.style.flex = '1';
      const cancel = button('btn ghost', t('common.cancel'), () => done(false));
      const ok = button('btn primary', t('ltx.install.ok'), go);
      actions.append(spacer, cancel, ok);
      card.append(h, p, ul, src, prog, err, actions);
      modal.appendChild(card);
      document.body.appendChild(modal);
      ok.focus();
      if (status && !status.supported) { ok.disabled = true; err.textContent = t('ltx.install.unsupported', { p: status.platform }); }
      let running = false;
      function done(v) { if (running) return; modal.remove(); document.removeEventListener('keydown', onKey); resolve(v); }
      const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
      document.addEventListener('keydown', onKey);
      modal.addEventListener('click', (e) => { if (e.target === modal) done(false); });
      async function go() {
        running = true; ok.disabled = true; cancel.disabled = true; err.textContent = '';
        prog.classList.remove('hidden');
        const total = status?.size || 0;
        const show = (s) => {
          const i = s?.installing;
          if (i?.phase === 'extract') { fill.style.width = '100%'; ptxt.textContent = t('ltx.install.extracting'); }
          else { const got = i?.received || 0; fill.style.width = (total ? Math.min(100, (got / total) * 100) : 5) + '%'; ptxt.textContent = t('ltx.install.downloading', { got: (got / 1048576).toFixed(1), total: (total / 1048576).toFixed(1) }); }
        };
        show(null);
        const poll = setInterval(() => { call('/bridge/latex/status').then(show, () => {}); }, 600);
        try {
          status = await call('/bridge/latex/install', 'POST', {});
          clearInterval(poll);
          running = false;
          toast(t('ltx.install.done'));
          renderSettings();
          done(true);
        } catch (e) {
          clearInterval(poll);
          running = false;
          prog.classList.add('hidden');
          err.textContent = e.message;
          ok.disabled = false; cancel.disabled = false;
        }
      }
    });
  }

  async function ensureInstalled() {
    let s;
    try { s = await getStatus(); } catch (e) { toast(e.message, 6000); return false; }
    if (s.installed) return true;
    try { await getStatus(true); } catch { /* usa lo que haya */ }
    if (status?.installed) return true;
    return installDialog();
  }

  // ---------- Documentos y compilación ----------
  // entry: { key, hash, title, files: { 'main.tex': ... }, main, name }
  const entries = new Map(); // hash -> entry
  const results = new Map(); // hash -> { state: 'compiling'|'ok'|'error', docId, pages, errors, warnings, log }

  function makeEntry(files, main, title) {
    const hash = hashOf(JSON.stringify(files));
    let e = entries.get(hash);
    if (!e) {
      e = { hash, key: 'ltx:' + hash, files, main, title: title || guessTitle(files[main]) || t('ltx.type') };
      e.name = slug(e.title);
      entries.set(hash, e);
    }
    if (!results.has(hash) && stored()[hash]) results.set(hash, { state: 'ok', docId: stored()[hash] });
    return e;
  }

  async function compile(e, force) {
    const cur = results.get(e.hash);
    if (cur?.state === 'compiling') return cur.promise;
    if (cur?.state === 'ok' && !force) return cur;
    if (!status?.installed && !(await ensureInstalled())) return null;
    const r = { state: 'compiling' };
    results.set(e.hash, r);
    refresh(e);
    r.promise = (async () => {
      try {
        const d = await call('/bridge/latex/compile', 'POST', { files: e.files, main: e.main, name: e.name });
        if (d.ok) { Object.assign(r, { state: 'ok', docId: d.docId, pages: d.pages, warnings: d.warnings || [] }); remember(e.hash, d.docId); }
        else Object.assign(r, { state: 'error', errors: d.errors || [], warnings: d.warnings || [], log: d.log || '' });
      } catch (err) {
        Object.assign(r, { state: 'error', errors: [{ line: null, message: err.message }], warnings: [], log: '' });
      }
      refresh(e);
      return r;
    })();
    return r.promise;
  }

  async function view(e, tab = 'preview') {
    const r = results.get(e.hash);
    if (tab === 'code' || r?.state === 'compiling' || (r?.state === 'error' && tab !== 'retry') || (r?.state === 'ok' && tab !== 'retry')) {
      show(e, tab === 'retry' ? 'preview' : tab);
      return;
    }
    if (!(await ensureInstalled())) return;
    const p = compile(e, true);
    show(e, 'preview');
    await p;
  }

  // Pinta el panel lateral según el estado del documento.
  async function show(e, tab) {
    const r = results.get(e.hash);
    let url = null;
    if (r?.state === 'ok') {
      try { url = await pdfUrl(r.docId); }
      catch (err) {
        if (err.missing) { forget(e.hash); results.delete(e.hash); toast(t('ltx.missing')); compile(e, true); show(e, tab); return; }
        throw err;
      }
    }
    const extra = [];
    if (url) extra.push(button('ap-btn', t('ltx.dlPdf'), () => save(e.name + '.pdf', url), ICON_DOWN));
    const multi = Object.keys(e.files).length > 1 && window.BridgeDeliver?._core?.zip;
    extra.push(button('ap-btn', t(multi ? 'ltx.dlZip' : 'ltx.dlTex'), () => {
      if (multi) save(e.name + '.zip', BridgeDeliver._core.zip(Object.entries(e.files).map(([name, data]) => ({ name, data }))), 'application/zip');
      else save(e.name + '.tex', e.files[e.main], 'application/x-tex;charset=utf-8');
    }, ICON_DOWN));
    let overlay = null;
    if (!r) overlay = notCompiled(e);
    else if (r.state === 'compiling') overlay = compiling();
    else if (r.state === 'error') overlay = errorView(e, r);
    const info = [t('ltx.type')];
    if (r?.state === 'ok') info.push('PDF' + (r.pages ? ' · ' + pagesLabel(r.pages) : ''));
    else if (r?.state === 'error') info.push(t('ltx.failed'));
    BridgeArtifacts.openDoc(e.key, { title: e.title, typeLabel: info.join(' · '), url, name: e.name + '.pdf', code: e.files[e.main], extra, overlay, tab });
  }

  const pagesLabel = (n) => (n === 1 ? t('ltx.page1') : t('ltx.pages', { n }));
  const isShown = (e) => !!window.BridgeArtifacts?.isOpen?.(e.key);

  function compiling() {
    const o = el('div', 'ltx-state');
    o.append(el('div', 'ltx-spin'), el('div', 'ltx-state-title', t('ltx.compilingLong')), el('p', 'muted', t('ltx.firstNote')));
    return o;
  }
  function notCompiled(e) {
    const o = el('div', 'ltx-state');
    o.append(el('div', 'ltx-state-title', t('ltx.notCompiled')), button('btn primary', t('ltx.compileNow'), () => view(e, 'retry')));
    return o;
  }
  function errorView(e, r) {
    const o = el('div', 'ltx-state ltx-error');
    o.appendChild(el('div', 'ltx-state-title', t('ltx.errTitle')));
    const list = el('ul', 'ltx-errors');
    for (const x of (r.errors || []).slice(0, 12)) {
      const li = el('li');
      if (x.line != null) li.appendChild(el('span', 'ltx-line', t('ltx.errLine', { n: x.line })));
      li.appendChild(el('span', 'ltx-msg', x.message));
      list.appendChild(li);
    }
    o.appendChild(list);
    const row = el('div', 'ltx-row');
    row.append(button('btn primary', t('ltx.fix'), () => askFix(e, r)), button('btn ghost', t('ltx.retry'), () => view(e, 'retry')));
    o.appendChild(row);
    if (r.log) {
      const d = el('details', 'ltx-log');
      d.append(el('summary', null, t('ltx.log')), el('pre', null, r.log));
      o.appendChild(d);
    }
    return o;
  }

  function askFix(e, r) {
    const errors = (r.errors || []).slice(0, 12).map((x) => '- ' + (x.line != null ? t('ltx.errLine', { n: x.line }) + ': ' : '') + x.message).join('\n');
    const input = $('input');
    if (!input) return;
    input.value = t('ltx.fixPrompt', { errors, code: e.files[e.main].replace(/\n+$/, '') });
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
    input.setSelectionRange(0, 0);
    input.scrollTop = 0;
    toast(t('ltx.fixFilled'), 6000);
  }

  // Tras cambiar el estado: tarjetas y, si está abierto, el panel.
  function refresh(e) {
    document.querySelectorAll('.ltx-card[data-hash="' + e.hash + '"]').forEach((c) => paintCard(c, e));
    if (isShown(e)) show(e, document.querySelector('#artifact-panel .ap-tabs .on')?.dataset.tab || 'preview');
  }

  function paintCard(card, e, generating) {
    const r = results.get(e.hash);
    const lines = e.src ? e.src.split('\n').length : (e.files[e.main] || '').split('\n').length;
    let sub = t('ltx.type') + ' · ';
    if (generating) sub += t('ltx.generating');
    else if (r?.state === 'compiling') sub += t('ltx.compiling');
    else if (r?.state === 'ok') sub += t('ltx.ready') + (r.pages ? ' · ' + pagesLabel(r.pages) : '');
    else if (r?.state === 'error') sub += t('ltx.failed');
    else sub += t('ltx.lines', { n: lines });
    card.querySelector('.ac-title').textContent = e.title;
    card.querySelector('.ac-sub').textContent = sub;
    card.classList.toggle('ltx-bad', r?.state === 'error');
    card.querySelectorAll('button').forEach((b) => { b.disabled = !!generating; });
    card.querySelector('.ltx-view').textContent = t('ltx.view');
    card.querySelector('.ltx-code').textContent = t('ltx.code');
  }

  // ---------- Tarjetas en las respuestas (gancho de app.js) ----------
  function enhance(msgEl, m, index) {
    if (!m || m.isError || m.role === 'user') return;
    const open = ((m.content || '').match(/^\s*(```|~~~)/gm) || []).length % 2 === 1;
    const pres = [...msgEl.querySelectorAll('.body pre[data-lang]')];
    pres.forEach((pre, pi) => {
      const src = pre.querySelector('code')?.textContent.replace(/\n$/, '') || '';
      if (!isLatexBlock(pre.dataset.lang, src)) return;
      const generating = !!m.streaming && open && pi === pres.length - 1;
      const files = { 'main.tex': wrapFragment(src, BridgeI18n.lang) };
      const e = makeEntry(files, 'main.tex', guessTitle(src));
      e.src = src;
      const card = el('div', 'artifact-card ltx-card');
      card.dataset.key = e.key;
      card.dataset.hash = e.hash;
      card.innerHTML = '<div class="ac-icon">' + ICON_TEX + '</div><div class="ac-text"><div class="ac-title"></div><div class="ac-sub"></div></div>';
      const btns = el('div', 'ltx-btns');
      const code = button('ltx-code', '', (ev) => { ev.stopPropagation(); view(e, 'code'); });
      const go = button('ac-open ltx-view', '', (ev) => { ev.stopPropagation(); view(e, 'preview'); });
      btns.append(code, go);
      card.appendChild(btns);
      card.addEventListener('click', () => { if (!generating) view(e, 'preview'); });
      paintCard(card, e, generating);
      pre.replaceWith(card);
    });
  }

  // Desde deliver.js: compilar un conjunto de archivos (main.tex + refs.bib) y verlo.
  function openFiles({ files, main = 'main.tex', title }) {
    const e = makeEntry(files, main, title);
    return view(e, results.get(e.hash)?.state === 'error' ? 'retry' : 'preview');
  }

  function systemNote() { return t('ltx.note'); }

  // ---------- Ajustes ----------
  let setError = '';
  function renderSettings() {
    const box = $('latex-settings');
    if (!box) return;
    box.replaceChildren();
    box.append(el('h2', 'sec', t('ltx.set.title')), el('p', 'muted', t('ltx.set.note')));
    const line = el('div', 'ltx-set-status');
    if (setError) line.appendChild(el('span', 'error-text', setError));
    else if (!status) line.textContent = '…';
    else if (status.installed) line.textContent = t(status.outdated ? 'ltx.set.outdated' : 'ltx.set.installed', { v: status.version, latest: status.latest });
    else line.textContent = status.supported ? t('ltx.set.missing') : t('ltx.install.unsupported', { p: status.platform });
    box.appendChild(line);
    if (status?.supported) {
      const row = el('div', 'upd-actions');
      row.appendChild(button('btn ghost', t(status.installed ? 'ltx.set.reinstall' : 'ltx.set.install'), async () => { await installDialog(); renderSettings(); }));
      box.appendChild(row);
    }
  }
  async function onSettingsOpen() {
    setError = '';
    renderSettings();
    try { await getStatus(true); } catch { setError = t('ltx.set.unknown'); }
    renderSettings();
  }
  $('open-settings')?.addEventListener('click', () => { onSettingsOpen(); });

  document.addEventListener('bridgeai:lang', () => {
    if ($('latex-settings')?.childElementCount) renderSettings();
    document.querySelectorAll('.ltx-card[data-hash]').forEach((c) => { const e = entries.get(c.dataset.hash); if (e) paintCard(c, e); });
    for (const e of entries.values()) if (isShown(e)) show(e, document.querySelector('#artifact-panel .ap-tabs .on')?.dataset.tab || 'preview');
  });

  window.BridgeLatex = { _core: core, enhance, openFiles, systemNote, onSettingsOpen, status: () => getStatus(true) };
})();
