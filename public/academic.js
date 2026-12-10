// Fuentes académicas en el cliente: definiciones de herramientas (search_papers,
// get_paper, verify_references, format_citation, check_journal), sus tarjetas,
// la comprobación automática de referencias al terminar cada respuesta y la
// sección «Fuentes académicas» de Ajustes. Las herramientas se ejecutan en el
// servidor (academic.mjs) a través de /bridge/tool.
// Ganchos: app.js llama a defs(), systemNote(), afterReply(), decorate(),
// apiNote(), stepData(), saveChecks()/restoreChecks() y onSettingsOpen();
// tools.js usa describe(), summarize() y stepExtra().
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const ON_KEY = 'bridgeai.academic';
  const AUTO_KEY = 'bridgeai.refcheck';
  const STORE_KEY = 'bridgeai.refchecks';
  const MAX_AUTO_REFS = 25;
  const NAMES = new Set(['search_papers', 'get_paper', 'verify_references', 'format_citation', 'check_journal', 'citation_graph', 'search_library', 'add_to_library', 'search_zotero']);
  // Locales: no usan internet (la biblioteca y Zotero en este equipo).
  const LOCAL_NAMES = new Set(['search_library', 'add_to_library', 'search_zotero']);
  const STATUS_ICON = { verified: '✅', mismatch: '⚠️', not_found: '❌', retracted: '🚫', unchecked: '❔', error: '❔' };

  let enabled = localStorage.getItem(ON_KEY) !== '0';
  let autoCheck = localStorage.getItem(AUTO_KEY) !== '0';
  const ctx = { token: () => null, toast: () => {} };

  // ---------- Textos ----------
  Object.assign(BridgeI18n.DICT.es, {
    'label.search_papers': 'Buscar artículos',
    'label.get_paper': 'Ficha del artículo',
    'label.verify_references': 'Verificar referencias',
    'label.format_citation': 'Formatear citas',
    'label.check_journal': 'Comprobar revista',
    'label.citation_graph': 'Explorar citas',
    'label.search_library': 'Buscar en mi biblioteca',
    'label.add_to_library': 'Guardar en biblioteca',
    'label.search_zotero': 'Buscar en Zotero',
    'tool.citation_graph': 'Explora la red de citas de un trabajo con OpenAlex: los artículos que lo citan (cited_by) o las referencias de su bibliografía (references), ordenados por número de citas.',
    'arg.citation_graph.doi': 'DOI del trabajo de partida (también vale PMID, ID de arXiv o ID de OpenAlex W...).',
    'arg.citation_graph.direction': '"cited_by" = artículos que citan a este; "references" = trabajos que este cita.',
    'arg.citation_graph.limit': 'Número de resultados (1-25, por defecto 10).',
    'tool.search_library': 'Busca en la biblioteca local de referencias del usuario (artículos que ha guardado, con sus etiquetas de proyecto y notas). Úsala PRIMERO cuando el usuario hable de «mis artículos», «mi biblioteca» o un proyecto concreto.',
    'arg.search_library.query': 'Palabras a buscar en título, autores, revista, notas o resumen (vacío = todo).',
    'arg.search_library.tag': 'Etiqueta de proyecto para filtrar (opcional).',
    'tool.add_to_library': 'Guarda un artículo en la biblioteca local del usuario. Pasa su DOI (se completan los datos oficiales) o, si no tiene DOI, el objeto paper con título, autores, año y revista. Solo guarda cuando el usuario lo pida o lo apruebe.',
    'arg.add_to_library.doi': 'DOI del artículo (también vale PMID o ID de arXiv).',
    'arg.add_to_library.paper': 'Ficha manual: title, authors (lista), year, venue, doi, url. Solo si no hay DOI o viene de search_zotero.',
    'arg.add_to_library.tags': 'Etiquetas de proyecto (opcional).',
    'tool.search_zotero': 'Busca en la biblioteca de Zotero del usuario, en este equipo y solo en lectura (necesita Zotero 7 abierto con la API local activada). Devuelve referencias que luego se pueden guardar con add_to_library.',
    'arg.search_zotero.query': 'Texto a buscar en título, autores o año.',
    'arg.search_zotero.limit': 'Número de resultados (1-50, por defecto 10).',
    'note.library': 'Tienes una biblioteca local de referencias del usuario: search_library (buscarla; úsala primero cuando hable de sus artículos o de un proyecto), add_to_library (guardar un artículo por DOI) y search_zotero (leer su Zotero local, solo lectura). citation_graph muestra quién cita a un trabajo y qué cita.',

    'tool.search_papers': 'Busca artículos científicos reales en bases académicas (OpenAlex, PubMed, Europe PMC, arXiv). Devuelve título, autores, año, revista, DOI, resumen, número de citas, enlace al PDF en acceso abierto y si está retractado. Úsala para cualquier pregunta científica o académica antes de afirmar nada o de citar: cita solo trabajos que aparezcan en los resultados.',
    'arg.search_papers.query': 'Palabras clave de la búsqueda, mejor en inglés (por ejemplo "intermittent fasting weight loss randomized trial").',
    'arg.search_papers.source': '"auto" (OpenAlex, y además Europe PMC si es biomedicina), "openalex" (todas las disciplinas), "pubmed" o "europepmc" (biomedicina), "arxiv" (preprints de física, informática, matemáticas…), "semanticscholar" (informática e IA; límite de ~1 consulta por segundo) o "core" (repositorios de acceso abierto).',
    'arg.search_papers.year_from': 'Año mínimo de publicación.',
    'arg.search_papers.year_to': 'Año máximo de publicación.',
    'arg.search_papers.max_results': 'Número de resultados (1-10, por defecto 6).',
    'arg.search_papers.open_access_only': 'Solo artículos en acceso abierto.',
    'tool.get_paper': 'Ficha completa de un trabajo a partir de su DOI, PMID, PMCID o ID de arXiv: autores, revista, volumen, páginas, resumen, citas, PDF en acceso abierto y estado de retractación o corrección.',
    'arg.get_paper.id': 'DOI (10.xxxx/...), URL de doi.org, PMID, PMCID o ID de arXiv (por ejemplo 2101.00001).',
    'tool.verify_references': 'Comprueba una lista de referencias bibliográficas contra Crossref y OpenAlex: si existen, si sus datos (título, año, primer autor) coinciden y si están retractadas. Úsala antes de entregar una bibliografía o cuando el usuario te pase referencias para revisar.',
    'arg.verify_references.references': 'Referencias completas tal como se citan, o DOI sueltos (máximo 25).',
    'tool.format_citation': 'Formatea referencias a partir de su DOI (o PMID / arXiv) en un estilo de cita usando los metadatos oficiales. Úsala para la bibliografía en vez de escribirla a mano.',
    'arg.format_citation.ids': 'DOI de los trabajos (también vale PMID o ID de arXiv), máximo 20.',
    'arg.format_citation.style': 'Estilo: apa (APA 7), vancouver, ieee, chicago (autor-fecha), iso690, bibtex o ris.',
    'tool.check_journal': 'Indica por ISSN si una revista está en DOAJ (directorio de revistas de acceso abierto), con editorial, cargos por publicar (APC) y licencia. Es una señal, no un veredicto sobre la calidad de la revista.',
    'arg.check_journal.issn': 'ISSN de la revista (por ejemplo 1932-6203).',

    'note.academic': 'Tienes herramientas académicas: search_papers (buscar artículos reales en OpenAlex, PubMed, Europe PMC y arXiv), get_paper (ficha de un DOI, PMID o arXiv), verify_references (comprobar que unas referencias existen, coinciden y no están retractadas), format_citation (APA, Vancouver, IEEE, Chicago, ISO 690, BibTeX o RIS) y check_journal (revista en DOAJ). En preguntas científicas o académicas, búscalas antes de responder y cita solo trabajos obtenidos con estas herramientas; nunca inventes referencias ni DOI. Las referencias que escribas se comprobarán automáticamente.',
    'note.refcheck': '[Comprobación automática de las referencias de esta respuesta: {list}]',

    'acad.found': '{n} resultados',
    'acad.found1': '1 resultado',
    'acad.from': 'fuentes: {list}',
    'acad.oa': 'Acceso abierto',
    'acad.pdf': 'PDF',
    'acad.retracted': 'Retractado',
    'acad.cites': '{n} citas',
    'acad.cites1': '1 cita',
    'acad.st.verified': 'verificada',
    'acad.st.mismatch': 'datos distintos',
    'acad.st.not_found': 'no encontrada',
    'acad.st.retracted': 'retractada',
    'acad.st.unchecked': 'sin comprobar',
    'acad.st.error': 'error al comprobar',
    'acad.colRef': 'Referencia',
    'acad.colStatus': 'Estado',
    'acad.colMatch': 'Registro encontrado',
    'acad.checking': 'Comprobando referencias…',
    'acad.summary': 'Referencias comprobadas:',
    'acad.checkFailed': 'No se pudieron comprobar las referencias: {msg}',
    'acad.citeCount': '{n} citas formateadas',
    'acad.inDoaj': 'En DOAJ',
    'acad.notInDoaj': 'No está en DOAJ',

    'acad.styleLabel': 'Estilo de cita',
    'acad.styleHint': 'Estilo con el que el modelo escribe las referencias académicas.',
    'acad.nosrc': '[sin fuente]',
    'note.academic.rules': 'Reglas del modo académico:\n- Cada afirmación factual debe citar su fuente; si no la tienes, escribe "[sin fuente]" justo después de la afirmación.\n- Nunca escribas una referencia que no hayas obtenido con search_papers o get_paper (o que no hayas verificado con verify_references). Si no encuentras fuente, dilo.\n- Indica el tipo de estudio (ECA, observacional, revisión sistemática, metaanálisis, in vitro…), su nivel de evidencia y la incertidumbre; no confundas correlación con causalidad.\n- Haz cálculos y estadística con run_javascript, no de cabeza.\n- Con internet activo, prioriza search_papers sobre web_search para fuentes científicas.\n- Cita en estilo {style} (en el texto y en la lista de referencias); usa format_citation con ese estilo para generar las referencias.',
    'lib.saveCard': 'Guardar en biblioteca',
    'lib.savedCard': 'En tu biblioteca',
    'acad.title': 'Fuentes académicas',
    'acad.toggle': 'Permitir que el modelo busque y verifique artículos científicos',
    'acad.hint': 'Necesita tener activado Internet. Las consultas van solo a estas APIs públicas y gratuitas: OpenAlex, Crossref, DataCite, PubMed (NCBI), Europe PMC, arXiv, Semantic Scholar, CORE, doi.org, DOAJ y, si pones tu email, Unpaywall. Zotero se lee solo en este equipo (127.0.0.1). Se envían las palabras buscadas y las referencias que se comprueban, nunca tus archivos ni el chat.',
    'acad.autoToggle': 'Comprobar automáticamente las referencias de cada respuesta',
    'acad.autoHint': 'Al terminar una respuesta, BridgeAI busca los DOI y las referencias que haya escrito el modelo y marca cada una: ✅ verificada, ⚠️ datos distintos, ❌ no encontrada, 🚫 retractada.',
    'acad.email': 'Email (opcional)',
    'acad.emailPh': 'tu@universidad.es',
    'acad.emailHint': 'Por defecto no se envía ningún email. Si lo pones, se manda a Crossref, OpenAlex y PubMed para identificarte (te dan más velocidad) y activa Unpaywall para encontrar versiones en acceso abierto. Lo pueden registrar en sus servidores.',
    'acad.key': 'Clave de OpenAlex (opcional)',
    'acad.keyPh': 'Sin clave',
    'acad.keySet': 'Guardada (escribe otra para cambiarla o déjala vacía y pulsa Quitar)',
    'acad.keyHint': 'Gratuita en openalex.org; da más consultas al día. Solo se envía a OpenAlex.',
    'acad.saveSources': 'Guardar email y clave',
    'acad.removeKey': 'Quitar clave',
    'acad.saved': 'Ajustes de fuentes académicas guardados.',
  });
  Object.assign(BridgeI18n.DICT.en, {
    'label.search_papers': 'Search papers',
    'label.get_paper': 'Paper details',
    'label.verify_references': 'Verify references',
    'label.format_citation': 'Format citations',
    'label.check_journal': 'Check journal',
    'label.citation_graph': 'Explore citations',
    'label.search_library': 'Search my library',
    'label.add_to_library': 'Save to library',
    'label.search_zotero': 'Search Zotero',
    'tool.citation_graph': 'Explores the citation network of a work with OpenAlex: the papers that cite it (cited_by) or the references in its bibliography (references), sorted by citation count.',
    'arg.citation_graph.doi': 'DOI of the starting work (PMID, arXiv ID or OpenAlex ID W... also work).',
    'arg.citation_graph.direction': '"cited_by" = papers that cite this one; "references" = works this one cites.',
    'arg.citation_graph.limit': 'Number of results (1-25, default 10).',
    'tool.search_library': 'Searches the user\'s local reference library (papers they saved, with project tags and notes). Use it FIRST when the user talks about "my papers", "my library" or a specific project.',
    'arg.search_library.query': 'Words to look for in title, authors, journal, notes or abstract (empty = everything).',
    'arg.search_library.tag': 'Project tag to filter by (optional).',
    'tool.add_to_library': 'Saves a paper to the user\'s local library. Pass its DOI (the official data is filled in) or, if it has no DOI, the paper object with title, authors, year and journal. Only save when the user asks or approves.',
    'arg.add_to_library.doi': 'DOI of the paper (PMID or arXiv ID also work).',
    'arg.add_to_library.paper': 'Manual record: title, authors (list), year, venue, doi, url. Only if there is no DOI or it comes from search_zotero.',
    'arg.add_to_library.tags': 'Project tags (optional).',
    'tool.search_zotero': 'Searches the user\'s Zotero library, on this computer and read-only (needs Zotero 7 open with the local API enabled). Returns references that can then be saved with add_to_library.',
    'arg.search_zotero.query': 'Text to look for in title, authors or year.',
    'arg.search_zotero.limit': 'Number of results (1-50, default 10).',
    'note.library': 'You have the user\'s local reference library: search_library (search it; use it first when they talk about their papers or a project), add_to_library (save a paper by DOI) and search_zotero (read their local Zotero, read-only). citation_graph shows who cites a work and what it cites.',

    'tool.search_papers': 'Searches real scientific papers in academic databases (OpenAlex, PubMed, Europe PMC, arXiv). Returns title, authors, year, journal, DOI, abstract, citation count, open-access PDF link and retraction status. Use it for any scientific or academic question before stating anything or citing: cite only works that appear in the results.',
    'arg.search_papers.query': 'Search keywords, preferably in English (for example "intermittent fasting weight loss randomized trial").',
    'arg.search_papers.source': '"auto" (OpenAlex, plus Europe PMC for biomedicine), "openalex" (all disciplines), "pubmed" or "europepmc" (biomedicine), "arxiv" (preprints in physics, computer science, mathematics…), "semanticscholar" (computer science and AI; about 1 request per second) or "core" (open-access repositories).',
    'arg.search_papers.year_from': 'Earliest publication year.',
    'arg.search_papers.year_to': 'Latest publication year.',
    'arg.search_papers.max_results': 'Number of results (1-10, default 6).',
    'arg.search_papers.open_access_only': 'Only open-access papers.',
    'tool.get_paper': 'Full record of a work from its DOI, PMID, PMCID or arXiv ID: authors, journal, volume, pages, abstract, citations, open-access PDF and retraction or correction status.',
    'arg.get_paper.id': 'DOI (10.xxxx/...), doi.org URL, PMID, PMCID or arXiv ID (for example 2101.00001).',
    'tool.verify_references': 'Checks a list of bibliographic references against Crossref and OpenAlex: whether they exist, whether their data (title, year, first author) match and whether they are retracted. Use it before delivering a bibliography or when the user gives you references to review.',
    'arg.verify_references.references': 'Full references as cited, or bare DOIs (25 at most).',
    'tool.format_citation': 'Formats references from their DOI (or PMID / arXiv) in a citation style using the official metadata. Use it for bibliographies instead of writing them by hand.',
    'arg.format_citation.ids': 'DOIs of the works (PMID or arXiv ID also work), 20 at most.',
    'arg.format_citation.style': 'Style: apa (APA 7), vancouver, ieee, chicago (author-date), iso690, bibtex or ris.',
    'tool.check_journal': 'Tells by ISSN whether a journal is in DOAJ (Directory of Open Access Journals), with publisher, article processing charges (APC) and license. It is a signal, not a verdict on the journal\'s quality.',
    'arg.check_journal.issn': 'Journal ISSN (for example 1932-6203).',

    'note.academic': 'You have academic tools: search_papers (search real papers in OpenAlex, PubMed, Europe PMC and arXiv), get_paper (record for a DOI, PMID or arXiv ID), verify_references (check that references exist, match and are not retracted), format_citation (APA, Vancouver, IEEE, Chicago, ISO 690, BibTeX or RIS) and check_journal (journal in DOAJ). For scientific or academic questions, search before answering and cite only works obtained with these tools; never make up references or DOIs. The references you write will be checked automatically.',
    'note.refcheck': '[Automatic check of the references in this answer: {list}]',

    'acad.found': '{n} results',
    'acad.found1': '1 result',
    'acad.from': 'sources: {list}',
    'acad.oa': 'Open access',
    'acad.pdf': 'PDF',
    'acad.retracted': 'Retracted',
    'acad.cites': '{n} citations',
    'acad.cites1': '1 citation',
    'acad.st.verified': 'verified',
    'acad.st.mismatch': 'data differ',
    'acad.st.not_found': 'not found',
    'acad.st.retracted': 'retracted',
    'acad.st.unchecked': 'unchecked',
    'acad.st.error': 'check failed',
    'acad.colRef': 'Reference',
    'acad.colStatus': 'Status',
    'acad.colMatch': 'Record found',
    'acad.checking': 'Checking references…',
    'acad.summary': 'References checked:',
    'acad.checkFailed': 'The references could not be checked: {msg}',
    'acad.citeCount': '{n} formatted citations',
    'acad.inDoaj': 'In DOAJ',
    'acad.notInDoaj': 'Not in DOAJ',

    'acad.styleLabel': 'Citation style',
    'acad.styleHint': 'Style the model uses when writing academic references.',
    'acad.nosrc': '[no source]',
    'note.academic.rules': 'Academic mode rules:\n- Every factual claim must cite its source; if you have none, write "[no source]" right after the claim.\n- Never write a reference you did not obtain with search_papers or get_paper (or verify with verify_references). If you find no source, say so.\n- State the study type (RCT, observational, systematic review, meta-analysis, in vitro…), its level of evidence and the uncertainty; do not confuse correlation with causation.\n- Do calculations and statistics with run_javascript, not mentally.\n- When the web is on, prefer search_papers over web_search for scientific sources.\n- Cite in {style} style (in the text and in the reference list); use format_citation with that style to produce references.',
    'lib.saveCard': 'Save to library',
    'lib.savedCard': 'In your library',
    'acad.title': 'Academic sources',
    'acad.toggle': 'Allow the model to search and verify scientific papers',
    'acad.hint': 'Requires Internet to be on. Queries go only to these free public APIs: OpenAlex, Crossref, DataCite, PubMed (NCBI), Europe PMC, arXiv, Semantic Scholar, CORE, doi.org, DOAJ and, if you add your email, Unpaywall. Zotero is only read on this computer (127.0.0.1). Only the search terms and the references being checked are sent, never your files or the chat.',
    'acad.autoToggle': 'Automatically check the references in each answer',
    'acad.autoHint': 'When an answer finishes, BridgeAI looks for the DOIs and references the model wrote and marks each one: ✅ verified, ⚠️ data differ, ❌ not found, 🚫 retracted.',
    'acad.email': 'Email (optional)',
    'acad.emailPh': 'you@university.edu',
    'acad.emailHint': 'By default no email is sent. If you add one, it is sent to Crossref, OpenAlex and PubMed to identify you (they give you more speed) and it enables Unpaywall to find open-access versions. They may log it on their servers.',
    'acad.key': 'OpenAlex key (optional)',
    'acad.keyPh': 'No key',
    'acad.keySet': 'Saved (type another one to change it, or press Remove)',
    'acad.keyHint': 'Free at openalex.org; gives more queries per day. Only sent to OpenAlex.',
    'acad.saveSources': 'Save email and key',
    'acad.removeKey': 'Remove key',
    'acad.saved': 'Academic sources settings saved.',
  });

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const clip = (s, n) => { const x = String(s ?? '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };
  const safeHref = (u) => (/^https:\/\//i.test(String(u || '')) ? String(u) : '');
  const link = (href, text, cls) => {
    const u = safeHref(href);
    if (!u) return el('span', cls, text);
    const a = el('a', cls, text);
    a.href = u; a.target = '_blank'; a.rel = 'noopener';
    return a;
  };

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

  // ---------- Herramientas ----------
  const fn = (name, properties, required = []) => ({
    type: 'function',
    function: { name, description: t('tool.' + name), parameters: { type: 'object', properties, required } },
  });
  const arg = (tool, name, type, extra = {}) => ({ type, description: t(`arg.${tool}.${name}`), ...extra });

  function active(webEnabled) { return enabled && webEnabled !== false; }

  // Biblioteca y Zotero son locales: no dependen del interruptor de Internet.
  function localDefs() {
    return [
      fn('search_library', {
        query: arg('search_library', 'query', 'string'),
        tag: arg('search_library', 'tag', 'string'),
      }),
      fn('add_to_library', {
        doi: arg('add_to_library', 'doi', 'string'),
        paper: arg('add_to_library', 'paper', 'object'),
        tags: arg('add_to_library', 'tags', 'array', { items: { type: 'string' } }),
      }),
      fn('search_zotero', {
        query: arg('search_zotero', 'query', 'string'),
        limit: arg('search_zotero', 'limit', 'integer'),
      }, ['query']),
    ];
  }

  function defs(webEnabled) {
    if (!enabled) return [];
    if (!active(webEnabled)) return localDefs();
    return [
      ...localDefs(),
      fn('citation_graph', {
        doi: arg('citation_graph', 'doi', 'string'),
        direction: arg('citation_graph', 'direction', 'string', { enum: ['cited_by', 'references'] }),
        limit: arg('citation_graph', 'limit', 'integer'),
      }, ['doi', 'direction']),
      fn('search_papers', {
        query: arg('search_papers', 'query', 'string'),
        source: arg('search_papers', 'source', 'string', { enum: ['auto', 'openalex', 'pubmed', 'europepmc', 'arxiv', 'semanticscholar', 'core'] }),
        year_from: arg('search_papers', 'year_from', 'integer'),
        year_to: arg('search_papers', 'year_to', 'integer'),
        max_results: arg('search_papers', 'max_results', 'integer'),
        open_access_only: arg('search_papers', 'open_access_only', 'boolean'),
      }, ['query']),
      fn('get_paper', { id: arg('get_paper', 'id', 'string') }, ['id']),
      fn('verify_references', { references: arg('verify_references', 'references', 'array', { items: { type: 'string' } }) }, ['references']),
      fn('format_citation', {
        ids: arg('format_citation', 'ids', 'array', { items: { type: 'string' } }),
        style: arg('format_citation', 'style', 'string', { enum: ['apa', 'vancouver', 'ieee', 'chicago', 'iso690', 'bibtex', 'ris'] }),
      }, ['ids', 'style']),
      fn('check_journal', { issn: arg('check_journal', 'issn', 'string') }, ['issn']),
    ];
  }

  // Solo la disponibilidad de las herramientas; las instrucciones del modo
  // académico completo van aparte.
  function systemNote(webEnabled) {
    if (!enabled) return '';
    if (!active(webEnabled)) return t('note.library');
    return t('note.academic') + '\n' + t('note.library') + '\n\n' + t('note.academic.rules', { style: STYLES[style()] });
  }

  // ---------- Estilo de cita ----------
  const STYLES = { apa: 'APA 7', vancouver: 'Vancouver', ieee: 'IEEE', chicago: 'Chicago', iso690: 'ISO 690' };
  const STYLE_KEY = 'bridgeai.acad.style';
  const style = () => { const v = localStorage.getItem(STYLE_KEY); return STYLES[v] ? v : 'apa'; };

  // Marca [sin fuente] / [no source] con una insignia discreta.
  function markNoSource(body) {
    if (!body) return;
    const re = /\[(?:sin fuente|no source)\]/gi;
    for (const n of textNodes(body)) {
      if (n.parentElement?.closest('.acad-nosrc, code, pre') || !re.test(n.data)) { re.lastIndex = 0; continue; }
      re.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0, m;
      while ((m = re.exec(n.data))) {
        frag.append(n.data.slice(last, m.index), el('span', 'acad-nosrc', m[0]));
        last = m.index + m[0].length;
      }
      frag.append(n.data.slice(last));
      n.replaceWith(frag);
    }
  }

  function handles(name) { return NAMES.has(name); }

  // ---------- Tarjetas ----------
  function describe(name, a) {
    if (!NAMES.has(name)) return null;
    a = a || {};
    if (name === 'search_papers') return (a.query ? `"${clip(a.query, 70)}"` : '') + (a.source && a.source !== 'auto' ? ` · ${a.source}` : '');
    if (name === 'get_paper') return clip(a.id, 70);
    if (name === 'verify_references') { const n = Array.isArray(a.references) ? a.references.length : 0; return n ? String(n) : ''; }
    if (name === 'format_citation') return [a.style, Array.isArray(a.ids) ? a.ids.length : ''].filter(Boolean).join(' · ');
    if (name === 'check_journal') return String(a.issn || '');
    if (name === 'citation_graph') return [clip(a.doi, 60), a.direction].filter(Boolean).join(' · ');
    if (name === 'search_library') return [a.query && `"${clip(a.query, 60)}"`, a.tag && '#' + a.tag].filter(Boolean).join(' ');
    if (name === 'add_to_library') return clip(a.doi || a.paper?.title || '', 70);
    if (name === 'search_zotero') return a.query ? `"${clip(a.query, 70)}"` : '';
    return '';
  }

  function counts(summary) {
    return Object.entries(summary || {}).map(([k, n]) => `${STATUS_ICON[k] || ''} ${t('acad.st.' + k)}: ${n}`).join(' · ');
  }

  function summarize(name, r) {
    if (!NAMES.has(name) || !r) return null;
    if (name === 'search_papers') return [t(r.count === 1 ? 'acad.found1' : 'acad.found', { n: r.count ?? 0 }), r.sources?.length ? t('acad.from', { list: r.sources.join(', ') }) : ''].filter(Boolean).join(' · ');
    if (name === 'citation_graph') return [r.seed?.title && clip(r.seed.title, 80), t(r.count === 1 ? 'acad.found1' : 'acad.found', { n: r.count ?? 0 }), r.total ? '/ ' + r.total : ''].filter(Boolean).join(' · ');
    if (name === 'search_library' || name === 'search_zotero') return t(r.count === 1 ? 'acad.found1' : 'acad.found', { n: r.count ?? 0 });
    if (name === 'add_to_library') { const n = (r.added || []).length; const e = (r.already_in_library || []).length; return [...(r.added || []), ...(r.already_in_library || [])].map((x) => clip(x.title, 100)).join('; ') + (n || e ? ` (${n} + ${e})` : ''); }
    if (name === 'get_paper') return [r.title, [r.authors && clip(r.authors, 120), r.year, r.venue].filter(Boolean).join(' · '), r.note].filter(Boolean).join('\n');
    if (name === 'verify_references') return counts(r.summary);
    if (name === 'format_citation') return (r.citations || []).map((c) => c.text || `${c.id}: ${c.error}`).join('\n\n');
    if (name === 'check_journal') {
      const d = r.doaj;
      const lines = [`${r.issn} · ${r.in_doaj ? '✅ ' + t('acad.inDoaj') : t('acad.notInDoaj')}`];
      if (d) lines.push([d.title, d.publisher, d.apc?.has_apc ? 'APC ' + (d.apc.max || '') : 'APC: 0', d.license].filter(Boolean).join(' · '));
      else if (r.openalex) lines.push([r.openalex.title, r.openalex.publisher].filter(Boolean).join(' · '));
      if (r.note) lines.push(r.note);
      return lines.join('\n');
    }
    return null;
  }

  // Datos compactos que se guardan con el paso para pintar la tarjeta (también tras recargar).
  function paperItem(p) {
    return {
      t: clip(p.title, 220), u: safeHref(p.url) || (p.doi ? 'https://doi.org/' + p.doi : ''),
      a: clip(p.authors, 90), y: p.year, v: clip(p.venue, 80),
      oa: safeHref(p.oa_pdf) || undefined, r: p.is_retracted || p.retraction?.status === 'retracted' || undefined,
      c: p.cited_by || undefined,
      d: p.doi || undefined, pm: p.pmid || undefined, ax: p.arxiv_id || undefined,
    };
  }
  function stepData(name, r) {
    if (!r || !NAMES.has(name)) return undefined;
    if (name === 'citation_graph' || name === 'search_zotero') return { k: 'papers', items: (r.results || []).slice(0, 25).map(paperItem) };
    if (name === 'search_library') return { k: 'papers', lib: true, items: (r.results || []).slice(0, 25).map(paperItem) };
    if (name === 'search_papers') return { k: 'papers', items: (r.results || []).slice(0, 10).map(paperItem) };
    if (name === 'get_paper') return { k: 'papers', items: [paperItem(r)] };
    if (name === 'verify_references') return { k: 'verify', items: (r.results || []).slice(0, 25).map(compactCheck) };
    return undefined;
  }

  // Botón «Guardar en biblioteca» (la lógica está en library.js).
  function saveButton(getPaper) {
    if (!window.BridgeLibrary) return null;
    const b = el('button', 'acad-save', '＋ ' + t('lib.saveCard'));
    b.type = 'button';
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await BridgeLibrary.add(getPaper());
        b.textContent = '✓ ' + t('lib.savedCard');
        b.classList.add('acad-saved');
      } catch (e) {
        b.disabled = false;
        ctx.toast(e.message, 6000);
      }
    });
    return b;
  }

  // Botón «⬇ PDF» (papers.js): descarga a Documentos\BridgeAI\AAAA_MM_DD o Sci-Hub.
  function addPdf(parent, getPaper) {
    const pb = window.BridgePapers?.button(getPaper);
    if (pb) parent.append(pb.button, pb.box);
  }

  function papersList(items, noSave) {
    const list = el('div', 'acad-papers');
    for (const p of items) {
      const row = el('div', 'acad-paper' + (p.r ? ' acad-bad' : ''));
      row.appendChild(link(p.u, p.t || '—', 'acad-ptitle'));
      const meta = el('div', 'acad-pmeta');
      meta.textContent = [p.a, p.y, p.v].filter(Boolean).join(' · ');
      if (p.c) meta.appendChild(el('span', 'acad-dim', ' · ' + t(p.c === 1 ? 'acad.cites1' : 'acad.cites', { n: p.c })));
      if (p.r) meta.appendChild(el('span', 'acad-badge acad-danger', t('acad.retracted')));
      if (p.oa) meta.appendChild(link(p.oa, t('acad.oa'), 'acad-badge acad-ok'));
      row.appendChild(meta);
      const sb = noSave ? null : saveButton(() => ({ doi: p.d, pmid: p.pm, arxiv_id: p.ax, title: p.t, authors: p.a, year: p.y, venue: p.v, url: p.u, oa_pdf: p.oa }));
      if (sb) row.appendChild(sb);
      addPdf(row, () => ({ doi: p.d, title: p.t, authors: p.a, year: p.y, oa_pdf: p.oa }));
      list.appendChild(row);
    }
    return list;
  }

  function verifyTable(items) {
    const table = el('table', 'acad-table');
    const head = el('tr');
    head.append(el('th', '', t('acad.colStatus')), el('th', '', t('acad.colRef')), el('th', '', t('acad.colMatch')));
    table.appendChild(head);
    for (const it of items) {
      const tr = el('tr', 'acad-st-' + it.s);
      const st = el('td', 'acad-st');
      st.textContent = `${STATUS_ICON[it.s] || '❔'} ${t('acad.st.' + it.s)}`;
      const ref = el('td', '', clip(it.ref, 160));
      const m = el('td');
      if (it.t) {
        m.appendChild(link(it.d ? 'https://doi.org/' + it.d : '', clip(it.t, 140), 'acad-ptitle'));
        const sub = [it.a, it.y].filter(Boolean).join(' · ');
        if (sub) m.appendChild(el('div', 'acad-dim', sub));
        if (it.s !== 'not_found' && it.s !== 'error') {
          const sb = saveButton(() => ({ doi: it.d, title: it.t, authors: it.a, year: it.y }));
          if (sb) m.appendChild(sb);
          addPdf(m, () => ({ doi: it.d, title: it.t, authors: it.a, year: it.y }));
        }
      }
      for (const d of it.diff || []) m.appendChild(el('div', 'acad-diff', d));
      for (const n of it.notes || []) m.appendChild(el('div', 'acad-dim', n));
      tr.append(st, ref, m);
      table.appendChild(tr);
    }
    const wrap = el('div', 'acad-table-wrap');
    wrap.appendChild(table);
    return wrap;
  }

  function stepExtra(step) {
    if (!NAMES.has(step.name) || step.status !== 'ok' || !step.data?.items?.length) return null;
    if (step.data.k === 'papers') return papersList(step.data.items, step.data.lib);
    if (step.data.k === 'verify') return verifyTable(step.data.items);
    return null;
  }

  // ---------- Comprobación automática ----------
  const DOI_G = /\b10\.\d{4,9}\/[^\s"<>\]]+/gi;
  function cleanDoi(d) {
    d = String(d || '');
    for (;;) {
      const last = d.slice(-1);
      if (/[.,;:'"\]}>*_]/.test(last)) { d = d.slice(0, -1); continue; }
      if (last === ')' && (d.match(/\(/g) || []).length < (d.match(/\)/g) || []).length) { d = d.slice(0, -1); continue; }
      return d.toLowerCase();
    }
  }
  function plainLine(line) {
    return line
      .replace(/^\s{0,6}(?:[-*+]|\d{1,3}[.)]|\[\d{1,3}\])\s+/, '')
      .replace(/\[([^\]]*)\]\((https?:[^)\s]+(?:\([^)\s]*\))*[^)\s]*)\)/g, '$1 $2')
      .replace(/[*_`]{1,3}/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  // Parece una referencia bibliográfica: año, autores con iniciales o "et al." y varias partes.
  const YEAR = /\b(19|20)\d{2}\b/;
  const AUTHOR = /(\bet al\b|^[A-ZÁÉÍÓÚÑ][\p{L}'’-]+,?\s(?:[A-Z]\.?\s?-?){1,3}[,.]|^(?:[A-ZÁÉÍÓÚÑ][\p{L}'’-]+\s){1,3}[A-Z]{1,3}[,.]|^[A-ZÁÉÍÓÚÑ][\p{L}'’-]+,\s[A-Z][\p{L}.]*[,.\s])/u;
  // Las citas dentro del texto, como «(LeCun et al., 2015)», no son referencias: se quitan antes de mirar.
  // El año de APA «(2015).» no lleva letras y se conserva.
  const INTEXT = /\([^()]*\p{L}[^()]*\b(?:19|20)\d{2}[a-z]?\)/gu;
  function looksLikeRef(s) {
    s = s.replace(INTEXT, ' ').trim();
    return s.length >= 40 && s.length <= 700 && YEAR.test(s) && AUTHOR.test(s) && (s.match(/[.]/g) || []).length >= 2;
  }

  function extractRefs(text) {
    const src = String(text || '').replace(/```[\s\S]*?```/g, '\n').replace(/~~~[\s\S]*?~~~/g, '\n').replace(/`[^`\n]*`/g, ' ');
    const out = [];
    const seen = new Set();
    const add = (ref, doi) => {
      const key = doi || ref.toLowerCase();
      if (seen.has(key) || out.length >= MAX_AUTO_REFS) return;
      seen.add(key);
      out.push({ ref, doi });
    };
    for (const raw of src.split('\n')) {
      const line = plainLine(raw);
      if (!line) continue;
      const dois = [...line.matchAll(DOI_G)].map((m) => cleanDoi(m[0]));
      if (dois.length === 1 && looksLikeRef(line)) add(line, dois[0]);
      else if (dois.length) dois.forEach((d) => add(d, d));
      else if (looksLikeRef(line)) add(line, undefined);
    }
    return out;
  }

  function compactCheck(r) {
    return {
      s: r.status,
      ref: clip(r.reference, 300),
      d: r.match?.doi || r.doi || undefined,
      t: r.match ? clip(r.match.title, 200) : undefined,
      a: r.match ? clip(r.match.authors, 80) : undefined,
      y: r.match?.year,
      diff: r.differences?.length ? r.differences.map((x) => clip(x, 200)) : undefined,
      notes: r.notes?.length ? r.notes.map((x) => clip(x, 200)) : undefined,
    };
  }

  async function verify(refs) {
    const res = await fetch('/bridge/tool', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ctx.token(), 'X-BridgeAI-Lang': BridgeI18n.lang },
      body: JSON.stringify({ name: 'verify_references', args: { references: refs }, mode: 'run' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t('err.http', { n: res.status }));
    return data.result;
  }

  // Se llama al terminar cada respuesta (ya guardada). No bloquea.
  // opts: { index, convId, webEnabled }
  async function afterReply(reply, opts = {}) {
    if (!reply || reply.isError || !reply.content || !autoCheck || !active(opts.webEnabled)) return;
    const found = extractRefs(reply.content);
    if (!found.length) return;
    const H = window.BridgeHost;
    const repaint = () => { if (H && !H.state.busy && H.state.messages.includes(reply)) H.renderAll(); };
    reply.refcheckPending = true;
    repaint();
    try {
      const r = await verify(found.map((f) => f.ref));
      reply.refcheck = {
        at: new Date().toISOString(),
        items: (r.results || []).map((x, i) => ({ ...compactCheck(x), src: found[i]?.ref, doiIn: found[i]?.doi })),
      };
    } catch (err) {
      reply.refcheck = { at: new Date().toISOString(), error: clip(err.message, 200), items: [] };
    } finally {
      delete reply.refcheckPending;
    }
    if (opts.convId != null && opts.index != null) {
      const all = readStore();
      (all[opts.convId] ||= {})[opts.index] = reply.refcheck;
      writeStore(all);
    }
    repaint();
  }

  // ---------- Persistencia (local, como los pasos de herramientas) ----------
  function readStore() { try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); } catch { return {}; } }
  function writeStore(all) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(all)); }
    catch {
      // Lleno: se descartan las conversaciones más antiguas.
      const keys = Object.keys(all);
      for (const k of keys.slice(0, Math.ceil(keys.length / 2))) delete all[k];
      try { localStorage.setItem(STORE_KEY, JSON.stringify(all)); } catch { /* no es crítico */ }
    }
  }
  function saveChecks(convId, messages) {
    if (convId == null) return;
    const all = readStore();
    const mine = {};
    messages.forEach((m, i) => { if (m.refcheck) mine[i] = m.refcheck; });
    if (Object.keys(mine).length) all[convId] = mine; else delete all[convId];
    writeStore(all);
  }
  function restoreChecks(convId, messages) {
    const mine = readStore()[convId];
    if (!mine) return;
    for (const [i, rc] of Object.entries(mine)) if (messages[i]?.role === 'assistant') messages[i].refcheck = rc;
  }

  // Nota para el modelo en turnos posteriores (qué referencias fallaron).
  function apiNote(m) {
    const items = m?.refcheck?.items;
    if (!items?.length) return '';
    const list = items.map((it) => `${STATUS_ICON[it.s] || ''} ${t('acad.st.' + it.s)}: ${clip(it.d || it.ref, 90)}${it.diff?.length ? ' (' + it.diff.join('; ') + ')' : ''}`).join('; ');
    return '\n\n' + t('note.refcheck', { list: clip(list, 2500) });
  }

  // ---------- Distintivos en el mensaje ----------
  function badge(it) {
    const b = el('span', 'acad-mark acad-st-' + it.s, STATUS_ICON[it.s] || '❔');
    const tip = [t('acad.st.' + it.s), it.t && (it.y ? `${it.t} (${it.y})` : it.t), ...(it.diff || []), ...(it.notes || [])].filter(Boolean).join('\n');
    b.title = tip;
    b.setAttribute('aria-label', t('acad.st.' + it.s));
    b.tabIndex = 0;
    return b;
  }

  function textNodes(root) {
    const out = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement.closest('pre, code, .acad-mark, .artifact-card') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    while (w.nextNode()) out.push(w.currentNode);
    return out;
  }

  // Inserta el distintivo justo después de `needle` (dentro de un enlace: tras el enlace).
  function placeAfter(body, needle) {
    if (!needle) return null;
    const lower = needle.toLowerCase();
    for (const node of textNodes(body)) {
      const i = node.data.toLowerCase().indexOf(lower);
      if (i === -1) continue;
      const a = node.parentElement.closest('a');
      if (a) return (b) => a.after(b);
      const end = i + needle.length;
      return (b) => { const rest = node.splitText(end); rest.before(b); };
    }
    return null;
  }

  function decorate(msgEl, m) {
    if (!m || m.role !== 'assistant' || m.streaming) return;
    const body = msgEl.querySelector(':scope > .body');
    markNoSource(body);
    if (m.refcheckPending) {
      msgEl.appendChild(el('div', 'acad-refline acad-dim', t('acad.checking')));
      return;
    }
    const rc = m.refcheck;
    if (!rc) return;
    if (rc.error) { msgEl.appendChild(el('div', 'acad-refline acad-dim', t('acad.checkFailed', { msg: rc.error }))); return; }
    if (!rc.items?.length) return;
    if (body) {
      for (const it of rc.items) {
        let put = null;
        if (it.doiIn) put = placeAfter(body, it.doiIn);
        if (!put && it.src) {
          const tail = it.src.slice(-30).trim();
          put = placeAfter(body, tail);
          if (!put) {
            const head = it.src.slice(0, 30).trim();
            const at = placeAfter(body, head);
            if (at) {
              const node = textNodes(body).find((n) => n.data.toLowerCase().includes(head.toLowerCase()));
              const block = node?.parentElement.closest('li, p, td, blockquote, h1, h2, h3, h4, h5, h6');
              if (block) put = (b) => block.appendChild(b);
            }
          }
        }
        if (put) put(badge(it));
      }
    }
    // Resumen al final, desplegable con el detalle.
    const sum = {};
    for (const it of rc.items) sum[it.s] = (sum[it.s] || 0) + 1;
    const d = el('details', 'acad-refline');
    const s = el('summary');
    s.append(el('span', 'acad-dim', t('acad.summary') + ' '), document.createTextNode(counts(sum)));
    d.appendChild(s);
    d.appendChild(verifyTable(rc.items));
    msgEl.appendChild(d);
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

  let server = { email: '', has_openalex_key: false, sources: [] };
  function buildSettings() {
    const root = $('academic-settings');
    if (!root) return;
    root.innerHTML = '';
    root.appendChild(el('h2', 'sec', t('acad.title')));
    root.appendChild(switchRow(enabled, t('acad.toggle'), (on) => { enabled = on; localStorage.setItem(ON_KEY, on ? '1' : '0'); }));
    root.appendChild(el('p', 'muted', t('acad.hint')));
    root.appendChild(switchRow(autoCheck, t('acad.autoToggle'), (on) => { autoCheck = on; localStorage.setItem(AUTO_KEY, on ? '1' : '0'); }));
    root.appendChild(el('p', 'muted', t('acad.autoHint')));

    const email = el('input');
    email.type = 'email';
    email.id = 'acad-email';
    email.placeholder = t('acad.emailPh');
    email.value = server.email || '';
    email.autocomplete = 'off';
    const lab1 = el('label', 'acad-field');
    lab1.append(el('span', '', t('acad.email')), email);
    root.append(lab1, el('p', 'muted', t('acad.emailHint')));

    const key = el('input');
    key.type = 'password';
    key.id = 'acad-key';
    key.autocomplete = 'off';
    key.placeholder = server.has_openalex_key ? t('acad.keySet') : t('acad.keyPh');
    const lab2 = el('label', 'acad-field');
    lab2.append(el('span', '', t('acad.key')), key);
    root.append(lab2, el('p', 'muted', t('acad.keyHint')));

    const sel = el('select');
    sel.id = 'acad-style';
    for (const [k, v] of Object.entries(STYLES)) {
      const o = el('option', '', v);
      o.value = k;
      sel.appendChild(o);
    }
    sel.value = style();
    sel.addEventListener('change', () => {
      localStorage.setItem(STYLE_KEY, sel.value);
      call('/bridge/academic', 'PUT', { citation_style: sel.value }).catch(() => {});
    });
    const labS = el('label', 'acad-field');
    labS.append(el('span', '', t('acad.styleLabel')), sel);
    root.append(labS, el('p', 'muted', t('acad.styleHint')));

    const err = el('div', 'error-text');
    const row = el('div', 'fx-actions');
    if (server.has_openalex_key) {
      const rm = el('button', 'btn ghost', t('acad.removeKey'));
      rm.type = 'button';
      rm.addEventListener('click', () => save({ openalex_key: '' }));
      row.appendChild(rm);
    }
    const saveBtn = el('button', 'btn ghost', t('acad.saveSources'));
    saveBtn.type = 'button';
    saveBtn.addEventListener('click', () => {
      const body = { email: email.value.trim() };
      if (key.value.trim()) body.openalex_key = key.value.trim();
      save(body);
    });
    row.appendChild(saveBtn);
    root.append(row, err);

    async function save(body) {
      saveBtn.disabled = true;
      try {
        server = await call('/bridge/academic', 'PUT', body);
        err.textContent = '';
        ctx.toast(t('acad.saved'));
        buildSettings();
      } catch (e) {
        err.textContent = e.message;
      } finally {
        saveBtn.disabled = false;
      }
    }
  }

  // El botón Guardar general de Ajustes también guarda el email y la clave si han cambiado.
  $('settings-save')?.addEventListener('click', () => {
    const email = $('acad-email'), key = $('acad-key');
    if (!email || ctx.token() == null) return;
    const body = {};
    if (email.value.trim() !== (server.email || '')) body.email = email.value.trim();
    if (key?.value.trim()) body.openalex_key = key.value.trim();
    if (Object.keys(body).length) call('/bridge/academic', 'PUT', body).then((v) => { server = v; }).catch((e) => ctx.toast(e.message, 6000));
  });

  async function onSettingsOpen() {
    buildSettings();
    try {
      server = await call('/bridge/academic');
      if (STYLES[server.citation_style] && !localStorage.getItem(STYLE_KEY)) localStorage.setItem(STYLE_KEY, server.citation_style);
      buildSettings();
    } catch { /* sin sesión */ }
  }

  document.addEventListener('bridgeai:lang', () => {
    if ($('academic-settings')?.childElementCount) buildSettings();
  });

  function init(opts) { Object.assign(ctx, opts || {}); window.BridgeLibrary?.init?.(ctx); window.BridgePapers?.init?.(ctx); }

  if (window.BridgeTools) {
    for (const n of NAMES) {
      BridgeTools.ALL_NAMES.add(n);
      // Usan internet: el interruptor de Internet también las bloquea.
      if (!LOCAL_NAMES.has(n)) BridgeTools.WEB_NAMES.add(n);
    }
  }

  window.BridgeAcademic = {
    init, defs, systemNote, handles, describe, summarize, stepData, stepExtra,
    afterReply, decorate, apiNote, saveChecks, restoreChecks, onSettingsOpen, extractRefs,
  };
})();
