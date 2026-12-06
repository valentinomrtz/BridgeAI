// Modo «Investigación» (Fase C): revisión guiada por el CLIENTE, sin dejar la
// orquestación a los modelos pequeños. Pasos fijos:
//   1. plan de búsqueda (una llamada al modelo, JSON, editable por el usuario);
//   2. search_papers por cada consulta (vía /bridge/tool), sin duplicados;
//   3. cribado por título y resumen en lotes (JSON include/exclude + motivo);
//   4. tabla de evidencias extraída SOLO del resumen;
//   5. informe escrito SOLO con la tabla y citas [n], referencias generadas en
//      código (las verifica afterReply / verify_references);
//   6. diagrama PRISMA 2020 en SVG generado aquí (no por el modelo) + CSV;
//   7. verificación cruzada opcional con un segundo modelo.
// Ganchos: app.js complete() llama a claims()/run(); fillAssistant() llama a decorate().
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const t = (k, v) => BridgeI18n.t(k, v);
  const H = () => window.BridgeHost;
  const ON_KEY = 'bridgeai.research';
  const AUTO_KEY = 'bridgeai.research.auto';
  const XON_KEY = 'bridgeai.research.xcheck';
  const XMODEL_KEY = 'bridgeai.research.xmodel';
  const LIMITS = { queries: 6, perQuery: 10, maxScreen: 40, maxInclude: 12, screenBatch: 8, extractBatch: 4 };
  const SOURCES = ['auto', 'openalex', 'pubmed', 'europepmc', 'crossref', 'semanticscholar', 'arxiv', 'core'];
  const REASONS = ['off_topic', 'population', 'design', 'outcome', 'not_research', 'other'];
  const NR = 'NR';

  let enabled = localStorage.getItem(ON_KEY) === '1';
  let pending = null; // { reply, resolve } mientras se revisa el plan

  // ---------- Textos ----------
  Object.assign(BridgeI18n.DICT.es, {
    'res.chip': 'Investigación',
    'res.chipOn': 'Modo Investigación activado: tu próxima pregunta lanza una revisión guiada (plan de búsqueda, búsqueda en bases científicas, cribado, tabla de evidencias, informe con referencias verificadas y diagrama PRISMA). Pulsa para desactivarlo.',
    'res.chipOff': 'Activar el modo Investigación (revisión guiada de la literatura)',
    'res.toastOn': 'Modo Investigación activado',
    'res.toastOff': 'Modo Investigación desactivado',
    'res.placeholder': 'Escribe tu pregunta de investigación…',
    'res.needWeb': 'El modo Investigación necesita internet para consultar las bases científicas. Activa «Internet» en Ajustes y vuelve a intentarlo.',
    'res.needWebPriv': 'Este chat es confidencial y no usa internet, así que el modo Investigación no puede buscar artículos. Desactiva el modo confidencial o abre un chat normal.',
    'res.noQuestion': 'Escribe una pregunta de investigación para empezar.',
    'label.research_plan': 'Plan de búsqueda',
    'label.research_screen': 'Cribado por título y resumen',
    'label.research_extract': 'Tabla de evidencias',
    'label.research_report': 'Informe',
    'label.research_xcheck': 'Verificación cruzada',
    'res.d.queries': '{n} consultas',
    'res.d.batches': '{n} artículos en {b} lotes',
    'res.d.studies': '{n} estudios',
    'res.plan.fallback': 'El modelo no devolvió un plan válido; se usa un plan básico a partir de tu pregunta.',
    'res.plan.title': 'Plan de búsqueda: revísalo y edítalo antes de buscar',
    'res.plan.queries': 'Consultas (una por línea, máximo {n})',
    'res.plan.from': 'Año desde',
    'res.plan.to': 'Año hasta',
    'res.plan.types': 'Tipos de estudio (separados por comas)',
    'res.plan.criteria': 'Criterios de inclusión',
    'res.plan.source': 'Fuente',
    'res.plan.auto': 'No volver a preguntar (aprobar el plan automáticamente)',
    'res.plan.run': 'Buscar con este plan',
    'res.plan.cancel': 'Cancelar',
    'res.plan.empty': 'Escribe al menos una consulta.',
    'res.plan.sum': 'Consultas: {q}\nAños: {y}\nTipos de estudio: {ty}\nCriterios: {c}',
    'res.any': 'cualquiera',
    'res.cancel': 'Cancelar investigación',
    'res.cancelled': 'Investigación cancelada.',
    'res.running': 'Investigación en curso…',
    'res.noRecords': 'Las búsquedas no devolvieron artículos. Prueba con otras palabras clave o amplía el intervalo de años.',
    'res.allSearchFailed': 'Ninguna búsqueda funcionó ({msg}). Comprueba la conexión o prueba otra fuente.',
    'res.screen.sum': 'Cribados {s} · incluidos {i} · excluidos {e} · sin cribar {u}',
    'res.extract.sum': '{n} estudios · datos tomados solo del resumen',
    'res.report.sum': 'Escrito solo a partir de la tabla de evidencias',
    'res.nr': 'no consta en el resumen',
    'res.noAbstract': 'sin resumen disponible',
    'res.notExtracted': 'no extraído (falló el modelo)',
    'res.reason.off_topic': 'Fuera del tema',
    'res.reason.population': 'Población distinta',
    'res.reason.design': 'Diseño de estudio no adecuado',
    'res.reason.outcome': 'Resultado no pertinente',
    'res.reason.not_research': 'No es investigación original',
    'res.reason.other': 'Otro motivo',
    'res.reason.cap': 'Supera el límite de inclusión ({n})',
    'res.reason.unscreened': 'Sin cribar (falló el modelo)',
    'res.dec.in': 'Incluido',
    'res.dec.out': 'Excluido',
    'res.dec.un': 'Sin cribar',
    'res.dec.cap': 'Límite',
    'res.h.report': 'Informe de investigación',
    'res.h.refs': 'Referencias de los estudios incluidos',
    'res.h.table': 'Tabla de evidencias',
    'res.h.prisma': 'Diagrama de flujo PRISMA 2020',
    'res.intro': '> Revisión rápida asistida por IA: {i} estudios incluidos de {n} registros identificados. El cribado y la extracción se hicieron solo con títulos y resúmenes; revisa los textos completos antes de citar.',
    'res.col.n': '#',
    'res.col.study': 'Estudio',
    'res.col.design': 'Diseño',
    'res.col.sample': 'Muestra',
    'res.col.result': 'Resultado principal',
    'res.col.limits': 'Limitaciones',
    'res.col.title': 'Título',
    'res.col.year': 'Año',
    'res.col.doi': 'DOI',
    'res.col.reason': 'Motivo del cribado',
    'res.col.decision': 'Decisión',
    'res.csv': 'Descargar tabla de evidencias (CSV)',
    'res.log': 'Registro de cribado ({n} registros)',
    'res.noIncluded': 'Ningún estudio cumplió los criterios de inclusión, así que no hay informe. Revisa el registro de cribado y el diagrama PRISMA, y prueba con un plan más amplio.',
    'res.reportFailed': 'No se pudo generar el informe ({msg}). La tabla de evidencias y el diagrama PRISMA siguen abajo.',
    'res.citeFixed': 'Aviso: {n} citas no correspondían a ningún estudio incluido y se han marcado como [?].',
    'res.noCites': 'Aviso: el informe no cita ningún estudio; contrástalo con la tabla de evidencias.',
    'res.unscreenedIncluded': 'Aviso: el cribado automático falló; se incluyen {n} registros sin cribar. Revísalos tú.',
    'res.verifyStep': 'Verificación de la bibliografía',
    'res.p.ident': 'Identificación',
    'res.p.screen': 'Cribado',
    'res.p.incl': 'Incluidos',
    'res.p.identified': 'Registros identificados en bases de datos (n = {n})',
    'res.p.queries': '{q} consultas en: {src}',
    'res.p.removed': 'Registros eliminados antes del cribado:',
    'res.p.dups': 'Duplicados (n = {n})',
    'res.p.retracted': 'Retractados (n = {n})',
    'res.p.overScreen': 'Por encima del límite de cribado (n = {n})',
    'res.p.screened': 'Registros cribados por título y resumen (n = {n})',
    'res.p.excluded': 'Registros excluidos (n = {n})',
    'res.p.included': 'Estudios incluidos en la síntesis (n = {n})',
    'res.p.note': 'Cribado y extracción asistidos por IA con títulos y resúmenes; no se evaluaron textos completos.',
    'res.set.title': 'Modo Investigación',
    'res.set.hint': 'Activa el modo con el botón «Investigación» junto al cuadro de texto. Límites por investigación: {s} artículos cribados y {i} incluidos como máximo, para no agotar las cuotas gratuitas.',
    'res.set.auto': 'Aprobar el plan de búsqueda automáticamente',
    'res.set.xon': 'Verificación cruzada con un segundo modelo',
    'res.set.xhint': 'Tras el informe, otro modelo compara sus afirmaciones con la tabla de evidencias y marca las discrepancias. Gasta una llamada más.',
    'res.set.xmodel': 'Modelo revisor (distinto del que escribe el informe)',
    'res.set.xnone': '— elige un modelo —',
    'res.x.title': 'Verificación cruzada ({model})',
    'res.x.ok': 'sin discrepancias',
    'res.x.n': '{n} posibles discrepancias',
    'res.x.n1': '1 posible discrepancia',
    'res.x.same': 'Verificación cruzada omitida: el modelo revisor es el mismo que escribió el informe. Elige otro en Ajustes.',
    'res.x.noModel': 'Verificación cruzada omitida: elige un modelo revisor en Ajustes.',
    'res.x.failed': 'La verificación cruzada falló: {msg}',
    'res.x.claim': 'Afirmación',
    'res.x.problem': 'Problema',
    'res.x.sev.high': 'alta',
    'res.x.sev.medium': 'media',
    'res.x.sev.low': 'baja',
  });
  Object.assign(BridgeI18n.DICT.en, {
    'res.chip': 'Research',
    'res.chipOn': 'Research mode on: your next question starts a guided review (search plan, scholarly database search, screening, evidence table, report with verified references and PRISMA diagram). Click to turn it off.',
    'res.chipOff': 'Turn on Research mode (guided literature review)',
    'res.toastOn': 'Research mode on',
    'res.toastOff': 'Research mode off',
    'res.placeholder': 'Type your research question…',
    'res.needWeb': 'Research mode needs internet access to query scholarly databases. Turn on "Internet" in Settings and try again.',
    'res.needWebPriv': 'This chat is confidential and does not use the internet, so Research mode cannot search for papers. Turn off confidential mode or open a normal chat.',
    'res.noQuestion': 'Type a research question to start.',
    'label.research_plan': 'Search plan',
    'label.research_screen': 'Title and abstract screening',
    'label.research_extract': 'Evidence table',
    'label.research_report': 'Report',
    'label.research_xcheck': 'Cross-check',
    'res.d.queries': '{n} queries',
    'res.d.batches': '{n} papers in {b} batches',
    'res.d.studies': '{n} studies',
    'res.plan.fallback': 'The model did not return a valid plan; a basic plan built from your question is used.',
    'res.plan.title': 'Search plan: review and edit it before searching',
    'res.plan.queries': 'Queries (one per line, up to {n})',
    'res.plan.from': 'Year from',
    'res.plan.to': 'Year to',
    'res.plan.types': 'Study types (comma separated)',
    'res.plan.criteria': 'Inclusion criteria',
    'res.plan.source': 'Source',
    'res.plan.auto': 'Do not ask again (approve the plan automatically)',
    'res.plan.run': 'Search with this plan',
    'res.plan.cancel': 'Cancel',
    'res.plan.empty': 'Type at least one query.',
    'res.plan.sum': 'Queries: {q}\nYears: {y}\nStudy types: {ty}\nCriteria: {c}',
    'res.any': 'any',
    'res.cancel': 'Cancel research',
    'res.cancelled': 'Research cancelled.',
    'res.running': 'Research in progress…',
    'res.noRecords': 'The searches returned no papers. Try other keywords or widen the year range.',
    'res.allSearchFailed': 'No search worked ({msg}). Check the connection or try another source.',
    'res.screen.sum': 'Screened {s} · included {i} · excluded {e} · unscreened {u}',
    'res.extract.sum': '{n} studies · data taken from the abstract only',
    'res.report.sum': 'Written from the evidence table only',
    'res.nr': 'not reported in the abstract',
    'res.noAbstract': 'no abstract available',
    'res.notExtracted': 'not extracted (model failed)',
    'res.reason.off_topic': 'Off topic',
    'res.reason.population': 'Different population',
    'res.reason.design': 'Unsuitable study design',
    'res.reason.outcome': 'Outcome not relevant',
    'res.reason.not_research': 'Not original research',
    'res.reason.other': 'Other reason',
    'res.reason.cap': 'Over the inclusion limit ({n})',
    'res.reason.unscreened': 'Not screened (model failed)',
    'res.dec.in': 'Included',
    'res.dec.out': 'Excluded',
    'res.dec.un': 'Unscreened',
    'res.dec.cap': 'Limit',
    'res.h.report': 'Research report',
    'res.h.refs': 'References of the included studies',
    'res.h.table': 'Evidence table',
    'res.h.prisma': 'PRISMA 2020 flow diagram',
    'res.intro': '> AI-assisted rapid review: {i} studies included out of {n} records identified. Screening and extraction used titles and abstracts only; check the full texts before citing.',
    'res.col.n': '#',
    'res.col.study': 'Study',
    'res.col.design': 'Design',
    'res.col.sample': 'Sample',
    'res.col.result': 'Main result',
    'res.col.limits': 'Limitations',
    'res.col.title': 'Title',
    'res.col.year': 'Year',
    'res.col.doi': 'DOI',
    'res.col.reason': 'Screening reason',
    'res.col.decision': 'Decision',
    'res.csv': 'Download evidence table (CSV)',
    'res.log': 'Screening log ({n} records)',
    'res.noIncluded': 'No study met the inclusion criteria, so there is no report. Check the screening log and the PRISMA diagram, and try a broader plan.',
    'res.reportFailed': 'The report could not be generated ({msg}). The evidence table and the PRISMA diagram are below.',
    'res.citeFixed': 'Note: {n} citations did not match any included study and were marked as [?].',
    'res.noCites': 'Note: the report cites no study; check it against the evidence table.',
    'res.unscreenedIncluded': 'Note: automatic screening failed; {n} unscreened records are included. Review them yourself.',
    'res.verifyStep': 'Bibliography check',
    'res.p.ident': 'Identification',
    'res.p.screen': 'Screening',
    'res.p.incl': 'Included',
    'res.p.identified': 'Records identified from databases (n = {n})',
    'res.p.queries': '{q} queries in: {src}',
    'res.p.removed': 'Records removed before screening:',
    'res.p.dups': 'Duplicates (n = {n})',
    'res.p.retracted': 'Retracted (n = {n})',
    'res.p.overScreen': 'Over the screening limit (n = {n})',
    'res.p.screened': 'Records screened on title and abstract (n = {n})',
    'res.p.excluded': 'Records excluded (n = {n})',
    'res.p.included': 'Studies included in the synthesis (n = {n})',
    'res.p.note': 'AI-assisted screening and extraction on titles and abstracts; full texts were not assessed.',
    'res.set.title': 'Research mode',
    'res.set.hint': 'Turn the mode on with the "Research" button next to the text box. Limits per research run: at most {s} papers screened and {i} included, to stay within free-tier quotas.',
    'res.set.auto': 'Approve the search plan automatically',
    'res.set.xon': 'Cross-check with a second model',
    'res.set.xhint': 'After the report, another model compares its claims with the evidence table and flags discrepancies. Uses one more call.',
    'res.set.xmodel': 'Reviewer model (different from the one writing the report)',
    'res.set.xnone': '— choose a model —',
    'res.x.title': 'Cross-check ({model})',
    'res.x.ok': 'no discrepancies',
    'res.x.n': '{n} possible discrepancies',
    'res.x.n1': '1 possible discrepancy',
    'res.x.same': 'Cross-check skipped: the reviewer model is the same one that wrote the report. Choose another one in Settings.',
    'res.x.noModel': 'Cross-check skipped: choose a reviewer model in Settings.',
    'res.x.failed': 'The cross-check failed: {msg}',
    'res.x.claim': 'Claim',
    'res.x.problem': 'Problem',
    'res.x.sev.high': 'high',
    'res.x.sev.medium': 'medium',
    'res.x.sev.low': 'low',
  });

  // ---------- Utilidades ----------
  const clip = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const sleep = (ms, signal) => new Promise((resolve, reject) => {
    const id = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(id); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
  });
  const aborted = (signal) => { if (signal?.aborted) throw new DOMException('Aborted', 'AbortError'); };
  const isAbort = (e) => e?.name === 'AbortError';
  const normTitle = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  const xml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // tools.js pinta args.path tal cual si no tiene barras: así se muestra una descripción corta.
  const stepArg = (s) => ({ path: clip(String(s).replace(/[\\/]/g, '∕'), 90) });

  function lastUserText(history) {
    const u = [...history].reverse().find((m) => m.role === 'user');
    return String(u?.content || '').trim();
  }

  // ---------- JSON tolerante ----------
  function balanced(s, start) {
    const open = s[start], close = open === '{' ? '}' : ']';
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < s.length; i++) {
      const c = s[i];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === open) depth++;
      else if (c === close && --depth === 0) return s.slice(start, i + 1);
    }
    return null;
  }
  function tryParse(s) {
    if (!s) return undefined;
    try { return JSON.parse(s); } catch { /* sigue */ }
    const fixed = s.replace(/[“”]/g, '"').replace(/,\s*([}\]])/g, '$1').replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":');
    try { return JSON.parse(fixed); } catch { return undefined; }
  }
  function parseJsonLoose(text) {
    let s = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const cands = [];
    if (fence) cands.push(fence[1].trim());
    cands.push(s);
    for (const c of cands) {
      const v = tryParse(c);
      if (v !== undefined) return v;
      for (let i = 0; i < c.length; i++) {
        if (c[i] !== '{' && c[i] !== '[') continue;
        const b = balanced(c, i);
        if (!b) continue;
        const w = tryParse(b);
        if (w !== undefined) return w;
      }
    }
    return undefined;
  }

  // ---------- Llamadas al modelo ----------
  function noteModel(reply, platform, model) {
    if (!model && !platform) return;
    const p = ((reply.meta ||= {}).prov ||= { models: [], tools: [], code: [] });
    const k = (platform || '?') + '/' + (model || '?');
    if (!p.models.some((x) => (x.platform || '?') + '/' + (x.model || '?') === k)) p.models.push({ platform: platform || '', model: model || '' });
  }

  async function llm(messages, { signal, model, reply, onDelta, temperature = 0.2 }) {
    const body = { messages, stream: !!onDelta, temperature };
    if (model && model !== 'auto') body.model = model;
    const privModel = window.BridgePrivacy?.modelError?.(model || 'auto');
    if (privModel) throw new Error(privModel);
    const res = await fetch('/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + H().state.apiKey, 'X-BridgeAI-Lang': BridgeI18n.lang },
      body: JSON.stringify(body),
      signal,
    });
    const routed = res.headers.get('X-Routed-Via') || '';
    const out = { text: '', platform: routed.split('/')[0] || '', model: routed.split('/').slice(1).join('/') || '' };
    if (res.ok) {
      const privRoute = window.BridgePrivacy?.checkRoute?.({ platform: out.platform, model: out.model });
      if (privRoute) { res.body?.cancel().catch(() => {}); throw new Error(privRoute); }
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw Object.assign(new Error(err?.error?.message || t('err.httpFull', { n: res.status })), { status: res.status });
    }
    const type = res.headers.get('Content-Type') || '';
    if (!type.includes('text/event-stream')) {
      const data = await res.json();
      out.text = data.choices?.[0]?.message?.content || '';
      if (data._routed_via) { out.platform = data._routed_via.platform; out.model = data._routed_via.model; }
      if (!out.model && data.model) out.model = data.model;
      if (onDelta && out.text) onDelta(out.text);
    } else {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '', streamError = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let cut;
        while ((cut = buf.search(/\r?\n\r?\n/)) !== -1) {
          const block = buf.slice(0, cut);
          buf = buf.slice(cut).replace(/^\r?\n\r?\n/, '');
          const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
          if (!data || data === '[DONE]') continue;
          let j;
          try { j = JSON.parse(data); } catch { continue; }
          if (j.error) { streamError = j.error.message || String(j.error); continue; }
          const d = j.choices?.[0]?.delta?.content;
          if (typeof d === 'string' && d) { out.text += d; onDelta?.(d); }
          if (j.model && !out.model) out.model = j.model;
        }
      }
      if (streamError && !out.text) throw new Error(streamError);
    }
    out.text = out.text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    if (reply) noteModel(reply, out.platform, out.model);
    return out;
  }

  // Una llamada que debe devolver JSON: reintenta con un recordatorio y, si no,
  // devuelve null (cada paso tiene su plan B).
  async function askJson(system, user, { signal, model, reply, validate, tries = 3, meta }) {
    let last = '';
    for (let i = 0; i < tries; i++) {
      aborted(signal);
      const msgs = [{ role: 'system', content: system }, { role: 'user', content: user }];
      if (i > 0 && last) msgs.push({ role: 'assistant', content: clip(last, 1500) }, { role: 'user', content: 'That was not valid JSON in the requested shape. Reply again with ONLY the JSON object, no prose, no code fences.' });
      try {
        const r = await llm(msgs, { signal, model, reply });
        if (meta) meta.last = r;
        last = r.text;
        const v = validate(parseJsonLoose(r.text));
        if (v) return v;
      } catch (e) {
        if (isAbort(e)) throw e;
        last = '';
        // Límite de peticiones u error pasajero: esperar un poco antes de reintentar.
        await sleep(e.status === 429 ? 4000 * (i + 1) : 1200 * (i + 1), signal);
      }
    }
    return null;
  }

  async function tool(name, args, signal) {
    const res = await fetch('/bridge/tool', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + H().state.token, 'X-BridgeAI-Lang': BridgeI18n.lang },
      body: JSON.stringify({ name, args, mode: 'run' }),
      signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t('err.http', { n: res.status }));
    return data.result;
  }

  // ---------- 1. Plan ----------
  const langName = () => t('lang.name');
  const year = (v) => { const n = Number(v); return Number.isInteger(n) && n > 1800 && n < 2200 ? n : undefined; };
  const strList = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;\n]/) : []).map((x) => (typeof x === 'string' ? x : x?.query || x?.text || '')).map((x) => clip(x, 200)).filter(Boolean);

  function validatePlan(v) {
    if (!v || typeof v !== 'object') return null;
    if (Array.isArray(v)) v = { queries: v };
    const queries = [...new Set(strList(v.queries || v.search_queries || v.searches).map((q) => q.replace(/^["']|["']$/g, '')))].slice(0, LIMITS.queries);
    if (!queries.length) return null;
    const yr = v.years || v.year_range || {};
    return {
      queries,
      synonyms: strList(v.synonyms || v.keywords).slice(0, 20),
      year_from: year(v.year_from ?? yr.from ?? yr.start ?? (Array.isArray(yr) ? yr[0] : undefined)),
      year_to: year(v.year_to ?? yr.to ?? yr.end ?? (Array.isArray(yr) ? yr[1] : undefined)),
      study_types: strList(v.study_types || v.designs).slice(0, 8),
      criteria: clip(Array.isArray(v.inclusion_criteria) ? v.inclusion_criteria.join('; ') : v.inclusion_criteria || v.criteria || '', 600),
      source: 'auto',
    };
  }

  const STOP = new Set('a al and are as at by de del did do does el en es for from how in is la las los of on or para por que qué the to un una what which with y cómo cuál cuáles son sobre entre efecto effect'.split(' '));
  function fallbackPlan(q) {
    const words = normTitle(q).split(' ').filter((w) => w.length > 2 && !STOP.has(w));
    const queries = [clip(q, 200)];
    if (words.length > 1) queries.push(words.slice(0, 6).join(' '));
    return { queries, synonyms: [], year_from: undefined, year_to: undefined, study_types: [], criteria: clip(q, 300), source: 'auto', fallback: true };
  }

  async function makePlan(q, o) {
    const now = new Date().getFullYear();
    const system = `TASK: SEARCH_PLAN. You design literature searches for scholarly databases (OpenAlex, PubMed, Crossref).
Return ONLY a JSON object with this shape:
{"queries":["..."],"synonyms":["..."],"year_from":2015,"year_to":${now},"study_types":["randomized controlled trial","systematic review"],"inclusion_criteria":"..."}
Rules: 3 to 6 short keyword queries in ENGLISH (databases index English), each combining the key concepts and their synonyms differently; no boolean operators longer than 2 ORs; year_from/year_to only if the question implies a period, otherwise null; study_types that best answer the question; inclusion_criteria: one sentence (population, intervention/exposure, outcome) written in ${langName()}.`;
    return await askJson(system, 'Research question: ' + q, { ...o, validate: validatePlan, tries: 3 });
  }

  function planSummary(plan) {
    const y = plan.year_from || plan.year_to ? `${plan.year_from || '…'}–${plan.year_to || '…'}` : t('res.any');
    return t('res.plan.sum', { q: plan.queries.map((x) => '«' + x + '»').join(', '), y, ty: plan.study_types.join(', ') || t('res.any'), c: plan.criteria || '—' }) + (plan.source && plan.source !== 'auto' ? '\n' + t('res.plan.source') + ': ' + plan.source : '');
  }

  function waitForPlan(reply, signal, paint) {
    return new Promise((resolve) => {
      pending = { reply, resolve };
      paint();
      signal.addEventListener('abort', () => resolve(false), { once: true });
    }).finally(() => { pending = null; });
  }

  // ---------- 2. Búsqueda ----------
  function recKey(p) {
    return { doi: p.doi ? String(p.doi).toLowerCase() : '', title: normTitle(p.title) };
  }

  // ---------- 3. Cribado ----------
  function validateDecisions(ids) {
    return (v) => {
      const arr = Array.isArray(v) ? v : v?.decisions || v?.results || v?.items;
      if (!Array.isArray(arr)) return null;
      const out = new Map();
      for (const d of arr) {
        const id = Number(d?.id);
        if (!ids.includes(id)) continue;
        const inc = d.include ?? d.included ?? d.decision;
        const include = inc === true || /^(include|included|yes|true|sí|si)$/i.test(String(inc));
        const code = REASONS.includes(d.reason_code) ? d.reason_code : 'other';
        out.set(id, { include, code: include ? '' : code, why: clip(d.reason || d.justification || '', 200) });
      }
      return out.size ? out : null;
    };
  }

  async function screenBatch(batch, ctx, o) {
    const system = `TASK: SCREENING. You screen records for a literature review using ONLY the title and abstract given.
Research question: ${ctx.q}
Inclusion criteria: ${ctx.criteria || ctx.q}
Preferred study types: ${ctx.types || 'any'}
Years: ${ctx.years || 'any'}
For EVERY record return a decision. Reply with ONLY this JSON:
{"decisions":[{"id":1,"include":true,"reason_code":"","reason":"short reason"}]}
reason_code (only when include is false) must be one of: ${REASONS.join(', ')}.
Include when the record plausibly addresses the question; exclude when clearly off topic or not research. Write "reason" in ${langName()}, max 15 words.`;
    const items = batch.map((r) => ({ id: r.id, title: r.title, year: r.year, type: r.type, abstract: r.abstract ? clip(r.abstract, 700) : '(no abstract)' }));
    return await askJson(system, JSON.stringify({ records: items }), { ...o, validate: validateDecisions(batch.map((r) => r.id)), tries: 2 });
  }

  // ---------- 4. Extracción ----------
  const FIELDS = ['design', 'sample', 'result', 'limitations'];
  function validateExtraction(ids) {
    return (v) => {
      const arr = Array.isArray(v) ? v : v?.studies || v?.results || v?.items;
      if (!Array.isArray(arr)) return null;
      const out = new Map();
      for (const d of arr) {
        const id = Number(d?.id);
        if (!ids.includes(id)) continue;
        const row = {};
        for (const f of FIELDS) row[f] = clip(d[f] ?? d[f === 'result' ? 'main_result' : f] ?? '', 300);
        out.set(id, row);
      }
      return out.size ? out : null;
    };
  }
  const isNR = (s) => !s || /^(nr|n\/a|na|none|not reported|no consta|unknown|-+|—)\.?$/i.test(String(s).trim()) || /not reported|no consta/i.test(s);
  // Defensa contra datos inventados: toda cifra de la celda debe aparecer en el resumen.
  function grounded(value, abstract) {
    if (isNR(value)) return false;
    const nums = String(value).match(/\d+(?:[.,]\d+)?/g) || [];
    const abs = String(abstract || '').replace(/(\d),(\d{3})\b/g, '$1$2');
    return nums.every((n) => abs.includes(n) || abs.includes(n.replace(',', '.')) || abs.includes(n.replace(/,(\d{3})$/, '$1')));
  }

  async function extractBatch(batch, ctx, o) {
    const system = `TASK: EXTRACTION. Extract data for an evidence table from each ABSTRACT only. Never use outside knowledge, never guess.
For each study return design (e.g. randomized controlled trial, cohort, cross-sectional, systematic review), sample (size and population, exactly as stated), result (main finding relevant to: ${ctx.q}), limitations (as stated by the authors or evident from the abstract).
If a field is not stated in the abstract write exactly "NR". Copy numbers exactly as they appear. Write the text in ${langName()}, max 30 words per field.
Reply with ONLY this JSON: {"studies":[{"id":1,"design":"...","sample":"...","result":"...","limitations":"..."}]}`;
    const items = batch.map((r) => ({ id: r.id, title: r.title, abstract: clip(r.abstract, 1500) }));
    return await askJson(system, JSON.stringify({ studies: items }), { ...o, validate: validateExtraction(batch.map((r) => r.id)), tries: 2 });
  }

  // ---------- 5. Referencias, tabla e informe ----------
  function refLine(r, n) {
    const parts = [r.authors || '', r.year ? `(${r.year}).` : '(s. f.).', r.title ? r.title.replace(/\.$/, '') + '.' : '', r.venue ? `*${r.venue}*.` : ''].filter(Boolean).join(' ');
    const id = r.doi ? ` https://doi.org/${r.doi}` : r.pmid ? ` PMID: ${r.pmid}` : r.arxiv_id ? ` arXiv:${r.arxiv_id}` : r.url ? ' ' + r.url : '';
    return `${n}. ${parts}${id}`;
  }
  const firstAuthor = (a) => { const s = String(a || '').split(/[,;]| et al/)[0].trim(); return s.split(/\s+/).slice(-1)[0] || s || '—'; };
  const studyLabel = (r) => `${firstAuthor(r.authors)}${String(r.authors || '').match(/[,;]| et al/) ? ' et al.' : ''} (${r.year || 's. f.'})`;
  const shown = (v) => (v === NR ? t('res.nr') : v === '!noabs' ? t('res.noAbstract') : v === '!fail' ? t('res.notExtracted') : v);

  function evidenceMarkdown(rows) {
    const head = ['res.col.n', 'res.col.study', 'res.col.design', 'res.col.sample', 'res.col.result', 'res.col.limits'].map(t);
    const lines = ['| ' + head.join(' | ') + ' |', '|' + head.map(() => '---').join('|') + '|'];
    for (const r of rows) lines.push('| ' + [r.n, studyLabel(r), ...FIELDS.map((f) => shown(r[f]))].map(cell).join(' | ') + ' |');
    return lines.join('\n');
  }

  function csvOf(research) {
    const q = (s) => { s = String(s ?? ''); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    const head = ['res.col.n', 'res.col.study', 'res.col.title', 'res.col.year', 'res.col.doi', 'res.col.design', 'res.col.sample', 'res.col.result', 'res.col.limits', 'res.col.reason'].map(t);
    const lines = [head.map(q).join(',')];
    for (const r of research.rows || []) lines.push([r.n, studyLabel(r), r.title, r.year, r.doi, ...FIELDS.map((f) => shown(r[f])), r.why].map(q).join(','));
    return '﻿' + lines.join('\r\n');
  }

  function sanitizeReport(text, n) {
    let s = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    // Sin bibliografía del modelo: la generamos nosotros a partir de los metadatos.
    s = s.replace(/\n#{1,6}\s*(references|referencias|bibliograf[ií]a|bibliography|sources|fuentes)\b[\s\S]*$/i, '').trim();
    s = s.replace(/\n\*\*(references|referencias|bibliograf[ií]a)\*\*[\s\S]*$/i, '').trim();
    // Encabezados de nivel 1 o 2 pasan a nivel 3, por debajo del título del informe.
    s = s.replace(/^#{1,2}\s+/gm, '### ');
    let bad = 0, cites = 0;
    s = s.replace(/\[(\d+(?:\s*[,;–-]\s*\d+)*)\]/g, (m, inner) => {
      const nums = [];
      for (const part of inner.split(/\s*[,;]\s*/)) {
        const r = part.split(/\s*[–-]\s*/).map(Number);
        if (r.length === 2 && r[1] >= r[0] && r[1] - r[0] < 50) for (let k = r[0]; k <= r[1]; k++) nums.push(k);
        else nums.push(r[0]);
      }
      if (nums.every((k) => k >= 1 && k <= n)) { cites++; return m; }
      bad++;
      return '[?]';
    });
    return { text: s, bad, cites };
  }

  // ---------- 6. PRISMA 2020 (SVG generado en código) ----------
  function wrap(text, max) {
    const out = [];
    for (const para of String(text).split('\n')) {
      let line = '';
      for (const w of para.split(/\s+/)) {
        if (!w) continue;
        if ((line + ' ' + w).trim().length > max && line) { out.push(line); line = w; }
        else line = (line + ' ' + w).trim();
      }
      out.push(line);
    }
    return out;
  }

  function prismaSvg(c) {
    const W = 860, PX = 14, LH = 17, FS = 13;
    const colA = { x: 60, w: 380 }, colB = { x: 480, w: 366 };
    const box = (col, text, y) => {
      const lines = wrap(text, Math.floor((col.w - 2 * PX) / 6.9));
      const h = lines.length * LH + 18;
      return { col, lines, y, h };
    };
    const rows = [];
    let y = 20;
    const reasons = Object.entries(c.reasons || {}).sort((a, b) => b[1] - a[1]);
    const exclText = [t('res.p.excluded', { n: c.excluded })].concat(reasons.map(([k, n]) => `• ${k === 'cap' ? t('res.reason.cap', { n: LIMITS.maxInclude }) : k === 'unscreened' ? t('res.reason.unscreened') : t('res.reason.' + k)} (n = ${n})`)).join('\n');
    const removed = [t('res.p.removed'), '• ' + t('res.p.dups', { n: c.duplicates }), '• ' + t('res.p.retracted', { n: c.retracted }), '• ' + t('res.p.overScreen', { n: c.overScreen })].join('\n');
    const srcText = Object.entries(c.bySource || {}).map(([k, n]) => `${k} (${n})`).join(', ') || '—';
    const specs = [
      { phase: 'res.p.ident', a: t('res.p.identified', { n: c.identified }) + '\n' + t('res.p.queries', { q: c.queries, src: srcText }), b: removed },
      { phase: 'res.p.screen', a: t('res.p.screened', { n: c.screened }), b: exclText },
      { phase: 'res.p.incl', a: t('res.p.included', { n: c.included }), b: null },
    ];
    for (const s of specs) {
      const A = box(colA, s.a, y);
      const B = s.b ? box(colB, s.b, y) : null;
      const h = Math.max(A.h, B ? B.h : 0, t(s.phase).length * 7.6 + 22); // cabe la etiqueta vertical
      A.y = y + (h - A.h) / 2;
      if (B) B.y = y + (h - B.h) / 2;
      rows.push({ phase: s.phase, A, B, y, h });
      y += h + 46;
    }
    const noteLines = wrap(t('res.p.note'), 120);
    const H = y - 46 + 24 + noteLines.length * 15 + 10;
    const parts = [];
    parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Arial, Helvetica, sans-serif" font-size="${FS}">`);
    parts.push(`<title>${xml(t('res.h.prisma'))}</title>`);
    parts.push('<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#333"/></marker></defs>');
    parts.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);
    const drawBox = (b, fill) => {
      parts.push(`<rect x="${b.col.x}" y="${b.y}" width="${b.col.w}" height="${b.h}" rx="6" fill="${fill}" stroke="#333" stroke-width="1.2"/>`);
      b.lines.forEach((ln, i) => parts.push(`<text x="${b.col.x + PX}" y="${b.y + 14 + LH * (i + 0.6)}" fill="#111">${xml(ln)}</text>`));
    };
    rows.forEach((r, i) => {
      const cy = r.y + r.h / 2;
      parts.push(`<rect x="8" y="${r.y}" width="34" height="${r.h}" rx="5" fill="#cfe2f3" stroke="#6b8fb3"/>`);
      parts.push(`<text x="25" y="${cy}" transform="rotate(-90 25 ${cy})" text-anchor="middle" dominant-baseline="middle" font-weight="bold" fill="#1d3a57">${xml(t(r.phase))}</text>`);
      drawBox(r.A, i === rows.length - 1 ? '#e6f4ea' : '#f7f9fc');
      if (r.B) {
        drawBox(r.B, '#fdf3f2');
        parts.push(`<line x1="${colA.x + colA.w}" y1="${r.A.y + r.A.h / 2}" x2="${colB.x - 2}" y2="${r.A.y + r.A.h / 2}" stroke="#333" stroke-width="1.2" marker-end="url(#ah)"/>`);
      }
      const next = rows[i + 1];
      if (next) parts.push(`<line x1="${colA.x + colA.w / 2}" y1="${r.A.y + r.A.h}" x2="${colA.x + colA.w / 2}" y2="${next.A.y - 2}" stroke="#333" stroke-width="1.2" marker-end="url(#ah)"/>`);
    });
    noteLines.forEach((ln, i) => parts.push(`<text x="${colA.x}" y="${y - 46 + 24 + i * 15}" font-size="11.5" fill="#555">${xml(ln)}</text>`));
    parts.push('</svg>');
    return parts.join('\n');
  }

  // ---------- 7. Verificación cruzada ----------
  function validateXcheck(v) {
    if (!v || typeof v !== 'object') return null;
    const arr = Array.isArray(v) ? v : v.issues || v.discrepancies;
    if (!Array.isArray(arr)) return null;
    return {
      verdict: clip(v.verdict || v.summary || '', 400),
      issues: arr.slice(0, 15).map((x) => ({ claim: clip(x?.claim || x?.statement || '', 300), problem: clip(x?.problem || x?.issue || x?.explanation || '', 300), severity: ['high', 'medium', 'low'].includes(x?.severity) ? x.severity : 'medium' })).filter((x) => x.claim || x.problem),
    };
  }

  async function crossCheck(reply, research, reportText, o) {
    const xmodel = localStorage.getItem(XMODEL_KEY) || '';
    if (!xmodel) return { skipped: 'res.x.noModel' };
    const same = (a, b) => a && b && (a === b || a.endsWith('/' + b) || b.endsWith('/' + a));
    if (same(xmodel, reply.meta.model) || same(xmodel, o.model)) return { skipped: 'res.x.same', model: xmodel };
    const table = research.rows.map((r) => ({ n: r.n, study: studyLabel(r), design: r.design, sample: r.sample, result: r.result, limitations: r.limitations }));
    const system = `TASK: CROSSCHECK. You are a strict reviewer. Compare every factual claim of the REPORT with the EVIDENCE TABLE (the only allowed source).
Flag: claims not supported by the cited row, wrong citation numbers, exaggerated certainty, numbers that differ from the table, conclusions that ignore stated limitations.
Reply with ONLY this JSON: {"verdict":"one sentence","issues":[{"claim":"quoted claim","problem":"what is wrong","severity":"high|medium|low"}]}
Use an empty issues array if everything is supported. Write in ${langName()}.`;
    const user = 'EVIDENCE TABLE:\n' + JSON.stringify(table) + '\n\nREPORT:\n' + clip(reportText, 9000);
    const meta = {};
    const v = await askJson(system, user, { signal: o.signal, model: xmodel, reply, tries: 2, meta, validate: (x) => validateXcheck(x) });
    const routed = meta.last;
    if (!v) return { model: xmodel, error: routed ? 'JSON' : t('err.noUpstream') };
    if (routed && same(routed.model, reply.meta.model)) return { skipped: 'res.x.same', model: routed.model };
    return { model: routed?.model || xmodel, ...v };
  }

  // ---------- Orquestación ----------
  function claims(history) {
    if (!enabled) return false;
    const last = history[history.length - 1];
    return last?.role === 'user';
  }

  async function run(o) {
    const { reply, signal, history } = o;
    const q = lastUserText(history);
    const priv = !!window.BridgePrivacy?.isConfidential?.();
    if (!o.web) { reply.content = t(priv ? 'res.needWebPriv' : 'res.needWeb'); return; }
    if (!q) { reply.content = t('res.noQuestion'); return; }

    const research = reply.research = { v: 1, q: clip(q, 500), phase: 'run', counts: {}, records: [], rows: [] };
    const call = { signal, model: o.model, reply };
    const step = (name, desc) => { const s = { name, args: desc ? stepArg(desc) : {}, status: 'running' }; reply.steps.push(s); o.paintNow(); return s; };
    const finish = (s, summary, status = 'ok', error) => {
      s.status = status;
      if (summary) s.summary = summary;
      if (error) s.error = error;
      o.paintNow();
      window.BridgeProvenance?.recordStep?.(reply, s);
    };

    try {
      // 1. Plan
      const sPlan = step('research_plan', clip(q, 80));
      let plan = await makePlan(q, call);
      if (!plan) plan = fallbackPlan(q);
      research.plan = plan;
      if (plan.fallback) sPlan.error = t('res.plan.fallback');
      if (localStorage.getItem(AUTO_KEY) !== '1') {
        sPlan.status = 'pending';
        research.phase = 'review';
        const ok = await waitForPlan(reply, signal, o.paintNow);
        research.phase = 'run';
        if (!ok) throw new DOMException('Aborted', 'AbortError');
        plan = research.plan;
      }
      plan.queries = plan.queries.map((x) => clip(x, 200)).filter(Boolean).slice(0, LIMITS.queries);
      if (!plan.queries.length) plan.queries = fallbackPlan(q).queries;
      delete sPlan.error;
      sPlan.args = stepArg(t('res.d.queries', { n: plan.queries.length }));
      finish(sPlan, planSummary(plan) + (plan.fallback ? '\n\n' + t('res.plan.fallback') : ''));

      // 2. Búsqueda
      const c = research.counts = { queries: plan.queries.length, identified: 0, bySource: {}, duplicates: 0, retracted: 0, overScreen: 0, screened: 0, excluded: 0, unscreened: 0, included: 0, reasons: {} };
      const perQuery = [];
      let lastErr = '';
      for (const query of plan.queries) {
        aborted(signal);
        const args = { query, max_results: LIMITS.perQuery, source: plan.source || 'auto' };
        if (plan.year_from) args.year_from = plan.year_from;
        if (plan.year_to) args.year_to = plan.year_to;
        const s = step('search_papers');
        s.args = args;
        try {
          const r = await tool('search_papers', args, signal);
          s.summary = BridgeTools.summarize('search_papers', r);
          const data = window.BridgeAcademic?.stepData?.('search_papers', r);
          if (data) s.data = data;
          finish(s);
          const list = r.results || [];
          c.identified += list.length;
          for (const src of r.sources || []) c.bySource[src] = (c.bySource[src] || 0) + list.filter((p) => !p.source || p.source === src).length;
          perQuery.push(list);
        } catch (e) {
          if (isAbort(e)) throw e;
          lastErr = e.message;
          finish(s, '', 'error', e.message);
          perQuery.push([]);
        }
      }
      // Fuentes sin etiqueta por artículo: repartir lo que falte a la primera fuente.
      const tagged = Object.values(c.bySource).reduce((a, b) => a + b, 0);
      if (tagged < c.identified) { const k = Object.keys(c.bySource)[0] || 'auto'; c.bySource[k] = (c.bySource[k] || 0) + c.identified - tagged; }
      if (!c.identified) {
        reply.content = perQuery.every((l) => !l.length) && lastErr ? t('res.allSearchFailed', { msg: lastErr }) : t('res.noRecords');
        research.phase = 'done';
        return;
      }
      // Sin duplicados (DOI o título), intercalando consultas para conservar variedad.
      const seenDoi = new Set(), seenTitle = new Set();
      const unique = [];
      const maxLen = Math.max(...perQuery.map((l) => l.length));
      for (let i = 0; i < maxLen; i++) for (const list of perQuery) {
        const p = list[i];
        if (!p) continue;
        const k = recKey(p);
        if ((k.doi && seenDoi.has(k.doi)) || (k.title && seenTitle.has(k.title))) { c.duplicates++; continue; }
        if (k.doi) seenDoi.add(k.doi);
        if (k.title) seenTitle.add(k.title);
        if (p.is_retracted) { c.retracted++; continue; }
        unique.push(p);
      }
      const toScreen = unique.slice(0, LIMITS.maxScreen).map((p, i) => ({ ...p, id: i + 1 }));
      c.overScreen = unique.length - toScreen.length;

      // 3. Cribado
      const batches = [];
      for (let i = 0; i < toScreen.length; i += LIMITS.screenBatch) batches.push(toScreen.slice(i, i + LIMITS.screenBatch));
      const sScreen = step('research_screen', t('res.d.batches', { n: toScreen.length, b: batches.length }));
      const ctx = {
        q, criteria: plan.criteria, types: plan.study_types.join(', '),
        years: plan.year_from || plan.year_to ? `${plan.year_from || ''}-${plan.year_to || ''}` : '',
      };
      for (const b of batches) {
        aborted(signal);
        const dec = await screenBatch(b, ctx, call);
        for (const r of b) {
          const d = dec?.get(r.id);
          if (!d) { r.dec = 'un'; r.code = 'unscreened'; continue; }
          r.dec = d.include ? 'in' : 'out';
          r.code = d.code;
          r.why = d.why;
        }
        sScreen.summary = t('res.screen.sum', { s: toScreen.filter((r) => r.dec && r.dec !== 'un').length, i: toScreen.filter((r) => r.dec === 'in').length, e: toScreen.filter((r) => r.dec === 'out').length, u: toScreen.filter((r) => r.dec === 'un').length });
        o.paintNow();
      }
      let included = toScreen.filter((r) => r.dec === 'in');
      const notes = [];
      if (!included.length && toScreen.every((r) => r.dec === 'un')) {
        included = toScreen.slice(0, LIMITS.maxInclude);
        for (const r of included) { r.dec = 'in'; r.why = t('res.reason.unscreened'); }
        notes.push(t('res.unscreenedIncluded', { n: included.length }));
      }
      for (const r of included.slice(LIMITS.maxInclude)) { r.dec = 'cap'; r.code = 'cap'; }
      included = included.slice(0, LIMITS.maxInclude);
      // PRISMA: «cribados» son todos los registros que entraron al cribado; los
      // que el modelo no pudo cribar cuentan como excluidos con su motivo.
      c.screened = toScreen.length;
      for (const r of toScreen) if (r.dec === 'out' || r.dec === 'cap' || r.dec === 'un') { c.reasons[r.code] = (c.reasons[r.code] || 0) + 1; c.excluded++; }
      c.unscreened = toScreen.filter((r) => r.dec === 'un').length;
      c.included = included.length;
      research.records = toScreen.map((r) => ({ t: clip(r.title, 200), y: r.year, d: r.doi, dec: r.dec, why: r.dec === 'out' ? clip((t('res.reason.' + (r.code || 'other'))) + (r.why ? ': ' + r.why : ''), 220) : r.dec === 'cap' ? t('res.reason.cap', { n: LIMITS.maxInclude }) : r.dec === 'un' ? t('res.reason.unscreened') : clip(r.why, 200) }));
      finish(sScreen, t('res.screen.sum', { s: c.screened - c.unscreened, i: c.included, e: c.excluded - c.unscreened, u: c.unscreened }), c.screened > c.unscreened || included.length ? 'ok' : 'error');

      if (!included.length) {
        research.phase = 'done';
        reply.content = buildContent(research, null, [t('res.noIncluded')]);
        return;
      }

      // 4. Tabla de evidencias (solo del resumen)
      const sExt = step('research_extract', t('res.d.studies', { n: included.length }));
      const rows = included.map((r, i) => ({ n: i + 1, id: r.id, title: clip(r.title, 300), authors: clip(r.authors, 160), year: r.year, venue: clip(r.venue, 120), doi: r.doi, pmid: r.pmid, arxiv_id: r.arxiv_id, url: r.url, why: clip(r.why, 200), abstract: r.abstract }));
      const withAbs = rows.filter((r) => r.abstract && r.abstract.length > 60);
      for (const r of rows) if (!withAbs.includes(r)) for (const f of FIELDS) r[f] = '!noabs';
      for (let i = 0; i < withAbs.length; i += LIMITS.extractBatch) {
        aborted(signal);
        const b = withAbs.slice(i, i + LIMITS.extractBatch);
        const ex = await extractBatch(b, ctx, call);
        for (const r of b) {
          const d = ex?.get(r.id);
          for (const f of FIELDS) r[f] = !d ? '!fail' : grounded(d[f], r.abstract) ? d[f] : NR;
        }
        sExt.summary = t('res.extract.sum', { n: Math.min(i + b.length, withAbs.length) + '/' + rows.length });
        o.paintNow();
      }
      for (const r of rows) delete r.abstract;
      research.rows = rows;
      finish(sExt, t('res.extract.sum', { n: rows.length }));

      // 5. Informe (solo con la tabla)
      const sRep = step('research_report');
      const table = rows.map((r) => ({ n: r.n, study: studyLabel(r), title: r.title, design: shown(r.design), sample: shown(r.sample), result: shown(r.result), limitations: shown(r.limitations) }));
      const system = `TASK: REPORT. Write a short evidence synthesis that answers the research question using ONLY the evidence table below. Do not use outside knowledge.
Cite studies with their number in square brackets, e.g. [1] or [2, 4]; every factual sentence needs a citation. Only numbers 1-${rows.length} exist.
If a cell says it is not reported, do not fill the gap. If the evidence is weak, mixed or insufficient, say so plainly.
Structure in Markdown with these ### headings: summary answer, synthesis of findings (group by design or outcome), strength and limitations of the evidence, conclusion and gaps.
Do NOT write a reference list (it is added automatically). Write in ${langName()}, 250-500 words.`;
      const user = 'RESEARCH QUESTION: ' + q + '\n\nEVIDENCE TABLE (JSON):\n' + JSON.stringify(table);
      const header = '## ' + t('res.h.report') + ': ' + clip(q, 140) + '\n\n' + t('res.intro', { i: rows.length, n: c.identified }) + '\n\n';
      reply.content = header;
      o.paint();
      let report = null, repErr = '';
      for (let i = 0; i < 2 && report == null; i++) {
        try {
          reply.content = header;
          const r = await llm([{ role: 'system', content: system }, { role: 'user', content: user }], { signal, model: o.model, reply, temperature: 0.3, onDelta: (d) => { reply.content += d; o.paint(); } });
          if (r.text.trim().length < 40) throw new Error(t('err.emptyReply'));
          report = r.text;
          reply.meta.platform = r.platform || reply.meta.platform;
          reply.meta.model = r.model || reply.meta.model;
        } catch (e) {
          if (isAbort(e)) throw e;
          repErr = e.message;
          await sleep(e.status === 429 ? 5000 : 1500, signal);
        }
      }
      let clean = null;
      if (report != null) {
        clean = sanitizeReport(report, rows.length);
        if (clean.bad) notes.push(t('res.citeFixed', { n: clean.bad }));
        if (!clean.cites) notes.push(t('res.noCites'));
        finish(sRep, t('res.report.sum'));
      } else {
        notes.unshift(t('res.reportFailed', { msg: repErr || '?' }));
        finish(sRep, '', 'error', repErr || '?');
      }
      research.phase = 'done';
      reply.content = buildContent(research, clean?.text, notes);
      o.paintNow();

      // Bibliografía: si la comprobación automática está apagada, se verifica aquí.
      if (localStorage.getItem('bridgeai.refcheck') === '0') {
        const refs = rows.map((r) => refLine(r, r.n).replace(/^\d+\.\s*/, ''));
        const s = step('verify_references');
        s.args = { references: refs };
        try {
          const r = await tool('verify_references', { references: refs }, signal);
          s.summary = BridgeTools.summarize('verify_references', r);
          const data = window.BridgeAcademic?.stepData?.('verify_references', r);
          if (data) s.data = data;
          finish(s);
        } catch (e) {
          if (isAbort(e)) throw e;
          finish(s, '', 'error', e.message);
        }
      }

      // 7. Verificación cruzada opcional
      if (clean && localStorage.getItem(XON_KEY) === '1') {
        const sX = step('research_xcheck', localStorage.getItem(XMODEL_KEY) || '');
        try {
          const x = await crossCheck(reply, research, clean.text, { signal, model: o.model });
          research.xcheck = x;
          if (x.skipped) finish(sX, t(x.skipped));
          else if (x.error) finish(sX, '', 'error', t('res.x.failed', { msg: x.error }));
          else finish(sX, x.issues.length ? t(x.issues.length === 1 ? 'res.x.n1' : 'res.x.n', { n: x.issues.length }) : t('res.x.ok'));
        } catch (e) {
          if (isAbort(e)) throw e;
          research.xcheck = { error: e.message };
          finish(sX, '', 'error', t('res.x.failed', { msg: e.message }));
        }
      }
    } catch (e) {
      if (isAbort(e)) {
        for (const s of reply.steps) if (s.status === 'running' || s.status === 'pending') s.status = 'error', s.error = t('res.cancelled');
        research.phase = 'cancelled';
        if (!research.rows.length) reply.content = t('res.cancelled');
        else reply.content = buildContent(research, null, [t('res.cancelled')]);
        throw e;
      }
      throw Object.assign(new Error(e.message), { isApi: true });
    } finally {
      if (research.phase !== 'done' && research.phase !== 'cancelled') research.phase = 'error';
      // Registro para la declaración de uso de IA (provenance.js).
      const p = ((reply.meta ||= {}).prov ||= { models: [], tools: [], code: [] });
      p.research = {
        q: clip(q, 300), at: new Date().toISOString(),
        plan: research.plan ? { queries: research.plan.queries, years: [research.plan.year_from || null, research.plan.year_to || null], types: research.plan.study_types } : undefined,
        prisma: research.counts,
        included: (research.rows || []).map((r) => r.doi || clip(r.title, 120)),
        xcheck: research.xcheck?.model || undefined,
        phase: research.phase,
      };
    }
  }

  function buildContent(research, report, notes) {
    const out = [];
    const c = research.counts;
    if (report) out.push('## ' + t('res.h.report') + ': ' + clip(research.q, 140), '', t('res.intro', { i: research.rows.length, n: c.identified }), '', report);
    else out.push('## ' + t('res.h.report') + ': ' + clip(research.q, 140));
    if (notes?.length) out.push('', ...notes.map((n) => '> ' + n));
    if (research.rows.length) {
      out.push('', '### ' + t('res.h.refs'), '', ...research.rows.map((r) => refLine(r, r.n)));
      out.push('', '### ' + t('res.h.table'), '', evidenceMarkdown(research.rows));
    }
    if (c && c.identified) out.push('', '### ' + t('res.h.prisma'), '', '```svg', prismaSvg(c), '```');
    return out.join('\n');
  }

  // ---------- Tarjetas en el mensaje ----------
  function download(name, text, mime) {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function planEditor(reply) {
    const plan = reply.research.plan;
    const box = el('div', 'res-plan');
    box.appendChild(el('div', 'res-plan-title', t('res.plan.title')));
    if (plan.fallback) box.appendChild(el('div', 'res-dim', t('res.plan.fallback')));
    const field = (label, input, cls) => { const l = el('label', 'res-field' + (cls ? ' ' + cls : '')); l.append(el('span', '', label), input); return l; };
    const qs = el('textarea', 'res-input');
    qs.rows = Math.min(7, Math.max(3, plan.queries.length + 1));
    qs.value = plan.queries.join('\n');
    qs.addEventListener('input', () => { plan.queries = qs.value.split('\n').map((x) => x.trim()).filter(Boolean); });
    box.appendChild(field(t('res.plan.queries', { n: LIMITS.queries }), qs));
    const row = el('div', 'res-row');
    const yf = el('input', 'res-input'); yf.type = 'number'; yf.min = '1900'; yf.max = '2100'; yf.value = plan.year_from || ''; yf.placeholder = t('res.any');
    yf.addEventListener('input', () => { plan.year_from = year(yf.value); });
    const yt = el('input', 'res-input'); yt.type = 'number'; yt.min = '1900'; yt.max = '2100'; yt.value = plan.year_to || ''; yt.placeholder = t('res.any');
    yt.addEventListener('input', () => { plan.year_to = year(yt.value); });
    const src = el('select', 'res-input');
    for (const s of SOURCES) { const op = el('option', '', s); op.value = s; src.appendChild(op); }
    src.value = plan.source || 'auto';
    src.addEventListener('change', () => { plan.source = src.value; });
    row.append(field(t('res.plan.from'), yf, 'res-small'), field(t('res.plan.to'), yt, 'res-small'), field(t('res.plan.source'), src, 'res-small'));
    box.appendChild(row);
    const ty = el('input', 'res-input'); ty.value = plan.study_types.join(', ');
    ty.addEventListener('input', () => { plan.study_types = strList(ty.value); });
    box.appendChild(field(t('res.plan.types'), ty));
    const cr = el('textarea', 'res-input'); cr.rows = 2; cr.value = plan.criteria || '';
    cr.addEventListener('input', () => { plan.criteria = cr.value.trim(); });
    box.appendChild(field(t('res.plan.criteria'), cr));
    const auto = el('label', 'res-check');
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = localStorage.getItem(AUTO_KEY) === '1';
    cb.addEventListener('change', () => localStorage.setItem(AUTO_KEY, cb.checked ? '1' : '0'));
    auto.append(cb, el('span', '', t('res.plan.auto')));
    const err = el('div', 'error-text');
    const btns = el('div', 'res-buttons');
    const cancel = el('button', 'btn ghost', t('res.plan.cancel')); cancel.type = 'button';
    const go = el('button', 'btn primary', t('res.plan.run')); go.type = 'button';
    cancel.addEventListener('click', () => { H()?.state.controller?.abort(); });
    go.addEventListener('click', () => {
      if (!plan.queries.length) { err.textContent = t('res.plan.empty'); qs.focus(); return; }
      pending?.resolve(true);
    });
    btns.append(cancel, go);
    box.append(auto, err, btns);
    return box;
  }

  function recordsLog(research) {
    const d = el('details', 'res-log');
    d.appendChild(el('summary', '', t('res.log', { n: research.records.length })));
    const wrapEl = el('div', 'res-table-wrap');
    const table = el('table', 'res-table');
    const head = el('tr');
    for (const k of ['res.col.decision', 'res.col.title', 'res.col.year', 'res.col.reason']) head.appendChild(el('th', '', t(k)));
    table.appendChild(head);
    for (const r of research.records) {
      const tr = el('tr', 'res-dec-' + r.dec);
      tr.appendChild(el('td', 'res-dec', t('res.dec.' + r.dec)));
      const td = el('td');
      if (r.d) { const a = el('a', '', r.t); a.href = 'https://doi.org/' + r.d; a.target = '_blank'; a.rel = 'noopener'; td.appendChild(a); } else td.textContent = r.t;
      tr.append(td, el('td', '', r.y || ''), el('td', 'res-dim', r.why || ''));
      table.appendChild(tr);
    }
    wrapEl.appendChild(table);
    d.appendChild(wrapEl);
    return d;
  }

  function xcheckBox(x) {
    const d = el('details', 'res-xcheck');
    if (x.skipped) { d.appendChild(el('summary', '', t(x.skipped))); return d; }
    if (x.error) { d.appendChild(el('summary', '', t('res.x.failed', { msg: x.error }))); return d; }
    const s = el('summary');
    s.append(el('b', '', t('res.x.title', { model: x.model || '?' })), document.createTextNode(' · ' + (x.issues.length ? t(x.issues.length === 1 ? 'res.x.n1' : 'res.x.n', { n: x.issues.length }) : t('res.x.ok'))));
    d.appendChild(s);
    if (x.verdict) d.appendChild(el('p', 'res-dim', x.verdict));
    if (x.issues.length) {
      const ul = el('ul', 'res-issues');
      for (const it of x.issues) {
        const li = el('li', 'res-sev-' + it.severity);
        li.append(el('span', 'res-badge', t('res.x.sev.' + it.severity)), el('b', '', ' ' + t('res.x.claim') + ': '), document.createTextNode(it.claim));
        if (it.problem) li.append(el('div', 'res-dim', t('res.x.problem') + ': ' + it.problem));
        ul.appendChild(li);
      }
      d.appendChild(ul);
    }
    return d;
  }

  function decorate(msgEl, m) {
    const r = m?.research;
    if (!r || m.role !== 'assistant') return;
    const meta = msgEl.querySelector(':scope > .meta');
    const put = (n) => (meta ? msgEl.insertBefore(n, meta) : msgEl.appendChild(n));
    if (m.streaming) {
      if (r.phase === 'review' && pending?.reply === m && r.plan) {
        const steps = msgEl.querySelector(':scope > .tool-steps');
        const ed = planEditor(m);
        if (steps) steps.after(ed); else msgEl.prepend(ed);
        return;
      }
      const bar = el('div', 'res-progress');
      bar.appendChild(el('span', 'res-dim', t('res.running')));
      const b = el('button', 'btn ghost res-cancel', t('res.cancel'));
      b.type = 'button';
      b.addEventListener('click', () => H()?.state.controller?.abort());
      bar.appendChild(b);
      put(bar);
      return;
    }
    const tools = el('div', 'res-tools');
    if (r.rows?.length) {
      const b = el('button', 'btn ghost res-csv', '⬇ ' + t('res.csv'));
      b.type = 'button';
      b.addEventListener('click', () => download('evidencias-' + new Date().toISOString().slice(0, 10) + '.csv', csvOf(r), 'text/csv;charset=utf-8'));
      tools.appendChild(b);
    }
    if (tools.childNodes.length) put(tools);
    if (r.records?.length) put(recordsLog(r));
    if (r.xcheck) put(xcheckBox(r.xcheck));
  }

  // ---------- Botón del compositor ----------
  const ICON = '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="5.5"/><path d="M15 15l5 5"/><path d="M8 10.5h5M10.5 8v5"/></svg>';
  let chip = null;
  function paintChip() {
    if (!chip) return;
    chip.classList.toggle('on', enabled);
    chip.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    chip.title = t(enabled ? 'res.chipOn' : 'res.chipOff');
    chip.setAttribute('aria-label', t('res.chip'));
    chip.querySelector('span').textContent = enabled ? t('res.chip') : '';
    const input = $('input');
    if (input) input.placeholder = enabled ? t('res.placeholder') : t('composer.placeholder');
    $('composer')?.classList.toggle('res-mode', enabled);
  }
  function buildChip() {
    const bar = document.querySelector('#composer .composer-bar');
    if (!bar || $('res-chip')) return;
    chip = el('button', 'folders-chip res-chip');
    chip.type = 'button';
    chip.id = 'res-chip';
    chip.innerHTML = ICON;
    chip.appendChild(el('span'));
    chip.addEventListener('click', () => {
      enabled = !enabled;
      localStorage.setItem(ON_KEY, enabled ? '1' : '0');
      paintChip();
      H()?.toast(t(enabled ? 'res.toastOn' : 'res.toastOff'));
      $('input')?.focus();
    });
    const spacer = bar.querySelector('.spacer');
    if (spacer) bar.insertBefore(chip, spacer); else bar.appendChild(chip);
    paintChip();
  }

  // ---------- Ajustes ----------
  function switchRow(checked, label, onChange) {
    const row = el('label', 'switch-row');
    const input = el('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    row.append(input, el('span', 'switch'), el('span', '', label));
    return row;
  }
  function buildSettings() {
    let root = $('research-settings');
    if (!root) {
      const after = $('academic-settings') || $('privacy-settings');
      if (!after) return;
      root = el('div', 'research-settings');
      root.id = 'research-settings';
      after.after(root);
    }
    root.innerHTML = '';
    root.appendChild(el('h2', 'sec', t('res.set.title')));
    root.appendChild(el('p', 'muted', t('res.set.hint', { s: LIMITS.maxScreen, i: LIMITS.maxInclude })));
    root.appendChild(switchRow(localStorage.getItem(AUTO_KEY) === '1', t('res.set.auto'), (on) => localStorage.setItem(AUTO_KEY, on ? '1' : '0')));
    root.appendChild(switchRow(localStorage.getItem(XON_KEY) === '1', t('res.set.xon'), (on) => { localStorage.setItem(XON_KEY, on ? '1' : '0'); sel.disabled = !on; }));
    root.appendChild(el('p', 'muted', t('res.set.xhint')));
    const sel = el('select', 'res-input');
    const none = el('option', '', t('res.set.xnone')); none.value = '';
    sel.appendChild(none);
    const models = (H()?.state.models || []).filter((m) => !String(m.id).startsWith('auto')).sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
    const cur = localStorage.getItem(XMODEL_KEY) || '';
    if (cur && !models.some((m) => m.id === cur)) models.unshift({ id: cur, name: cur });
    for (const m of models) { const op = el('option', '', (m.name || m.id) + (m.owned_by ? ' · ' + m.owned_by : '')); op.value = m.id; sel.appendChild(op); }
    sel.value = cur;
    sel.disabled = localStorage.getItem(XON_KEY) !== '1';
    sel.addEventListener('change', () => localStorage.setItem(XMODEL_KEY, sel.value));
    const lab = el('label', 'res-field');
    lab.append(el('span', '', t('res.set.xmodel')), sel);
    root.appendChild(lab);
  }

  function init() {
    buildChip();
    const settings = $('settings');
    if (settings) {
      new MutationObserver(() => { if (!settings.classList.contains('hidden')) buildSettings(); }).observe(settings, { attributes: true, attributeFilter: ['class'] });
    }
  }
  document.addEventListener('bridgeai:lang', () => {
    paintChip();
    if ($('research-settings')) buildSettings();
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  window.BridgeResearch = {
    claims, run, decorate,
    isOn: () => enabled,
    // Expuestos para pruebas.
    _parseJsonLoose: parseJsonLoose, _prismaSvg: prismaSvg, _sanitizeReport: sanitizeReport, _grounded: grounded, _validatePlan: validatePlan,
  };
})();
