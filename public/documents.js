// Documentos propios: adjuntar PDF, DOCX, TXT, MD y CSV al chat.
// - Sube el archivo a /bridge/doc (documents.mjs), que lo guarda y extrae el texto.
// - Chips en el compositor y en los mensajes enviados (m.docs se guarda con el mensaje).
// - Los documentos cortos van dentro del mensaje; los largos se leen con la herramienta read_document.
// - Visor de PDF en el panel lateral (artifacts.js openDoc) y citas «p. N» que saltan a la página.
// app.js llama a accepts(), add(), count(), busy(), attachTo(), withDocs(), defs(),
// renderChips() y decorate(); privacy.js llama a pendingText() y pendingList().
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const H = () => window.BridgeHost;
  const EXTS = ['.pdf', '.docx', '.txt', '.md', '.markdown', '.csv'];
  const MAX_BYTES = 25 * 1024 * 1024;

  Object.assign(BridgeI18n.DICT.es, {
    'composer.attach': 'Adjuntar imagen o documento (PDF, DOCX, TXT, MD, CSV)',
    'composer.drop': 'Suelta el archivo para adjuntarlo',
    'img.onlyImages': 'Solo se pueden adjuntar imágenes y documentos PDF, DOCX, TXT, MD o CSV.',
    'doc.uploading': 'Subiendo…',
    'doc.pages': '{n} págs.',
    'doc.page1': '1 pág.',
    'doc.tooBig': '«{name}» supera 25 MB.',
    'doc.unsupported': '«{name}»: solo se pueden adjuntar PDF, DOCX, TXT, MD y CSV.',
    'doc.uploadError': 'No se pudo adjuntar «{name}»: {msg}',
    'doc.wait': 'Espera a que terminen de subirse los documentos.',
    'doc.open': 'Abrir documento',
    'doc.missing': 'Ese documento ya no está disponible en este equipo.',
    'doc.viewer': 'Documento',
    'doc.goPage': 'Ver la página {n} de «{name}»',
    'doc.scanned': 'Apenas tiene texto (¿PDF escaneado?).',
    'doc.block.start': '<<<DOCUMENTO ADJUNTO: «{name}» ({info}) id={id}>>>',
    'doc.block.end': '<<<FIN DEL DOCUMENTO «{name}»>>>',
    'doc.block.pdfNote': 'El texto lleva marcas [p. N] con el número de página: cita las páginas como (p. N).',
    'doc.block.long': '[Documento adjunto: «{name}» ({info}), id="{id}". Es largo y no se incluye aquí: léelo por tramos con la herramienta read_document (id="{id}"{how}).{cite}]',
    'doc.block.howPdf': ', from_page y to_page',
    'doc.block.cite': ' Cita las páginas como (p. N).',
    'doc.block.howText': ', offset',
    'doc.block.chars': '{n} caracteres',
    'label.read_document': 'Leer documento adjunto',
    'tool.read_document': 'Lee por tramos un documento que el usuario ha adjuntado al chat (PDF, DOCX, TXT, MD o CSV). Solo admite los id que aparecen en los mensajes como id="…". Para PDF usa from_page y to_page (máx. 30 páginas por llamada); el texto lleva marcas [p. N]: cita las páginas como (p. N). Para el resto usa offset (carácter inicial).',
    'arg.read_document.id': 'Identificador del documento (24 caracteres hexadecimales), tal como aparece en el mensaje.',
    'arg.read_document.from_page': 'PDF: primera página que leer (empieza en 1).',
    'arg.read_document.to_page': 'PDF: última página que leer.',
    'arg.read_document.offset': 'Documentos que no son PDF: carácter desde el que leer (empieza en 0).',
    'arg.read_document.max_chars': 'Máximo de caracteres que devolver (por defecto 30000).',
  });
  Object.assign(BridgeI18n.DICT.en, {
    'composer.attach': 'Attach image or document (PDF, DOCX, TXT, MD, CSV)',
    'composer.drop': 'Drop the file to attach it',
    'img.onlyImages': 'Only images and PDF, DOCX, TXT, MD or CSV documents can be attached.',
    'doc.uploading': 'Uploading…',
    'doc.pages': '{n} pp.',
    'doc.page1': '1 p.',
    'doc.tooBig': '"{name}" exceeds 25 MB.',
    'doc.unsupported': '"{name}": only PDF, DOCX, TXT, MD and CSV files can be attached.',
    'doc.uploadError': 'Could not attach "{name}": {msg}',
    'doc.wait': 'Wait until the documents finish uploading.',
    'doc.open': 'Open document',
    'doc.missing': 'That document is no longer available on this computer.',
    'doc.viewer': 'Document',
    'doc.goPage': 'Show page {n} of "{name}"',
    'doc.scanned': 'Hardly any text (scanned PDF?).',
    'doc.block.start': '<<<ATTACHED DOCUMENT: "{name}" ({info}) id={id}>>>',
    'doc.block.end': '<<<END OF DOCUMENT "{name}">>>',
    'doc.block.pdfNote': 'The text carries [p. N] page markers: cite pages as (p. N).',
    'doc.block.long': '[Attached document: "{name}" ({info}), id="{id}". It is long and not included here: read it in chunks with the read_document tool (id="{id}"{how}).{cite}]',
    'doc.block.howPdf': ', from_page and to_page',
    'doc.block.cite': ' Cite pages as (p. N).',
    'doc.block.howText': ', offset',
    'doc.block.chars': '{n} characters',
    'label.read_document': 'Read attached document',
    'tool.read_document': 'Reads, in chunks, a document the user attached to the chat (PDF, DOCX, TXT, MD or CSV). Only accepts the ids shown in the messages as id="…". For PDFs use from_page and to_page (max. 30 pages per call); the text carries [p. N] markers: cite pages as (p. N). For other files use offset (starting character).',
    'arg.read_document.id': 'Document id (24 hexadecimal characters), exactly as shown in the message.',
    'arg.read_document.from_page': 'PDF: first page to read (starts at 1).',
    'arg.read_document.to_page': 'PDF: last page to read.',
    'arg.read_document.offset': 'Non-PDF documents: character to start reading from (starts at 0).',
    'arg.read_document.max_chars': 'Maximum characters to return (default 30000).',
  });

  const ICON = {
    pdf: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M8.5 16v-3h1a1 1 0 0 1 0 2h-1M13 13v3h.8a1.5 1.5 0 0 0 0-3zM17 16v-3h1.6M17 14.6h1.3"/></svg>',
    doc: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  };

  const KIND_LABEL = { pdf: 'PDF', docx: 'DOCX', txt: 'TXT', md: 'Markdown', csv: 'CSV' };
  let pending = []; // { key, name, size, status: 'uploading' | 'ready', meta, text }
  const blobs = new Map(); // id -> Promise<blob: URL>

  const toast = (msg) => H()?.toast(msg, 6000);
  const extOf = (name) => { const m = String(name || '').toLowerCase().match(/\.[a-z0-9]+$/); return m ? m[0] : ''; };
  const fmtSize = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
  const fmtNum = (n) => Number(n || 0).toLocaleString(BridgeI18n.locale);

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function authHeaders(extra) {
    const h = { 'X-BridgeAI-Lang': BridgeI18n.lang, ...(extra || {}) };
    const token = H()?.state?.token;
    if (token) h.Authorization = 'Bearer ' + token;
    return h;
  }

  // Avisar a app.js de que cambió algo (actualiza el botón Enviar).
  function refreshComposer() {
    $('input')?.dispatchEvent(new Event('input'));
  }

  // ---------- Compositor ----------
  function accepts(file) {
    return !!file && !String(file.type || '').startsWith('image/') && EXTS.includes(extOf(file.name));
  }

  async function add(file) {
    if (!EXTS.includes(extOf(file.name))) { toast(t('doc.unsupported', { name: file.name })); return; }
    if (file.size > MAX_BYTES) { toast(t('doc.tooBig', { name: file.name })); return; }
    const item = { key: Math.random().toString(36).slice(2), name: file.name, size: file.size, status: 'uploading' };
    pending.push(item);
    render();
    try {
      const res = await fetch('/bridge/doc?name=' + encodeURIComponent(file.name), {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/octet-stream' }),
        body: file,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t('err.http', { n: res.status }));
      if (!pending.includes(item)) { remove(data.id); return; } // lo quitaron mientras subía
      item.status = 'ready';
      item.text = data.text || '';
      item.meta = { id: data.id, name: data.name, kind: data.kind, size: data.size, chars: data.chars };
      if (data.pages) item.meta.pages = data.pages;
      if (data.note) item.meta.note = data.note;
      if (data.inline) item.meta.text = data.text; // corto: viaja (y se guarda) con el mensaje
    } catch (err) {
      pending = pending.filter((p) => p !== item);
      toast(t('doc.uploadError', { name: file.name, msg: err.message }));
    }
    render();
  }

  function remove(id) {
    if (!id) return;
    fetch('/bridge/doc/' + encodeURIComponent(id), { method: 'DELETE', headers: authHeaders() }).catch(() => {});
  }

  function info(meta) {
    const parts = [KIND_LABEL[meta.kind] || meta.kind];
    if (meta.pages) parts.push(meta.pages === 1 ? t('doc.page1') : t('doc.pages', { n: meta.pages }));
    parts.push(fmtSize(meta.size || 0));
    return parts.join(' · ');
  }

  function chip(meta, { onRemove, uploading, name, size } = {}) {
    const c = el(onRemove ? 'div' : 'button', 'doc-chip' + (uploading ? ' doc-uploading' : '') + (meta?.kind === 'pdf' ? ' doc-pdf' : ''));
    if (!onRemove) { c.type = 'button'; c.title = t('doc.open'); }
    const icon = el('span', 'doc-icon');
    icon.innerHTML = meta?.kind === 'pdf' ? ICON.pdf : ICON.doc;
    const txt = el('span', 'doc-txt');
    txt.append(el('span', 'doc-name', meta?.name || name), el('span', 'doc-sub', uploading ? t('doc.uploading') + ' ' + fmtSize(size || 0) : info(meta)));
    if (meta?.note) txt.title = meta.note;
    c.append(icon, txt);
    if (uploading) c.appendChild(el('span', 'doc-spin'));
    if (onRemove) {
      const x = el('button', 'doc-x');
      x.type = 'button';
      x.title = t('common.remove');
      x.setAttribute('aria-label', t('common.remove'));
      x.innerHTML = ICON.close;
      x.addEventListener('click', (e) => { e.stopPropagation(); onRemove(); });
      c.appendChild(x);
      if (meta && !uploading) {
        txt.classList.add('doc-link');
        txt.title = meta.note || t('doc.open');
        txt.addEventListener('click', () => view(meta, 1));
      }
    } else {
      c.addEventListener('click', () => view(meta, 1));
    }
    return c;
  }

  function box() {
    let b = $('doc-chips');
    if (!b) {
      const anchor = $('attachments');
      if (!anchor) return null;
      b = el('div', 'doc-chips');
      b.id = 'doc-chips';
      anchor.after(b);
    }
    return b;
  }

  function render() {
    const b = box();
    if (b) {
      b.innerHTML = '';
      for (const p of pending) {
        b.appendChild(chip(p.meta, {
          uploading: p.status === 'uploading', name: p.name, size: p.size,
          onRemove: () => { pending = pending.filter((x) => x !== p); if (p.meta) remove(p.meta.id); render(); },
        }));
      }
    }
    refreshComposer();
  }

  const count = () => pending.length;
  const busy = () => pending.some((p) => p.status === 'uploading');

  // Para privacy.js: texto extraído de los documentos que se van a enviar.
  function pendingList() {
    return pending.filter((p) => p.status === 'ready').map((p) => ({ name: p.meta.name, text: p.text || '' }));
  }
  function pendingText() {
    return pendingList().map((d) => d.text).join('\n\n');
  }

  // Pasa los documentos listos al mensaje que se envía y vacía el compositor.
  function attachTo(msg) {
    const ready = pending.filter((p) => p.status === 'ready');
    if (!ready.length) return msg;
    msg.docs = ready.map((p) => ({ ...p.meta }));
    pending = [];
    render();
    return msg;
  }

  // ---------- Lo que recibe el modelo ----------
  function withDocs(m) {
    if (!m?.docs?.length) return m?.content;
    const blocks = m.docs.map((d) => {
      const i = info(d) + (d.chars != null ? ' · ' + t('doc.block.chars', { n: fmtNum(d.chars) }) : '');
      if (typeof d.text === 'string') {
        return [t('doc.block.start', { name: d.name, info: i, id: d.id }), d.kind === 'pdf' ? t('doc.block.pdfNote') : '', d.text, t('doc.block.end', { name: d.name })].filter(Boolean).join('\n');
      }
      return t('doc.block.long', { name: d.name, info: i, id: d.id, how: t(d.kind === 'pdf' ? 'doc.block.howPdf' : 'doc.block.howText'), cite: d.kind === 'pdf' ? t('doc.block.cite') : '' });
    });
    return blocks.join('\n\n') + (m.content ? '\n\n' + m.content : '');
  }

  function hasDocs(messages) {
    return (messages || H()?.state?.messages || []).some((m) => m.docs?.length);
  }

  function defs(messages) {
    if (!hasDocs(messages)) return [];
    const num = (k) => ({ type: 'integer', description: t('arg.read_document.' + k) });
    return [{
      type: 'function',
      function: {
        name: 'read_document',
        description: t('tool.read_document'),
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string', description: t('arg.read_document.id') },
            from_page: num('from_page'), to_page: num('to_page'), offset: num('offset'), max_chars: num('max_chars'),
          },
          required: ['id'],
        },
      },
    }];
  }

  function docById(id) {
    for (const m of H()?.state?.messages || []) for (const d of m.docs || []) if (d.id === id) return d;
    return null;
  }

  function describe(name, a) {
    if (name !== 'read_document') return undefined;
    const d = docById(a.id);
    const where = a.from_page ? ` · p. ${a.from_page}${a.to_page && a.to_page !== a.from_page ? '-' + a.to_page : ''}` : a.offset ? ` · ${fmtNum(a.offset)}+` : '';
    return (d?.name || a.id || '') + where;
  }

  function summarize(name, r) {
    if (name !== 'read_document') return undefined;
    const c = String(r.content || '');
    return `${r.name || ''}\n${r.showing || ''}${r.note ? '\n' + r.note : ''}\n\n${c.slice(0, 1200)}${c.length > 1200 ? '\n…' : ''}`;
  }

  // ---------- Chips en los mensajes enviados ----------
  function renderChips(msgEl, m) {
    if (!m?.docs?.length) return;
    const b = el('div', 'doc-chips doc-sent');
    for (const d of m.docs) b.appendChild(chip(d));
    msgEl.appendChild(b);
  }

  // ---------- Visor ----------
  function blobUrl(id) {
    if (!blobs.has(id)) {
      blobs.set(id, (async () => {
        const res = await fetch('/bridge/doc/' + encodeURIComponent(id), { headers: authHeaders() });
        if (!res.ok) throw new Error(t('doc.missing'));
        const buf = await res.arrayBuffer();
        return URL.createObjectURL(new Blob([buf], { type: 'application/pdf' }));
      })());
      blobs.get(id).catch(() => blobs.delete(id));
    }
    return blobs.get(id);
  }

  async function view(meta, page) {
    if (!meta?.id || !window.BridgeArtifacts) return;
    try {
      if (meta.kind === 'pdf') {
        const url = await blobUrl(meta.id);
        const p = Math.max(1, Number(page) || 1);
        BridgeArtifacts.openDoc('doc:' + meta.id, { title: meta.name, typeLabel: info(meta) + (p > 1 ? ' · p. ' + p : ''), url: url + '#page=' + p, name: meta.name });
        return;
      }
      const res = await fetch('/bridge/doc/' + encodeURIComponent(meta.id) + '/text', { headers: authHeaders() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(t('doc.missing'));
      const text = String(data.text || '');
      const fence = '`'.repeat(Math.max(3, ...(text.match(/`{3,}/g) || []).map((s) => s.length + 1)));
      const src = meta.kind === 'md' ? text
        : meta.kind === 'docx' ? '# ' + meta.name + '\n\n' + text.replace(/\n/g, '\n\n')
        : '# ' + meta.name + '\n\n' + fence + (meta.kind === 'csv' ? 'csv' : 'text') + '\n' + text + '\n' + fence;
      BridgeArtifacts.openPanel('doc:' + meta.id, 'markdown', src);
    } catch (err) {
      toast(err.message);
    }
  }

  // ---------- Citas «p. N» en las respuestas ----------
  const CITE_RE = /\b(?:pp?\.|p[áa]gs?\.|pages?|p[áa]ginas?)\s?(\d{1,4})(?:\s?[-–]\s?\d{1,4})?/giu;
  const stem = (name) => String(name || '').replace(/\.[^.]+$/, '').toLowerCase();

  function textNodes(root) {
    const out = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement.closest('pre, code, a, button, .katex, .doc-cite') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    while (w.nextNode()) out.push(w.currentNode);
    return out;
  }

  function decorate(msgEl, m) {
    if (!m || m.role !== 'assistant' || m.streaming || !m.content) return;
    const msgs = H()?.state?.messages || [];
    const idx = msgs.indexOf(m);
    const pdfs = [];
    for (const x of idx >= 0 ? msgs.slice(0, idx) : msgs) for (const d of x.docs || []) if (d.kind === 'pdf') pdfs.push(d);
    if (!pdfs.length) return;
    const body = msgEl.querySelector(':scope > .body');
    if (!body) return;
    // Documento por defecto: el último leído con read_document, o el último adjuntado.
    const lastRead = [...(m.steps || [])].reverse().find((s) => s.name === 'read_document' && pdfs.some((d) => d.id === s.args?.id));
    const fallback = lastRead ? pdfs.find((d) => d.id === lastRead.args.id) : pdfs[pdfs.length - 1];
    for (const node of textNodes(body)) {
      const s = node.data;
      CITE_RE.lastIndex = 0;
      if (!CITE_RE.test(s)) continue;
      // Si el párrafo nombra otro de los PDF adjuntos, la cita es de ese.
      const block = node.parentElement.closest('p, li, td, blockquote, h1, h2, h3, h4, h5, h6') || body;
      const ctx = block.textContent.toLowerCase();
      const named = pdfs.filter((d) => stem(d.name).length >= 3 && ctx.includes(stem(d.name)));
      const doc = named.length ? named[named.length - 1] : fallback;
      const frag = document.createDocumentFragment();
      let last = 0, mm;
      CITE_RE.lastIndex = 0;
      while ((mm = CITE_RE.exec(s))) {
        const page = Number(mm[1]);
        if (!page || (doc.pages && page > doc.pages)) continue;
        frag.append(s.slice(last, mm.index));
        const a = el('a', 'doc-cite', mm[0]);
        a.href = '#';
        a.dataset.doc = doc.id;
        a.dataset.page = page;
        a.title = t('doc.goPage', { n: page, name: doc.name });
        frag.append(a);
        last = mm.index + mm[0].length;
      }
      if (!last) continue;
      frag.append(s.slice(last));
      node.replaceWith(frag);
    }
  }

  document.addEventListener('click', (e) => {
    const a = e.target.closest('a.doc-cite');
    if (!a) return;
    e.preventDefault();
    const d = docById(a.dataset.doc);
    if (d) view(d, a.dataset.page); else toast(t('doc.missing'));
  });

  // El clip y el arrastre también aceptan documentos.
  const fileInput = $('file');
  if (fileInput) fileInput.accept = 'image/*,' + EXTS.join(',');

  if (window.BridgeTools) BridgeTools.ALL_NAMES.add('read_document');

  window.BridgeDocs = {
    accepts, add, count, busy, attachTo, withDocs, defs, hasDocs, describe, summarize,
    renderChips, decorate, view, pendingText, pendingList,
  };
})();
