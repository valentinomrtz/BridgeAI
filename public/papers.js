// Botón «⬇ PDF» de las tarjetas de artículos y de la biblioteca.
// El servidor (papers.mjs) busca el PDF en fuentes de acceso abierto y lo guarda en
// Documentos\BridgeAI\AAAA_MM_DD. Si no está en abierto, se ofrece abrir el DOI en
// Sci-Hub (www.sci-hub.box pide verificar que eres humano, por eso se abre en el
// navegador) y después «Importar desde Descargas» mueve ese PDF a la carpeta del día.
(function () {
  'use strict';

  const ctx = { token: () => null, toast: () => {} };
  const SCIHUB = 'https://www.sci-hub.box/';

  Object.assign(BridgeI18n.DICT.es, {
    'pdf.get': 'Descargar PDF',
    'pdf.getting': 'Buscando PDF…',
    'pdf.done': 'PDF descargado',
    'pdf.already': 'Ya estaba descargado',
    'pdf.savedIn': 'Guardado en {dir}',
    'pdf.from': 'fuente: {src}',
    'pdf.open': 'Mostrar en la carpeta',
    'pdf.notOa': 'No hay versión en acceso abierto de este artículo.',
    'pdf.oaFailed': 'Hay {n} enlace(s) en acceso abierto, pero ninguno ha entregado el PDF (la editorial puede bloquear descargas automáticas).',
    'pdf.openOa': 'Abrir la versión en abierto',
    'pdf.scihub': 'Abrir en Sci-Hub',
    'pdf.scihubHint': 'Sci-Hub pide verificar que eres humano. Si allí (o en la versión en abierto) aparece el PDF, descárgalo y pulsa «Importar desde Descargas»; si no lo encuentra, ese documento no está en Sci-Hub.',
    'pdf.import': 'Importar desde Descargas',
    'pdf.imported': 'Importado {file}',
    'pdf.noDoi': 'Sin DOI no se puede buscar el PDF.',
  });
  Object.assign(BridgeI18n.DICT.en, {
    'pdf.get': 'Download PDF',
    'pdf.getting': 'Looking for the PDF…',
    'pdf.done': 'PDF downloaded',
    'pdf.already': 'Already downloaded',
    'pdf.savedIn': 'Saved in {dir}',
    'pdf.from': 'source: {src}',
    'pdf.open': 'Show in folder',
    'pdf.notOa': 'There is no open-access version of this paper.',
    'pdf.oaFailed': 'There are {n} open-access link(s), but none returned the PDF (the publisher may block automatic downloads).',
    'pdf.openOa': 'Open the open-access version',
    'pdf.scihub': 'Open in Sci-Hub',
    'pdf.scihubHint': 'Sci-Hub asks you to verify you are human. If the PDF shows up there (or in the open-access version), download it and press "Import from Downloads"; if it is not found, that document is not on Sci-Hub.',
    'pdf.import': 'Import from Downloads',
    'pdf.imported': 'Imported {file}',
    'pdf.noDoi': 'Without a DOI the PDF cannot be looked up.',
  });

  const t = (k, v) => BridgeI18n.t(k, v);
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  const DOI_RE = /^10\.\d{4,9}\/\S+$/;
  const cleanDoi = (d) => String(d || '').trim().replace(/^(https?:\/\/)?(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');

  async function call(path, body) {
    const res = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ctx.token(), 'X-BridgeAI-Lang': BridgeI18n.lang },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t('err.http', { n: res.status }));
    return data;
  }

  function smallButton(text, onClick) {
    const b = el('button', 'acad-save pdf-act', text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  // Devuelve { button, box } o null si el artículo no tiene DOI.
  function button(getPaper) {
    const first = getPaper();
    const doi = cleanDoi(first?.doi);
    if (!DOI_RE.test(doi)) return null;
    const wrap = el('span', 'pdf-wrap');
    const b = el('button', 'acad-save pdf-get', '⬇ ' + t('pdf.get'));
    b.type = 'button';
    const box = el('div', 'pdf-box hidden');
    wrap.append(b);

    function showSaved(r, label) {
      box.innerHTML = '';
      box.classList.remove('hidden', 'pdf-warn');
      box.appendChild(el('div', '', '✓ ' + label + ' · ' + t('pdf.savedIn', { dir: r.folder || r.dir }) + (r.source ? ' (' + t('pdf.from', { src: r.source }) + ')' : '')));
      box.appendChild(el('div', 'acad-dim pdf-file', r.file));
      const open = smallButton('📂 ' + t('pdf.open'), () => call('/bridge/papers/open', { path: r.path }).catch((e) => ctx.toast(e.message, 6000)));
      box.appendChild(open);
      b.textContent = '✓ ' + t('pdf.done');
      b.classList.add('acad-saved');
      b.disabled = true;
    }

    function showMissing(r) {
      box.innerHTML = '';
      box.classList.remove('hidden');
      box.classList.add('pdf-warn');
      box.appendChild(el('div', '', r.reason === 'oa_failed' ? t('pdf.oaFailed', { n: r.tried }) : t('pdf.notOa')));
      if (r.oa_url && /^https?:\/\//i.test(r.oa_url)) {
        const oa = el('a', 'acad-save pdf-act', '🌐 ' + t('pdf.openOa'));
        oa.href = r.oa_url;
        oa.target = '_blank';
        oa.rel = 'noopener noreferrer';
        box.appendChild(oa);
      }
      const a = el('a', 'acad-save pdf-act pdf-scihub', '🔓 ' + t('pdf.scihub'));
      a.href = r.scihub || SCIHUB + doi;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      const imp = smallButton('📥 ' + t('pdf.import'), async () => {
        imp.disabled = true;
        try {
          const res = await call('/bridge/papers/import', getPaper());
          showSaved(res, t('pdf.imported', { file: res.from || '' }));
        } catch (e) {
          imp.disabled = false;
          ctx.toast(e.message, 7000);
        }
      });
      box.append(a, imp, el('div', 'acad-dim pdf-hint', t('pdf.scihubHint')));
      b.disabled = false;
      b.textContent = '⬇ ' + t('pdf.get');
    }

    b.addEventListener('click', async () => {
      b.disabled = true;
      b.textContent = '⏳ ' + t('pdf.getting');
      try {
        const r = await call('/bridge/papers/download', { ...getPaper(), doi });
        if (r.ok) showSaved(r, r.already ? t('pdf.already') : t('pdf.done'));
        else showMissing(r);
      } catch (e) {
        b.disabled = false;
        b.textContent = '⬇ ' + t('pdf.get');
        ctx.toast(e.message, 7000);
      }
    });
    return { button: wrap, box };
  }

  function init(opts) { Object.assign(ctx, opts || {}); }

  window.BridgePapers = { init, button, _core: { cleanDoi, DOI_RE } };
})();
