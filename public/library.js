// Biblioteca de referencias en el cliente (prefijo lib-): vista con búsqueda,
// etiquetas por proyecto, notas, exportación a BibTeX/RIS, «citar» en el estilo
// configurado e importación desde Zotero (solo lectura, en este equipo).
// Los datos viven en el servidor (data/library.json, rutas /bridge/library*).
// academic.js llama a BridgeLibrary.init() y BridgeLibrary.add() desde las tarjetas.
(function () {
  'use strict';

  const STYLE_KEY = 'bridgeai.acad.style';
  const ctx = { token: () => null, toast: () => {} };
  let all = [];        // fichas cargadas
  let tags = [];       // [{tag,count}]
  let total = 0;
  let query = '';
  let tagFilter = '';
  const selected = new Set();
  let root = null;
  let loadSeq = 0;
  let zot = { open: false, results: [], picked: new Set(), error: '', busy: false, q: '' };

  Object.assign(BridgeI18n.DICT.es, {
    'lib.title': 'Biblioteca de referencias',
    'lib.open': 'Biblioteca',
    'lib.hint': 'Guardada solo en este equipo (data/library.json). El modelo puede consultarla con search_library.',
    'lib.search': 'Buscar por título, autor, etiqueta o nota',
    'lib.allTags': 'Todos los proyectos',
    'lib.count': '{n} de {total} referencias',
    'lib.empty': 'Aún no has guardado nada. Usa «Guardar en biblioteca» en las tarjetas de artículos o importa desde Zotero.',
    'lib.noMatch': 'Ninguna referencia coincide.',
    'lib.selectAll': 'Seleccionar todo lo mostrado',
    'lib.selected': '{n} seleccionadas',
    'lib.bibtex': 'BibTeX',
    'lib.ris': 'RIS',
    'lib.exportSel': 'Exportar selección:',
    'lib.exportAll': 'Exportar todo:',
    'lib.cite': 'Citar',
    'lib.citeSel': 'Citar selección',
    'lib.copied': 'Copiado en estilo {style}.',
    'lib.copyFail': 'No se pudo copiar al portapapeles.',
    'lib.remove': 'Quitar',
    'lib.removeSel': 'Quitar selección',
    'lib.confirmRemove': '¿Quitar {n} de la biblioteca?',
    'lib.removed': 'Quitadas de la biblioteca: {n}.',
    'lib.tagsPh': 'Etiquetas del proyecto, separadas por comas',
    'lib.tagSel': 'Añadir etiqueta a la selección',
    'lib.tagSelPh': 'etiqueta',
    'lib.notes': 'Notas',
    'lib.notesPh': 'Tus notas sobre este artículo…',
    'lib.saved': 'Guardado en la biblioteca.',
    'lib.already': 'Ya estaba en la biblioteca.',
    'lib.savedN': 'Importadas {n}; ya existían {m}.',
    'lib.exported': 'Exportadas {n} referencias.',
    'lib.zotero': 'Importar de Zotero',
    'lib.zHint': 'Lee tu biblioteca local de Zotero (solo lectura, 127.0.0.1:23119). Zotero 7 debe estar abierto, con «Permitir que otras aplicaciones de este equipo se comuniquen con Zotero» activado en Ajustes > Avanzado.',
    'lib.zSearch': 'Buscar en Zotero',
    'lib.zPh': 'Título, autor o año (vacío = lo más reciente)',
    'lib.zImport': 'Importar selección',
    'lib.zNone': 'Zotero no ha devuelto resultados.',
    'lib.zTag': 'Etiqueta de proyecto (opcional)',
    'lib.close': 'Cerrar',
    'lib.retracted': 'Retractado',
    'lib.pdf': 'PDF',
    'lib.added': 'Guardado {date}',
  });
  Object.assign(BridgeI18n.DICT.en, {
    'lib.title': 'Reference library',
    'lib.open': 'Library',
    'lib.hint': 'Stored only on this computer (data/library.json). The model can query it with search_library.',
    'lib.search': 'Search by title, author, tag or note',
    'lib.allTags': 'All projects',
    'lib.count': '{n} of {total} references',
    'lib.empty': 'Nothing saved yet. Use "Save to library" on the paper cards or import from Zotero.',
    'lib.noMatch': 'No reference matches.',
    'lib.selectAll': 'Select everything shown',
    'lib.selected': '{n} selected',
    'lib.bibtex': 'BibTeX',
    'lib.ris': 'RIS',
    'lib.exportSel': 'Export selection:',
    'lib.exportAll': 'Export all:',
    'lib.cite': 'Cite',
    'lib.citeSel': 'Cite selection',
    'lib.copied': 'Copied in {style} style.',
    'lib.copyFail': 'Could not copy to the clipboard.',
    'lib.remove': 'Remove',
    'lib.removeSel': 'Remove selection',
    'lib.confirmRemove': 'Remove {n} from the library?',
    'lib.removed': 'Removed from the library: {n}.',
    'lib.tagsPh': 'Project tags, separated by commas',
    'lib.tagSel': 'Add a tag to the selection',
    'lib.tagSelPh': 'tag',
    'lib.notes': 'Notes',
    'lib.notesPh': 'Your notes on this paper…',
    'lib.saved': 'Saved to the library.',
    'lib.already': 'It was already in the library.',
    'lib.savedN': 'Imported {n}; {m} already existed.',
    'lib.exported': 'Exported {n} references.',
    'lib.zotero': 'Import from Zotero',
    'lib.zHint': 'Reads your local Zotero library (read-only, 127.0.0.1:23119). Zotero 7 must be open, with "Allow other applications on this computer to communicate with Zotero" enabled in Settings > Advanced.',
    'lib.zSearch': 'Search Zotero',
    'lib.zPh': 'Title, author or year (empty = most recent)',
    'lib.zImport': 'Import selection',
    'lib.zNone': 'Zotero returned no results.',
    'lib.zTag': 'Project tag (optional)',
    'lib.close': 'Close',
    'lib.retracted': 'Retracted',
    'lib.pdf': 'PDF',
    'lib.added': 'Saved {date}',
  });

  const t = (k, v) => BridgeI18n.t(k, v);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const btn = (text, cls, onClick) => {
    const b = el('button', 'btn ghost ' + (cls || ''), text);
    b.type = 'button';
    if (onClick) b.addEventListener('click', onClick);
    return b;
  };
  const safeHref = (u) => (/^https:\/\//i.test(String(u || '')) ? String(u) : '');
  const styleKey = () => localStorage.getItem(STYLE_KEY) || 'apa';

  async function call(path, method = 'GET', body) {
    const res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ctx.token(), 'X-BridgeAI-Lang': BridgeI18n.lang },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t('err.http', { n: res.status }));
    return data;
  }

  // ---------- API pública ----------
  // Guarda una ficha (desde una tarjeta de artículo o de referencia verificada).
  async function add(paper, projectTags) {
    const body = { ...paper };
    if (Array.isArray(body.authors) === false && typeof body.authors === 'string') body.authors = body.authors.replace(/\bet al\.?$/i, '');
    if (projectTags?.length) body.tags = projectTags;
    const r = await call('/bridge/library', 'POST', body);
    ctx.toast(r.added?.length ? t('lib.saved') : t('lib.already'));
    if (root && !root.classList.contains('hidden')) load();
    return r;
  }

  // ---------- Carga ----------
  async function load() {
    const seq = ++loadSeq;
    try {
      const qs = new URLSearchParams();
      if (query) qs.set('q', query);
      if (tagFilter) qs.set('tag', tagFilter);
      const d = await call('/bridge/library?' + qs);
      if (seq !== loadSeq) return;
      all = d.items || [];
      tags = d.tags || [];
      total = d.total || 0;
      for (const id of [...selected]) if (!all.some((x) => x.id === id)) selected.delete(id);
      if (tagFilter && !tags.some((x) => x.tag === tagFilter)) tagFilter = '';
      paintList();
    } catch (e) {
      ctx.toast(e.message, 6000);
    }
  }

  // ---------- Vista ----------
  function build() {
    root = el('div', 'modal hidden lib-modal');
    root.id = 'library';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !root.classList.contains('hidden')) close(); });
    document.body.appendChild(root);
  }

  function open() {
    if (!root) build();
    root.classList.remove('hidden');
    paintShell();
    load();
    root.querySelector('.lib-search')?.focus();
  }
  function close() { root?.classList.add('hidden'); }

  function paintShell() {
    root.innerHTML = '';
    const card = el('div', 'modal-card lib-card');
    const head = el('div', 'lib-head');
    head.append(el('h2', '', t('lib.title')), btn(t('lib.close'), 'lib-close', close));
    card.append(head, el('p', 'muted', t('lib.hint')));

    const tools = el('div', 'lib-tools');
    const search = el('input', 'lib-search');
    search.type = 'search';
    search.placeholder = t('lib.search');
    search.value = query;
    let timer;
    search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { query = search.value.trim(); load(); }, 200); });
    const tagSel = el('select', 'lib-tagsel');
    tagSel.setAttribute('aria-label', t('lib.allTags'));
    tagSel.addEventListener('change', () => { tagFilter = tagSel.value; load(); });
    tools.append(search, tagSel, btn('📚 ' + t('lib.zotero'), 'lib-zbtn', () => { zot.open = !zot.open; paintZotero(); }));
    card.appendChild(tools);

    card.appendChild(el('div', 'lib-zotero hidden'));
    card.appendChild(el('div', 'lib-bar'));
    card.appendChild(el('div', 'lib-list'));
    root.appendChild(card);
    paintZotero();
  }

  function paintBar() {
    const bar = root.querySelector('.lib-bar');
    if (!bar) return;
    bar.innerHTML = '';
    const lab = el('label', 'lib-check');
    const all1 = el('input');
    all1.type = 'checkbox';
    all1.checked = all.length > 0 && all.every((x) => selected.has(x.id));
    all1.disabled = !all.length;
    all1.addEventListener('change', () => { for (const x of all) all1.checked ? selected.add(x.id) : selected.delete(x.id); paintList(); });
    lab.append(all1, el('span', '', t('lib.selectAll')));
    bar.append(lab, el('span', 'lib-count muted', selected.size ? t('lib.selected', { n: selected.size }) : t('lib.count', { n: all.length, total })));

    const acts = el('div', 'lib-acts');
    const ids = () => (selected.size ? [...selected] : (query || tagFilter ? all.map((x) => x.id) : []));
    const exp = (fmt) => exportFile(fmt, ids());
    acts.append(el('span', 'muted', selected.size ? t('lib.exportSel') : t('lib.exportAll')), btn(t('lib.bibtex'), '', () => exp('bibtex')), btn(t('lib.ris'), '', () => exp('ris')));
    if (selected.size) {
      acts.append(btn(t('lib.citeSel'), '', () => cite([...selected])));
      const ti = el('input', 'lib-tagin');
      ti.placeholder = t('lib.tagSelPh');
      ti.title = t('lib.tagSel');
      ti.maxLength = 40;
      const tb = btn('＋', '', async () => {
        if (!ti.value.trim()) return;
        try { await call('/bridge/library', 'PUT', { ids: [...selected], add_tags: [ti.value.trim()] }); ti.value = ''; load(); } catch (e) { ctx.toast(e.message, 6000); }
      });
      tb.title = t('lib.tagSel');
      acts.append(ti, tb, armedRemove(t('lib.removeSel'), () => removeIds([...selected])));
    }
    bar.appendChild(acts);
  }

  // Botón de quitar con confirmación en dos pasos (sin diálogos del navegador).
  function armedRemove(label, run) {
    const b = btn(label, 'lib-danger');
    let armed = false;
    b.addEventListener('click', () => {
      if (!armed) {
        armed = true;
        b.textContent = t('lib.confirmRemove', { n: selected.size || 1 });
        setTimeout(() => { armed = false; b.textContent = label; }, 4000);
        return;
      }
      run();
    });
    return b;
  }

  async function removeIds(ids) {
    try {
      const r = await call('/bridge/library?id=' + encodeURIComponent(ids.join(',')), 'DELETE');
      for (const id of ids) selected.delete(id);
      ctx.toast(t('lib.removed', { n: r.removed }));
      load();
    } catch (e) { ctx.toast(e.message, 6000); }
  }

  function paintList() {
    if (!root) return;
    const tagSel = root.querySelector('.lib-tagsel');
    if (tagSel) {
      tagSel.innerHTML = '';
      const o0 = el('option', '', t('lib.allTags'));
      o0.value = '';
      tagSel.appendChild(o0);
      for (const x of tags) { const o = el('option', '', `${x.tag} (${x.count})`); o.value = x.tag; tagSel.appendChild(o); }
      tagSel.value = tagFilter;
    }
    paintBar();
    const list = root.querySelector('.lib-list');
    if (!list) return;
    list.innerHTML = '';
    if (!all.length) { list.appendChild(el('p', 'muted lib-empty', total ? t('lib.noMatch') : t('lib.empty'))); return; }
    for (const it of all) list.appendChild(row(it));
  }

  function row(it) {
    const r = el('div', 'lib-row' + (selected.has(it.id) ? ' lib-sel' : ''));
    r.dataset.id = it.id;
    const cb = el('input', 'lib-cb');
    cb.type = 'checkbox';
    cb.checked = selected.has(it.id);
    cb.setAttribute('aria-label', it.title);
    cb.addEventListener('change', () => { cb.checked ? selected.add(it.id) : selected.delete(it.id); r.classList.toggle('lib-sel', cb.checked); paintBar(); });

    const main = el('div', 'lib-main');
    const href = safeHref(it.url) || (it.doi ? 'https://doi.org/' + it.doi : '');
    let title;
    if (href) { title = el('a', 'lib-title', it.title); title.href = href; title.target = '_blank'; title.rel = 'noopener'; } else title = el('span', 'lib-title', it.title);
    const authors = (it.authors || []).slice(0, 4).join('; ') + ((it.authors || []).length > 4 ? ' et al.' : '');
    const meta = el('div', 'lib-meta', [authors, it.year, it.venue].filter(Boolean).join(' · '));
    if (it.oa_pdf && safeHref(it.oa_pdf)) { const a = el('a', 'lib-badge', t('lib.pdf')); a.href = it.oa_pdf; a.target = '_blank'; a.rel = 'noopener'; meta.append(' ', a); }
    main.append(title, meta);

    const tagIn = el('input', 'lib-tags');
    tagIn.value = (it.tags || []).join(', ');
    tagIn.placeholder = t('lib.tagsPh');
    tagIn.setAttribute('aria-label', t('lib.tagsPh'));
    tagIn.addEventListener('change', async () => {
      try { await call('/bridge/library', 'PUT', { id: it.id, tags: tagIn.value }); load(); } catch (e) { ctx.toast(e.message, 6000); }
    });

    const det = el('details', 'lib-notes');
    const sum = el('summary', '', t('lib.notes') + (it.notes ? ' •' : ''));
    const ta = el('textarea');
    ta.rows = 3;
    ta.value = it.notes || '';
    ta.placeholder = t('lib.notesPh');
    ta.addEventListener('change', async () => {
      try { await call('/bridge/library', 'PUT', { id: it.id, notes: ta.value }); it.notes = ta.value; sum.textContent = t('lib.notes') + (ta.value ? ' •' : ''); } catch (e) { ctx.toast(e.message, 6000); }
    });
    det.append(sum, ta);
    if (it.notes) det.open = true;
    const pb = window.BridgePapers?.button(() => ({ doi: it.doi, title: it.title, authors: it.authors, year: it.year, oa_pdf: it.oa_pdf }));
    if (pb) main.append(pb.button, pb.box);
    main.append(tagIn, det);

    const side = el('div', 'lib-side');
    side.append(btn(t('lib.cite'), '', () => cite([it.id])), armedRemove(t('lib.remove'), () => removeIds([it.id])));
    r.append(cb, main, side);
    return r;
  }

  // ---------- Exportar y citar ----------
  async function exportFile(format, ids) {
    try {
      const qs = new URLSearchParams({ format });
      if (ids.length) qs.set('ids', ids.join(','));
      const r = await call('/bridge/library/export?' + qs);
      const blob = new Blob([r.text], { type: 'text/plain;charset=utf-8' });
      const a = el('a');
      a.href = URL.createObjectURL(blob);
      a.download = r.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      ctx.toast(t('lib.exported', { n: r.count }));
    } catch (e) { ctx.toast(e.message, 6000); }
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* alternativa */ }
    const ta = el('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* sin permiso */ }
    ta.remove();
    return ok;
  }

  async function cite(ids) {
    try {
      const style = styleKey();
      const r = await call('/bridge/library/cite', 'POST', { ids, style });
      const text = (r.citations || []).map((c) => c.text).filter(Boolean).join('\n\n');
      ctx.toast((await copyText(text)) ? t('lib.copied', { style }) : t('lib.copyFail'), 4000);
    } catch (e) { ctx.toast(e.message, 6000); }
  }

  // ---------- Zotero ----------
  function paintZotero() {
    const box = root?.querySelector('.lib-zotero');
    if (!box) return;
    box.classList.toggle('hidden', !zot.open);
    if (!zot.open) return;
    box.innerHTML = '';
    box.appendChild(el('p', 'muted', t('lib.zHint')));
    const form = el('div', 'lib-zform');
    const q = el('input');
    q.type = 'search';
    q.placeholder = t('lib.zPh');
    q.value = zot.q;
    const go = btn(t('lib.zSearch'), '', async () => {
      zot.q = q.value.trim();
      zot.busy = true; zot.error = ''; zot.results = []; zot.picked.clear();
      go.disabled = true;
      try { const r = await call('/bridge/zotero?' + new URLSearchParams({ q: zot.q, limit: '40' })); zot.results = r.results || []; zot.none = !zot.results.length; }
      catch (e) { zot.error = e.message; }
      zot.busy = false;
      paintZotero();
    });
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });
    form.append(q, go);
    box.appendChild(form);
    if (zot.error) box.appendChild(el('div', 'error-text', zot.error));
    else if (zot.none) box.appendChild(el('p', 'muted', t('lib.zNone')));
    if (zot.results.length) {
      const list = el('div', 'lib-zlist');
      zot.results.forEach((p, i) => {
        const lab = el('label', 'lib-zrow');
        const c = el('input');
        c.type = 'checkbox';
        c.checked = zot.picked.has(i);
        c.addEventListener('change', () => { c.checked ? zot.picked.add(i) : zot.picked.delete(i); });
        const authors = Array.isArray(p.authors) ? p.authors.slice(0, 3).join('; ') : p.authors;
        lab.append(c, el('span', '', [p.title, [authors, p.year, p.venue].filter(Boolean).join(' · ')].filter(Boolean).join(' — ')));
        list.appendChild(lab);
      });
      box.appendChild(list);
      const foot = el('div', 'lib-zform');
      const ti = el('input');
      ti.placeholder = t('lib.zTag');
      ti.maxLength = 40;
      const imp = btn(t('lib.zImport'), 'primary', async () => {
        const papers = [...zot.picked].map((i) => zot.results[i]).filter(Boolean);
        if (!papers.length) return;
        try {
          const r = await call('/bridge/library', 'POST', { papers, offline: true, tags: ti.value.trim() ? [ti.value.trim()] : [] });
          ctx.toast(t('lib.savedN', { n: r.added?.length || 0, m: r.already_in_library?.length || 0 }));
          zot.picked.clear();
          paintZotero();
          load();
        } catch (e) { zot.error = e.message; paintZotero(); }
      });
      foot.append(ti, imp);
      box.appendChild(foot);
    }
  }

  // ---------- Botón en la barra lateral ----------
  function mountButton() {
    if (document.getElementById('open-library')) return;
    const settings = document.getElementById('open-settings');
    if (!settings?.parentElement) return;
    const b = el('button', 'side-link');
    b.id = 'open-library';
    b.type = 'button';
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg><span></span>';
    b.querySelector('span').textContent = t('lib.open');
    b.addEventListener('click', open);
    settings.parentElement.insertBefore(b, settings);
  }
  document.addEventListener('bridgeai:lang', () => {
    const s = document.querySelector('#open-library span');
    if (s) s.textContent = t('lib.open');
    if (root && !root.classList.contains('hidden')) { paintShell(); paintList(); }
  });

  function init(opts) {
    Object.assign(ctx, opts || {});
    mountButton();
  }
  mountButton();

  window.BridgeLibrary = { init, add, open, close, load };
})();
