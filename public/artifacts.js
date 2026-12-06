// Artefactos (panel lateral con vista previa), edición de mensajes y exportación del chat.
// Se engancha a app.js mediante window.BridgeHost y los ganchos enhance() / userActions().
(function () {
  const $ = (id) => document.getElementById(id);
  const H = () => window.BridgeHost;
  const WIDTH_KEY = 'bridgeai.artifactWidth';
  const MD_MIN_CHARS = 600;
  const MD_MIN_LINES = 15;

  const TYPES = {
    html: { get label() { return t('art.type.html'); }, ext: 'html', mime: 'text/html' },
    svg: { get label() { return t('art.type.svg'); }, ext: 'svg', mime: 'image/svg+xml' },
    markdown: { get label() { return t('art.type.markdown'); }, ext: 'md', mime: 'text/markdown' },
  };
  const LANG_TYPE = { html: 'html', htm: 'html', svg: 'svg', markdown: 'markdown', md: 'markdown' };

  const ICON_DOC = '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>';
  const ICON_EDIT = '<svg viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
  const ICON_DOWN = '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg>';
  const ICON_CLOSE = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  const toast = (m) => H()?.toast(m);
  const copy = (text) => navigator.clipboard.writeText(text).then(() => toast(t('common.copied'))).catch(() => toast(t('common.copyFailed')));

  function el(tag, cls, html) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }

  function classify(lang, src) {
    const type = LANG_TYPE[(lang || '').toLowerCase()];
    if (!type) return null;
    if (type === 'markdown' && src.length < MD_MIN_CHARS && src.split('\n').length < MD_MIN_LINES) return null;
    return type;
  }

  function guessTitle(type, src) {
    let m;
    if (type === 'html') {
      if ((m = src.match(/<title[^>]*>([\s\S]*?)<\/title>/i)) && m[1].trim()) return m[1].trim();
      if ((m = src.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i))) { const t = m[1].replace(/<[^>]+>/g, '').trim(); if (t) return t; }
    } else if (type === 'svg') {
      if ((m = src.match(/<title[^>]*>([\s\S]*?)<\/title>/i)) && m[1].trim()) return m[1].trim();
    } else if ((m = src.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/m))) {
      return m[1].replace(/[*_`]/g, '').trim();
    }
    return t({ html: 'art.type.html', svg: 'art.type.svg', markdown: 'art.untitledDoc' }[type]);
  }

  const slug = (s) => (s || 'archivo').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 50) || 'archivo';

  function download(name, text, mime) {
    const url = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  // ---------- Documento de vista previa ----------
  function cssVar(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }

  function previewDoc(type, src) {
    if (type === 'svg') {
      return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light"><style>html,body{margin:0;height:100%}body{display:grid;place-items:center;padding:16px;box-sizing:border-box}svg{max-width:100%;max-height:100%}</style></head><body>' + src + '</body></html>';
    }
    if (type === 'markdown') {
      const css = `html,body{margin:0}body{background:${cssVar('--bg')};color:${cssVar('--text')};font:15px/1.65 system-ui,sans-serif;padding:24px 28px;max-width:760px}` +
        `h1,h2,h3,h4{line-height:1.3;margin:1.3em 0 .5em}h1{font-size:1.7em}h2{font-size:1.4em}a{color:${cssVar('--accent')}}` +
        `code{font-family:${cssVar('--mono') || 'monospace'};background:${cssVar('--bg-elev')};padding:2px 5px;border-radius:5px;font-size:.9em}` +
        `pre{background:${cssVar('--bg-elev')};border:1px solid ${cssVar('--border')};border-radius:10px;overflow:auto}pre code{display:block;padding:12px;background:none}` +
        `.code-head{display:none}blockquote{margin:0;padding-left:14px;border-left:3px solid ${cssVar('--accent')};color:${cssVar('--text-dim')}}` +
        `table{border-collapse:collapse}th,td{border:1px solid ${cssVar('--border')};padding:6px 12px}th{background:${cssVar('--bg-elev')}}hr{border:0;border-top:1px solid ${cssVar('--border')}}`;
      return '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' + css + '</style></head><body>' + window.renderMarkdown(src) + '</body></html>';
    }
    if (/<html[\s>]|<!doctype/i.test(src)) return window.BridgeDeliver?.injectCharts?.(src) || src;
    const wrapped = '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head><body>' + src + '</body></html>';
    return window.BridgeDeliver?.injectCharts?.(wrapped) || wrapped;
  }

  // ---------- Panel ----------
  const panel = { key: null, type: null, src: '', tab: 'preview', root: null, timer: 0, lastDoc: '' };

  function buildPanel() {
    const root = el('aside', 'hidden');
    root.id = 'artifact-panel';
    root.innerHTML =
      '<div class="ap-resize" data-i18n-title="art.resize"></div>' +
      '<div class="ap-head"><div class="ap-titles"><div class="ap-title"></div><div class="ap-type"></div></div>' +
      '<div class="ap-tabs" role="tablist"><button type="button" data-tab="preview" class="on" data-i18n="art.preview"></button><button type="button" data-tab="code" data-i18n="art.code"></button></div>' +
      '<div class="ap-actions"><span class="ap-extra"></span><button type="button" class="ap-btn" data-act="copy" data-i18n="common.copy"></button>' +
      '<button type="button" class="ap-btn" data-act="download">' + ICON_DOWN + '<span data-i18n="art.download"></span></button>' +
      '<button type="button" class="ap-icon" data-act="close" data-i18n-title="common.close" data-i18n-aria-label="common.close">' + ICON_CLOSE + '</button></div></div>' +
      '<div class="ap-body"><iframe class="ap-frame" sandbox="allow-scripts" data-i18n-title="art.frameTitle"></iframe><pre class="ap-code hidden"><code></code></pre><iframe class="ap-doc hidden" data-i18n-title="art.frameTitle"></iframe></div>';
    root.dataset.i18nAriaLabel = 'art.label';
    BridgeI18n.apply(root);
    $('app').appendChild(root);
    panel.root = root;

    const saved = parseInt(localStorage.getItem(WIDTH_KEY), 10);
    if (saved) root.style.setProperty('--artifact-w', saved + 'px');

    root.querySelector('.ap-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-tab]');
      if (b) setTab(b.dataset.tab);
    });
    root.querySelector('.ap-actions').addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'close') closePanel();
      else if (b.dataset.act === 'copy') copy(panel.src);
      else if (b.dataset.act === 'download' && panel.doc) {
        if (!panel.doc.url) return;
        const a = document.createElement('a');
        a.href = panel.doc.url; a.download = panel.doc.name;
        document.body.appendChild(a); a.click(); a.remove();
      } else if (b.dataset.act === 'download') {
        const ty = TYPES[panel.type];
        download(slug(root.querySelector('.ap-title').textContent) + '.' + ty.ext, panel.src, ty.mime);
      }
    });

    // Redimensionar arrastrando el borde izquierdo
    const handle = root.querySelector('.ap-resize');
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      root.classList.add('resizing');
      const move = (ev) => {
        const w = Math.max(320, Math.min(window.innerWidth - 360, window.innerWidth - ev.clientX));
        root.style.setProperty('--artifact-w', w + 'px');
      };
      const up = () => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        root.classList.remove('resizing');
        localStorage.setItem(WIDTH_KEY, parseInt(getComputedStyle(root).width, 10));
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !root.classList.contains('hidden') && !e.target.closest('textarea,input')) closePanel(); });
  }

  function setTab(tab) {
    panel.tab = tab;
    const r = panel.root;
    r.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    if (panel.doc) {
      // Documento con código (latex.js): Vista previa = PDF (o aviso), Código = fuente.
      r.querySelector('.ap-frame').classList.add('hidden');
      r.querySelector('.ap-code').classList.toggle('hidden', tab !== 'code');
      r.querySelector('.ap-doc').classList.toggle('hidden', tab === 'code' || !panel.doc.url || !!panel.doc.overlay);
      r.querySelector('.ap-overlay')?.classList.toggle('hidden', tab === 'code');
      return;
    }
    r.querySelector('.ap-frame').classList.toggle('hidden', tab !== 'preview');
    r.querySelector('.ap-code').classList.toggle('hidden', tab !== 'code');
  }

  function renderPanel(now) {
    const r = panel.root;
    r.querySelector('.ap-title').textContent = guessTitle(panel.type, panel.src);
    r.querySelector('.ap-type').textContent = TYPES[panel.type].label;
    r.querySelector('.ap-code code').textContent = panel.src;
    const paint = () => {
      panel.timer = 0;
      const doc = previewDoc(panel.type, panel.src);
      if (doc === panel.lastDoc) return;
      panel.lastDoc = doc;
      r.querySelector('.ap-frame').srcdoc = doc;
    };
    clearTimeout(panel.timer);
    if (now) paint(); else panel.timer = setTimeout(paint, 450);
  }

  // Documento propio (documents.js): el PDF original en el visor del navegador,
  // en un iframe aparte (los PDF no se ven en iframes con sandbox).
  function leaveDoc() {
    if (!panel.doc) return;
    panel.doc = null;
    panel.root.classList.remove('ap-docmode', 'ap-texmode');
    panel.root.querySelector('.ap-extra').replaceChildren();
    panel.root.querySelector('.ap-overlay')?.remove();
    const f = panel.root.querySelector('.ap-doc');
    f.classList.add('hidden');
    f.removeAttribute('src');
  }

  // Opcional (latex.js): code (pestañas Vista previa / Código), extra (botones propios),
  // overlay (elemento en lugar del PDF: compilando, errores…) y tab inicial.
  function openDoc(key, { title, typeLabel, url, name, code, extra, overlay, tab }) {
    if (!panel.root) buildPanel();
    clearTimeout(panel.timer);
    const r = panel.root;
    if (!panel.doc) { r.querySelector('.ap-frame').srcdoc = ''; panel.lastDoc = ''; }
    const sameUrl = panel.doc && panel.doc.url === url && url;
    panel.key = key; panel.type = null; panel.src = code || '';
    panel.doc = { url, name, overlay: overlay || null };
    r.classList.add('ap-docmode');
    r.classList.toggle('ap-texmode', code != null);
    r.querySelector('.ap-code code').textContent = code || '';
    r.querySelector('.ap-extra').replaceChildren(...(extra || []));
    r.querySelector('.ap-overlay')?.remove();
    if (overlay) { overlay.classList.add('ap-overlay'); r.querySelector('.ap-body').appendChild(overlay); }
    r.querySelector('.ap-title').textContent = title;
    r.querySelector('.ap-type').textContent = typeLabel || '';
    r.querySelector('.ap-frame').classList.add('hidden');
    r.querySelector('.ap-code').classList.add('hidden');
    const f = r.querySelector('.ap-doc');
    f.classList.remove('hidden');
    // Recargar para que el visor salte a #page=N aunque solo cambie el fragmento.
    if (!url) f.removeAttribute('src');
    else if (!(sameUrl && code != null)) {
      f.src = 'about:blank';
      setTimeout(() => { if (panel.doc?.url === url) f.src = url; }, 30);
    }
    setTab(code != null && tab === 'code' ? 'code' : 'preview');
    r.classList.remove('hidden');
    $('app').classList.add('artifact-open');
    markActive();
  }

  function openPanel(key, type, src) {
    if (!panel.root) buildPanel();
    if (panel.doc) { leaveDoc(); panel.key = null; }
    const changed = panel.key !== key;
    panel.key = key; panel.type = type; panel.src = src;
    if (changed) { panel.lastDoc = ''; setTab('preview'); }
    panel.root.classList.remove('hidden');
    $('app').classList.add('artifact-open');
    renderPanel(changed);
    markActive();
  }

  function closePanel() {
    if (!panel.root) return;
    panel.root.classList.add('hidden');
    leaveDoc();
    panel.root.querySelector('.ap-frame').srcdoc = '';
    panel.lastDoc = ''; panel.key = null;
    $('app').classList.remove('artifact-open');
    markActive();
  }

  function markActive() {
    document.querySelectorAll('.artifact-card').forEach((c) => c.classList.toggle('active', c.dataset.key === panel.key));
  }

  // ---------- Tarjetas en los mensajes ----------
  // Gancho: se llama desde fillAssistant tras pintar el cuerpo del mensaje.
  function enhance(msgEl, m, index) {
    if (m.isError) return;
    const open = ((m.content || '').match(/^\s*(```|~~~)/gm) || []).length % 2 === 1;
    const pres = [...msgEl.querySelectorAll('.body pre[data-lang]')];
    let k = 0;
    pres.forEach((pre, pi) => {
      const src = pre.querySelector('code')?.textContent.replace(/\n$/, '') || '';
      const type = classify(pre.dataset.lang, src);
      if (!type) return;
      const key = index + ':' + k++;
      const generating = !!m.streaming && open && pi === pres.length - 1;
      const lines = src ? src.split('\n').length : 0;
      const card = el('div', 'artifact-card');
      card.dataset.key = key;
      card.innerHTML = '<div class="ac-icon">' + ICON_DOC + '</div><div class="ac-text"><div class="ac-title"></div><div class="ac-sub"></div></div><button type="button" class="ac-open"></button>';
      card.querySelector('.ac-open').textContent = t('art.open');
      card.querySelector('.ac-title').textContent = guessTitle(type, src);
      card.querySelector('.ac-sub').textContent = TYPES[type].label + ' · ' + (generating ? t('art.generating') : t(lines === 1 ? 'art.line' : 'art.lines', { n: lines }));
      card.addEventListener('click', () => openPanel(key, type, card._src));
      card._src = src;
      pre.replaceWith(card);
      if (panel.key === key && !panel.root.classList.contains('hidden')) { panel.src = src; panel.type = type; renderPanel(false); }
    });
    markActive();
  }

  // ---------- Editar mensaje ----------
  function userActions(msgEl, m, index) {
    const meta = el('div', 'meta user-meta');
    const b = el('button', 'act edit-btn', ICON_EDIT);
    b.title = t('common.edit'); b.setAttribute('aria-label', t('common.edit'));
    b.addEventListener('click', () => startEdit(msgEl, m, index));
    meta.appendChild(b);
    msgEl.appendChild(meta);
  }

  function startEdit(msgEl, m, index) {
    const h = H();
    if (h.state.busy) { toast(t('art.waitBusy')); return; }
    if (msgEl.querySelector('.edit-box')) return;
    const bubble = msgEl.querySelector('.bubble');
    const box = el('div', 'edit-box');
    const ta = el('textarea');
    ta.value = m.content || '';
    ta.rows = 3;
    const row = el('div', 'edit-actions');
    const cancel = el('button', 'btn ghost', t('common.cancel')); cancel.type = 'button';
    const ok = el('button', 'btn primary', t('composer.send')); ok.type = 'button';
    row.append(cancel, ok);
    box.append(ta, row);
    if (bubble) bubble.replaceWith(box); else msgEl.insertBefore(box, msgEl.querySelector('.meta'));
    msgEl.classList.add('editing');
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 320) + 'px'; };
    ta.addEventListener('input', grow); grow();
    ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);

    const close = () => h.renderAll();
    const submit = () => {
      const text = ta.value.trim();
      if (!text && !m.images?.length) return;
      if (h.state.busy) return;
      const msgs = h.state.messages;
      msgs[index] = { ...m, content: text };
      msgs.length = index + 1; // descarta todo lo posterior
      h.complete(); // renderiza, genera la respuesta y llama a persist()
    };
    cancel.addEventListener('click', close);
    ok.addEventListener('click', submit);
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
    });
  }

  // ---------- Exportar chat ----------
  function toMarkdown() {
    const { state } = H();
    const title = state.title || t('chat.untitled');
    const out = ['# ' + title, '', t('export.exportedOn', { date: new Date().toLocaleString(BridgeI18n.locale, { dateStyle: 'long', timeStyle: 'short' }) }), ''];
    for (const m of state.messages) {
      if ((m.role !== 'user' && m.role !== 'assistant') || m.isError) continue;
      const text = (m.content || '').trim();
      const imgs = m.images?.length ? m.images.map(() => t('export.image')).join(' ') : '';
      if (!text && !imgs) continue;
      out.push('## ' + t(m.role === 'user' ? 'export.you' : 'export.assistant'), '');
      if (imgs) out.push(imgs, '');
      if (text) out.push(text, '');
    }
    const extra = window.BridgeProvenance?.exportAppendix?.(state.messages);
    if (extra) out.push(extra);
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
  }

  function buildExport() {
    const title = $('chat-title');
    if (!title) return;
    const wrap = el('div', 'export-wrap');
    wrap.id = 'export-wrap';
    wrap.innerHTML =
      '<button type="button" id="export-btn" class="icon-btn" data-i18n-title="export.title" data-i18n-aria-label="export.title" aria-haspopup="true">' + ICON_DOWN + '</button>' +
      '<div id="export-menu" class="export-menu hidden"><button type="button" data-exp="file" data-i18n="export.file"></button><button type="button" data-exp="copy" data-i18n="export.copy"></button></div>';
    BridgeI18n.apply(wrap);
    title.after(wrap);
    const menu = wrap.querySelector('#export-menu');
    wrap.querySelector('#export-btn').addEventListener('click', (e) => { e.stopPropagation(); menu.classList.toggle('hidden'); });
    document.addEventListener('click', () => menu.classList.add('hidden'));
    menu.addEventListener('click', (e) => {
      const b = e.target.closest('[data-exp]');
      if (!b) return;
      menu.classList.add('hidden');
      const md = toMarkdown();
      if (b.dataset.exp === 'copy') copy(md);
      else {
        const d = new Date().toISOString().slice(0, 10);
        download(slug(H().state.title || 'chat') + '-' + d + '.md', md, 'text/markdown');
      }
    });
  }

  // El panel se retraduce solo (data-i18n); falta lo que se pinta con JS.
  document.addEventListener('bridgeai:lang', () => {
    if (!panel.root) return;
    const r = panel.root;
    if (panel.doc || !TYPES[panel.type]) return; // los documentos los repinta su dueño
    r.querySelector('.ap-title').textContent = guessTitle(panel.type, panel.src);
    r.querySelector('.ap-type').textContent = TYPES[panel.type].label;
  });

  buildExport();
  window.BridgeArtifacts = { enhance, userActions, openPanel, openDoc, closePanel, toMarkdown, _classify: classify, isOpen: (key) => !!panel.root && !panel.root.classList.contains('hidden') && panel.key === key };
})();
