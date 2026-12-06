// BridgeAI: registro por mensaje (qué modelo respondió, qué fuentes se consultaron, qué código
// se ejecutó), apéndice de exportación, registro JSON y generador de declaración de uso de IA.
// Ganchos: app.js llama a recordStep(reply, step) tras cada herramienta y a finish(reply) al
// terminar la respuesta; artifacts.js añade exportAppendix(messages) al Markdown exportado.
// El registro vive en message.meta.prov, que ya se guarda con el chat.
(function () {
  'use strict';

  const t = (k, v) => BridgeI18n.t(k, v);
  const STYLE_KEY = 'bridgeai.acad.style';
  const SOURCE_TOOLS = new Set(['search_papers', 'get_paper', 'verify_references', 'format_citation', 'check_journal', 'web_search', 'fetch_url', 'read_file', 'search_files']);
  const DOI_RE = /10\.\d{4,9}\/[^\s"'<>\])},;]+/g;
  const MAX_LOG = 60;
  const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const cleanDoi = (d) => d.replace(/[.,;:)\]]+$/, '').toLowerCase();

  Object.assign(BridgeI18n.DICT.es, {
    'prov.menu.decl': 'Declaración de uso de IA…',
    'prov.menu.json': 'Descargar registro (JSON)',
    'prov.menu.bib': 'Exportar con bibliografía formateada (.md)',
    'prov.sources': 'Fuentes consultadas',
    'prov.noSources': '_Sin consultas a fuentes en este chat._',
    'prov.bibliography': 'Bibliografía (DOI consultados)',
    'prov.models': 'Modelos que respondieron',
    'prov.code': 'Código ejecutado',
    'prov.aiNotice': 'Aviso de transparencia: el contenido de este documento ha sido generado, en todo o en parte, por sistemas de inteligencia artificial (Reglamento (UE) 2024/1689, art. 50). Puede contener errores o referencias inexactas: verifica las fuentes antes de usarlo. El autor humano es responsable del uso que haga de él.',
    'prov.bibNote': 'Generada con format_citation (estilo {style}). Revisa el formato antes de entregar.',
    'prov.bibFail': 'No se pudo formatear la bibliografía; se exporta la lista de DOI.',
    'prov.d.title': 'Declaración de uso de IA',
    'prov.d.intro': 'Genera un texto listo para pegar, rellenado con el registro de este chat. Revísalo y ajústalo: la responsabilidad del contenido es tuya.',
    'prov.d.ctx': 'Contexto',
    'prov.d.ctx.journal': 'Artículo de revista',
    'prov.d.ctx.thesis': 'TFG / TFM / tesis',
    'prov.d.ctx.course': 'Trabajo de clase',
    'prov.d.lang': 'Idioma del texto',
    'prov.d.uses': 'Para qué se usó la IA',
    'prov.d.use.search': 'Búsqueda bibliográfica',
    'prov.d.use.refs': 'Verificación de referencias',
    'prov.d.use.writing': 'Redacción y edición',
    'prov.d.use.translation': 'Traducción',
    'prov.d.use.data': 'Análisis de datos',
    'prov.d.use.code': 'Código',
    'prov.d.statement': 'Declaración',
    'prov.d.cite': 'Cómo citar la IA',
    'prov.d.citeNote': 'APA 7 y MLA 9 piden citar la herramienta, aunque el chat no sea recuperable por otros. Comprueba la guía de tu revista o centro.',
    'prov.d.copy': 'Copiar declaración',
    'prov.d.json': 'Descargar registro JSON',
    'prov.d.noLog': 'Este chat no tiene registro de modelos: completa los datos entre corchetes.',
    'prov.d.apa': 'APA 7',
    'prov.d.mla': 'MLA 9',
    'prov.d.noModels': '(sin modelos registrados)',
  });
  Object.assign(BridgeI18n.DICT.en, {
    'prov.menu.decl': 'AI-use disclosure…',
    'prov.menu.json': 'Download log (JSON)',
    'prov.menu.bib': 'Export with formatted bibliography (.md)',
    'prov.sources': 'Sources consulted',
    'prov.noSources': '_No source queries in this chat._',
    'prov.bibliography': 'Bibliography (DOIs consulted)',
    'prov.models': 'Models that answered',
    'prov.code': 'Code executed',
    'prov.aiNotice': 'Transparency notice: the content of this document was generated, in whole or in part, by artificial intelligence systems (Regulation (EU) 2024/1689, art. 50). It may contain errors or inaccurate references: verify the sources before using it. The human author is responsible for how it is used.',
    'prov.bibNote': 'Generated with format_citation ({style} style). Check the formatting before submitting.',
    'prov.bibFail': 'Could not format the bibliography; the DOI list is exported instead.',
    'prov.d.title': 'AI-use disclosure',
    'prov.d.intro': 'Generates ready-to-paste text filled in from this chat\'s log. Review and adjust it: you are responsible for the content.',
    'prov.d.ctx': 'Context',
    'prov.d.ctx.journal': 'Journal article',
    'prov.d.ctx.thesis': 'Bachelor\'s / Master\'s / PhD thesis',
    'prov.d.ctx.course': 'Coursework',
    'prov.d.lang': 'Text language',
    'prov.d.uses': 'What the AI was used for',
    'prov.d.use.search': 'Literature search',
    'prov.d.use.refs': 'Reference checking',
    'prov.d.use.writing': 'Writing and editing',
    'prov.d.use.translation': 'Translation',
    'prov.d.use.data': 'Data analysis',
    'prov.d.use.code': 'Code',
    'prov.d.statement': 'Statement',
    'prov.d.cite': 'How to cite the AI',
    'prov.d.citeNote': 'APA 7 and MLA 9 ask you to cite the tool even if others cannot retrieve the chat. Check your journal or institution guidelines.',
    'prov.d.copy': 'Copy statement',
    'prov.d.json': 'Download JSON log',
    'prov.d.noLog': 'This chat has no model log: fill in the bracketed details.',
    'prov.d.apa': 'APA 7',
    'prov.d.mla': 'MLA 9',
    'prov.d.noModels': '(no models recorded)',
  });

  // ---------- Registro ----------
  const prov = (reply) => ((reply.meta ||= {}).prov ||= { models: [], tools: [], code: [] });
  const modelKey = (m) => (m.platform || '?') + '/' + (m.model || '?');
  const styleNow = () => localStorage.getItem(STYLE_KEY) || 'apa';

  function noteModel(reply) {
    const p = prov(reply);
    if (!reply.meta.model && !reply.meta.platform) return;
    const m = { platform: reply.meta.platform || '', model: reply.meta.model || '' };
    if (!p.models.some((x) => modelKey(x) === modelKey(m))) p.models.push(m);
  }

  function queryOf(args) {
    const a = args || {};
    const v = a.query ?? a.q ?? a.url ?? a.id ?? a.ids ?? a.doi ?? a.path ?? a.pattern ?? a.references;
    if (Array.isArray(v)) return clip(v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' | '), 400);
    return v == null ? '' : clip(typeof v === 'string' ? v : JSON.stringify(v), 400);
  }

  function recordStep(reply, step) {
    try {
      if (!reply || !step) return;
      const p = prov(reply);
      noteModel(reply);
      const at = new Date().toISOString();
      if (step.name === 'run_javascript') {
        if (p.code.length < MAX_LOG) p.code.push({ at, src: clip(step.args?.code, 3000), ok: step.status === 'ok' });
      } else if (SOURCE_TOOLS.has(step.name) && p.tools.length < MAX_LOG) {
        const blob = JSON.stringify([step.args, step.data, step.sources]) || '';
        const dois = [...new Set((blob.match(DOI_RE) || []).map(cleanDoi))].slice(0, 40);
        p.tools.push({ n: step.name, at, q: queryOf(step.args), s: step.status, ...(dois.length ? { dois } : {}) });
      }
    } catch { /* el registro nunca debe romper el chat */ }
  }

  function finish(reply) {
    try {
      if (!reply || reply.isError) return;
      const p = prov(reply);
      noteModel(reply);
      p.at = new Date().toISOString();
      p.style = styleNow();
      p.lang = BridgeI18n.lang;
      if (!p.models.length && !p.tools.length && !p.code.length) delete reply.meta.prov;
    } catch { /* idem */ }
  }

  // ---------- Agregado del chat ----------
  function collect(messages) {
    const log = { models: [], tools: [], code: [], dois: [], first: '', last: '', styles: [] };
    const seen = new Set();
    for (const m of messages || []) {
      if (m.role !== 'assistant' || m.isError) continue;
      const p = m.meta?.prov;
      const models = p?.models?.length ? p.models : (m.meta?.model ? [{ platform: m.meta.platform || '', model: m.meta.model }] : []);
      for (const x of models) if (!seen.has(modelKey(x))) { seen.add(modelKey(x)); log.models.push(x); }
      if (p) {
        log.tools.push(...p.tools); log.code.push(...p.code);
        if (p.style && !log.styles.includes(p.style)) log.styles.push(p.style);
        if (p.research) log.research = (log.research || 0) + 1; // modo Investigación (research.js)
        if (p.at) { if (!log.first || p.at < log.first) log.first = p.at; if (p.at > log.last) log.last = p.at; }
      }
      for (const it of m.refcheck?.items || []) if (it.d) log.dois.push(cleanDoi(it.d));
    }
    for (const x of log.tools) for (const d of x.dois || []) log.dois.push(d);
    for (const x of log.tools) if (x.n === 'get_paper' || x.n === 'format_citation') for (const d of x.q.match(DOI_RE) || []) log.dois.push(cleanDoi(d));
    log.dois = [...new Set(log.dois)];
    return log;
  }

  const fmtTime = (iso) => { try { return new Date(iso).toLocaleString(BridgeI18n.locale, { dateStyle: 'short', timeStyle: 'short' }); } catch { return iso; } };

  // ---------- Exportación ----------
  function exportAppendix(messages) {
    const log = collect(messages);
    const out = ['', '---', '', '## ' + t('prov.sources'), ''];
    if (log.tools.length) for (const x of log.tools) out.push(`- \`${x.n}\` · ${fmtTime(x.at)}${x.q ? ' · ' + x.q.replace(/\s+/g, ' ') : ''}${x.s && x.s !== 'ok' ? ' (' + x.s + ')' : ''}`);
    else out.push(t('prov.noSources'));
    out.push('');
    if (log.models.length) out.push('**' + t('prov.models') + ':** ' + log.models.map((m) => `${m.model || '?'} (${m.platform || '?'})`).join(', '), '');
    if (log.dois.length) out.push('### ' + t('prov.bibliography'), '', ...log.dois.map((d) => `- https://doi.org/${d}`), '');
    if (log.code.length) {
      out.push('### ' + t('prov.code'), '');
      for (const c of log.code) out.push(fmtTime(c.at), '', '```js', c.src, '```', '');
    }
    out.push('> ' + t('prov.aiNotice'), '');
    return out.join('\n');
  }

  async function formattedBibliography(dois) {
    const style = ['apa', 'vancouver', 'ieee', 'chicago', 'iso690'].includes(styleNow()) ? styleNow() : 'apa';
    const lines = [];
    for (let i = 0; i < dois.length; i += 20) {
      const res = await fetch('/bridge/tool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('bridgeai.token'), 'X-BridgeAI-Lang': BridgeI18n.lang },
        body: JSON.stringify({ name: 'format_citation', args: { ids: dois.slice(i, i + 20), style }, mode: 'run' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.result?.citations) throw new Error('format_citation');
      for (const c of data.result.citations) lines.push(c.text ? c.text : `https://doi.org/${c.id}`);
    }
    return { style, lines };
  }

  function jsonLog() {
    const { state } = window.BridgeHost;
    const log = collect(state.messages);
    return JSON.stringify({
      app: 'BridgeAI', exportedAt: new Date().toISOString(), title: state.title || '', notice: t('prov.aiNotice'),
      models: log.models, citationStyles: log.styles, sources: log.tools, code: log.code, dois: log.dois,
      messages: state.messages.filter((m) => m.role === 'assistant' && !m.isError && m.meta?.prov).map((m) => ({ ...m.meta.prov, latencyMs: m.meta.latency })),
    }, null, 2);
  }

  function save(name, text, mime) {
    const url = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  const fileBase = () => ((window.BridgeHost.state.title || 'chat').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 50) || 'chat') + '-' + new Date().toISOString().slice(0, 10);
  const copy = (text) => navigator.clipboard.writeText(text).then(() => window.BridgeHost.toast(t('common.copied'))).catch(() => window.BridgeHost.toast(t('common.copyFailed')));

  async function exportWithBibliography() {
    const H = window.BridgeHost;
    let md = window.BridgeArtifacts.toMarkdown();
    const log = collect(H.state.messages);
    if (log.dois.length) {
      try {
        const { style, lines } = await formattedBibliography(log.dois);
        const plain = '### ' + t('prov.bibliography') + '\n\n' + log.dois.map((d) => `- https://doi.org/${d}`).join('\n') + '\n';
        const formatted = '### ' + t('prov.bibliography') + '\n\n' + lines.map((l) => '- ' + l.replace(/\n+/g, ' ')).join('\n') + '\n\n_' + t('prov.bibNote', { style }) + '_\n';
        md = md.includes(plain) ? md.replace(plain, formatted) : md + '\n' + formatted;
      } catch { H.toast(t('prov.bibFail')); }
    }
    save(fileBase() + '.md', md, 'text/markdown');
  }

  // ---------- Declaración de uso de IA ----------
  const PROVIDERS = {
    groq: ['Groq', 'https://groq.com'], google: ['Google', 'https://ai.google.dev'], gemini: ['Google', 'https://ai.google.dev'],
    openrouter: ['OpenRouter', 'https://openrouter.ai'], mistral: ['Mistral AI', 'https://mistral.ai'], cerebras: ['Cerebras', 'https://www.cerebras.ai'],
    github: ['GitHub Models', 'https://github.com/marketplace/models'], nvidia: ['NVIDIA', 'https://build.nvidia.com'], cohere: ['Cohere', 'https://cohere.com'],
    sambanova: ['SambaNova', 'https://sambanova.ai'], cloudflare: ['Cloudflare Workers AI', 'https://developers.cloudflare.com/workers-ai'], huggingface: ['Hugging Face', 'https://huggingface.co'],
  };
  const provName = (p) => (PROVIDERS[String(p || '').toLowerCase()]?.[0]) || p || '';
  const provUrl = (p) => PROVIDERS[String(p || '').toLowerCase()]?.[1] || '';
  const modelLabel = (m) => String(m.model || '?').replace(/^models\//, '');

  const USES = {
    search: { es: 'la búsqueda bibliográfica', en: 'literature searching' },
    refs: { es: 'la verificación de referencias bibliográficas', en: 'checking bibliographic references' },
    writing: { es: 'la revisión y mejora de la redacción', en: 'revising and improving the writing' },
    translation: { es: 'la traducción de textos', en: 'translating text' },
    data: { es: 'el apoyo al análisis de datos', en: 'supporting data analysis' },
    code: { es: 'la generación y ejecución de código', en: 'generating and running code' },
  };
  const list = (a, lang) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + (lang === 'es' ? ' y ' : ' and ') + a[a.length - 1];
  const dateLong = (iso, lang) => new Date(iso).toLocaleDateString(lang === 'es' ? 'es-ES' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

  function statement(opts, log) {
    const { ctx, lang, uses } = opts;
    const es = lang === 'es';
    const tools = log.models.length ? list(log.models.map((m) => `${modelLabel(m)}${m.platform ? ' (' + provName(m.platform) + ')' : ''}`), lang) : (es ? '[herramienta de IA]' : '[AI tool]');
    let when;
    if (log.first) {
      const a = dateLong(log.first, lang), b = dateLong(log.last, lang);
      when = a === b ? (es ? `el ${a}` : `on ${a}`) : (es ? `entre el ${a} y el ${b}` : `between ${a} and ${b}`);
    } else when = es ? '[fecha]' : '[date]';
    const what = uses.length ? list(uses.map((u) => USES[u][lang]), lang) : (es ? '[finalidad]' : '[purpose]');
    const extra = [];
    if (uses.includes('refs') || uses.includes('search')) extra.push(es
      ? 'Las referencias bibliográficas se contrastaron con las bases Crossref/OpenAlex y se comprobaron manualmente.'
      : 'The references were cross-checked against Crossref/OpenAlex and verified manually.');
    if (log.research) extra.push(es
      ? 'La búsqueda bibliográfica, el cribado por título y resumen, la extracción de datos a una tabla de evidencias y la síntesis se realizaron con un flujo asistido por IA (modo Investigación de BridgeAI, con diagrama PRISMA 2020); los resultados se revisaron manualmente.'
      : 'The literature search, title and abstract screening, data extraction into an evidence table and the synthesis were carried out with an AI-assisted workflow (BridgeAI Research mode, with a PRISMA 2020 diagram); the results were reviewed manually.');
    if (log.tools.length || log.code.length) extra.push(es
      ? 'El registro de consultas y código ejecutado se conserva y puede facilitarse a quien lo solicite.'
      : 'The log of queries and executed code is retained and can be provided on request.');
    const tail = extra.join(' ');
    let body;
    if (ctx === 'journal') body = es
      ? `Declaración sobre el uso de inteligencia artificial generativa. Durante la preparación de este trabajo, los autores utilizaron ${tools} ${when} para ${what}. Tras utilizar estas herramientas, los autores revisaron y editaron el contenido según fue necesario y asumen toda la responsabilidad por el contenido de la publicación. Las herramientas de IA no cumplen los criterios de autoría y no figuran como autores.`
      : `Declaration of generative AI use. During the preparation of this work, the authors used ${tools} ${when} for ${what}. After using these tools, the authors reviewed and edited the content as needed and take full responsibility for the content of the publication. AI tools do not meet authorship criteria and are not listed as authors.`;
    else if (ctx === 'thesis') body = es
      ? `Declaración de uso de inteligencia artificial. En la elaboración de este trabajo se ha utilizado ${tools} ${when} como herramienta de apoyo para ${what}. Todo el contenido ha sido revisado, contrastado y editado por el autor, que es el único responsable del trabajo presentado y de la veracidad de las fuentes citadas. La herramienta no es autora del trabajo.`
      : `Statement on the use of artificial intelligence. In preparing this thesis, ${tools} was used ${when} as a support tool for ${what}. All content was reviewed, verified and edited by the author, who is solely responsible for the submitted work and for the accuracy of the cited sources. The tool is not an author of the work.`;
    else body = es
      ? `Uso de IA: he utilizado ${tools} ${when} para ${what}. He revisado y contrastado el resultado y soy responsable del contenido que entrego.`
      : `AI use: I used ${tools} ${when} for ${what}. I reviewed and verified the output and I am responsible for the content I submit.`;
    return body + (tail ? ' ' + tail : '');
  }

  const MONTHS_MLA = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];
  function citations(log, title) {
    const when = log.last ? new Date(log.last) : new Date();
    const year = when.getFullYear();
    const mla = `${when.getDate()} ${MONTHS_MLA[when.getMonth()]} ${year}`;
    return log.models.map((m) => {
      const name = modelLabel(m), p = provName(m.platform), url = provUrl(m.platform);
      const host = url.replace(/^https?:\/\//, '');
      const prompt = clip(title || 'Chat', 60);
      return {
        label: `${name}${p ? ' (' + p + ')' : ''}`,
        apa: `${p || '[Provider]'}. (${year}). *${name}* [Large language model]${url ? '. ' + url : ''}`,
        apaText: `(${p || '[Provider]'}, ${year})`,
        mla: `“${prompt}” prompt. *${name}*, ${p || '[Provider]'}, ${mla}${host ? ', ' + host : ''}.`,
      };
    });
  }

  let dlg = null;
  function openDialog() {
    if (dlg) dlg.remove();
    const H = window.BridgeHost;
    const log = collect(H.state.messages);
    const st = { ctx: 'journal', lang: BridgeI18n.lang, uses: new Set(['search', 'refs', 'writing']) };
    const usedTools = new Set(log.tools.map((x) => x.n));
    if (!usedTools.has('search_papers') && !usedTools.has('web_search')) st.uses.delete('search');
    if (!usedTools.has('verify_references') && !log.dois.length) st.uses.delete('refs');
    if (log.code.length) st.uses.add('code');

    dlg = document.createElement('div');
    dlg.className = 'modal prov-modal';
    const card = document.createElement('div');
    card.className = 'modal-card prov-card';
    dlg.appendChild(card);
    const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const select = (labelKey, key, opts) => {
      const l = mk('label', '', t(labelKey));
      const s = document.createElement('select');
      for (const [v, k] of opts) { const o = mk('option', '', t(k)); o.value = v; s.appendChild(o); }
      s.value = st[key];
      s.addEventListener('change', () => { st[key] = s.value; render(); });
      l.appendChild(s);
      return l;
    };
    const row = mk('div', 'prov-row');
    row.append(
      select('prov.d.ctx', 'ctx', [['journal', 'prov.d.ctx.journal'], ['thesis', 'prov.d.ctx.thesis'], ['course', 'prov.d.ctx.course']]),
      (() => { const l = mk('label', '', t('prov.d.lang')); const s = document.createElement('select'); for (const [v, n] of [['es', 'Español'], ['en', 'English']]) { const o = mk('option', '', n); o.value = v; s.appendChild(o); } s.value = st.lang; s.addEventListener('change', () => { st.lang = s.value; render(); }); l.appendChild(s); return l; })(),
    );
    const uses = mk('div', 'prov-uses');
    for (const u of Object.keys(USES)) {
      const l = mk('label');
      const c = document.createElement('input'); c.type = 'checkbox'; c.checked = st.uses.has(u);
      c.addEventListener('change', () => { c.checked ? st.uses.add(u) : st.uses.delete(u); render(); });
      l.append(c, mk('span', '', t('prov.d.use.' + u)));
      uses.appendChild(l);
    }
    const out = mk('textarea', 'prov-out'); out.rows = 7;
    const cites = mk('div', 'prov-cites');
    const actions = mk('div', 'modal-actions');
    const bCopy = mk('button', 'btn primary', t('prov.d.copy')); bCopy.type = 'button';
    const bJson = mk('button', 'btn ghost', t('prov.d.json')); bJson.type = 'button';
    const bClose = mk('button', 'btn ghost', t('common.close')); bClose.type = 'button';
    actions.append(bCopy, bJson, mk('div', 'spacer'), bClose);
    card.append(mk('h2', '', t('prov.d.title')), mk('p', 'muted', t('prov.d.intro')), row, mk('h2', 'sec', t('prov.d.uses')), uses,
      mk('h2', 'sec', t('prov.d.statement')), ...(log.models.length ? [] : [mk('p', 'prov-note', t('prov.d.noLog'))]), out,
      mk('h2', 'sec', t('prov.d.cite')), mk('p', 'prov-note', t('prov.d.citeNote')), cites, actions);

    function citeRow(label, text) {
      const d = mk('div');
      const s = mk('span'); s.append(mk('b', '', label + ': '), document.createTextNode(text));
      const b = mk('button', 'btn ghost', t('common.copy')); b.type = 'button';
      b.addEventListener('click', () => copy(text.replace(/\*/g, '')));
      d.append(s, b);
      return d;
    }
    function render() {
      out.value = statement({ ctx: st.ctx, lang: st.lang, uses: Object.keys(USES).filter((u) => st.uses.has(u)) }, log);
      cites.replaceChildren();
      const cs = citations(log, H.state.title);
      if (!cs.length) { cites.appendChild(mk('p', 'prov-note', t('prov.d.noModels'))); return; }
      for (const c of cs) {
        const box = mk('div', 'prov-cite');
        box.append(mk('b', '', c.label), citeRow(t('prov.d.apa'), c.apa), citeRow(t('prov.d.apa') + ' ' + (BridgeI18n.lang === 'es' ? '(en el texto)' : '(in-text)'), c.apaText), citeRow(t('prov.d.mla'), c.mla));
        cites.appendChild(box);
      }
    }
    render();
    bCopy.addEventListener('click', () => copy(out.value));
    bJson.addEventListener('click', () => save(fileBase() + '-log.json', jsonLog(), 'application/json'));
    const close = () => { dlg.remove(); dlg = null; document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    bClose.addEventListener('click', close);
    dlg.addEventListener('mousedown', (e) => { if (e.target === dlg) close(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(dlg);
  }

  // ---------- Entradas en el menú de exportar ----------
  function mount() {
    const menu = document.getElementById('export-menu');
    if (!menu || menu.querySelector('[data-prov]')) return;
    const add = (id, key, fn) => {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.prov = id; b.textContent = t(key); b.dataset.key = key;
      b.addEventListener('click', () => { menu.classList.add('hidden'); fn(); });
      menu.appendChild(b);
    };
    add('bib', 'prov.menu.bib', exportWithBibliography);
    add('json', 'prov.menu.json', () => save(fileBase() + '-log.json', jsonLog(), 'application/json'));
    add('decl', 'prov.menu.decl', openDialog);
  }
  document.addEventListener('bridgeai:lang', () => {
    document.querySelectorAll('#export-menu [data-prov]').forEach((b) => { b.textContent = t(b.dataset.key); });
    if (dlg) openDialog();
  });
  mount();

  window.BridgeProvenance = { recordStep, finish, exportAppendix, collect, openDialog, jsonLog, statement, citations };
})();
