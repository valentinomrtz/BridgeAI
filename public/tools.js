// Herramientas que el modelo puede pedir (formato OpenAI "tools"), la vista
// previa de cambios (diff) y las tarjetas que se muestran en el chat.
(function () {
  'use strict';

  const fn = (name, description, properties, required = []) => ({
    type: 'function',
    function: { name, description, parameters: { type: 'object', properties, required } },
  });
  const str = (description) => ({ type: 'string', description });
  const num = (description) => ({ type: 'integer', description });

  // Las definiciones se construyen en el idioma elegido (el modelo las lee).
  function webDefs() {
    return [
      fn('web_search', t('tool.web_search'), {
        query: str(t('arg.web_search.query')),
        max_results: num(t('arg.web_search.max_results')),
        topic: { type: 'string', enum: ['general', 'news'], description: t('arg.web_search.topic') },
      }, ['query']),
      fn('fetch_url', t('tool.fetch_url'), {
        url: str(t('arg.fetch_url.url')),
        start_char: num(t('arg.fetch_url.start_char')),
        max_chars: num(t('arg.fetch_url.max_chars')),
        start_page: num(t('arg.fetch_url.start_page')),
        max_pages: num(t('arg.fetch_url.max_pages')),
      }, ['url']),
    ];
  }
  const WEB_NAMES = new Set(['web_search', 'fetch_url']);

  function fileDefs() {
    return [
      fn('list_allowed_folders', t('tool.list_allowed_folders'), {}),
      fn('list_directory', t('tool.list_directory'), {
        path: str(t('arg.list_directory.path')),
        recursive: { type: 'boolean', description: t('arg.list_directory.recursive') },
        max_depth: num(t('arg.list_directory.max_depth')),
      }, ['path']),
      fn('read_file', t('tool.read_file'), {
        path: str(t('arg.file.path')),
        start_line: num(t('arg.read_file.start_line')),
        max_lines: num(t('arg.read_file.max_lines')),
        start_page: num(t('arg.read_file.start_page')),
        max_pages: num(t('arg.read_file.max_pages')),
      }, ['path']),
      fn('search_files', t('tool.search_files'), {
        path: str(t('arg.search_files.path')),
        name_pattern: str(t('arg.search_files.name_pattern')),
        content: str(t('arg.search_files.content')),
      }, ['path']),
      fn('write_file', t('tool.write_file'), {
        path: str(t('arg.file.path')),
        content: str(t('arg.write_file.content')),
      }, ['path', 'content']),
      fn('edit_file', t('tool.edit_file'), {
        path: str(t('arg.file.path')),
        old_text: str(t('arg.edit_file.old_text')),
        new_text: str(t('arg.edit_file.new_text')),
        replace_all: { type: 'boolean', description: t('arg.edit_file.replace_all') },
      }, ['path', 'old_text', 'new_text']),
      fn('create_folder', t('tool.create_folder'), { path: str(t('arg.create_folder.path')) }, ['path']),
      fn('move_path', t('tool.move_path'), {
        from: str(t('arg.move_path.from')),
        to: str(t('arg.move_path.to')),
      }, ['from', 'to']),
      fn('delete_path', t('tool.delete_path'), { path: str(t('arg.delete_path.path')) }, ['path']),
      fn('verify_quote', t('tool.verify_quote'), {
        quote: str(t('arg.verify_quote.quote')),
        source: str(t('arg.verify_quote.source')),
      }, ['quote', 'source']),
    ];
  }
  const FILE_NAMES = ['list_allowed_folders', 'list_directory', 'read_file', 'search_files', 'write_file', 'edit_file', 'create_folder', 'move_path', 'delete_path', 'verify_quote'];

  const MUTATING = new Set(['write_file', 'edit_file', 'create_folder', 'move_path', 'delete_path']);

  // Nombre legible de una herramienta (en el idioma de la interfaz).
  function label(name) {
    return BridgeI18n.has('label.' + name) ? t('label.' + name) : name;
  }

  function todayText() {
    const d = new Date();
    const loc = BridgeI18n.locale;
    return d.toLocaleDateString(loc, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }) +
      ', ' + d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' }) +
      ' (' + Intl.DateTimeFormat().resolvedOptions().timeZone + ')';
  }

  function webNote(enabled) {
    if (!enabled) return t('note.webOff');
    return [t('note.web1'), t('note.web2'), t('note.web3'), t('note.web4'), t('note.web5'), t('note.web6')].join('\n');
  }

  function systemNote(folders, webEnabled = true) {
    const parts = [t('note.now', { date: todayText() }), t('note.lang', { lang: t('lang.name') }), webNote(webEnabled)];
    const dn = window.BridgeDeliver?.systemNote?.(); if (dn) parts.push(dn);
    if (!folders.length) {
      parts.push(t('note.noFiles'));
      return parts.join('\n\n');
    }
    return parts.join('\n\n') + '\n\n' + [
      t('note.files1'),
      t('note.files2'),
      ...folders.map((f) => '- ' + f),
      t('note.files3'),
      t('note.files4'),
      t('note.files5'),
      t('note.files6'),
      t('note.files7'),
      t('note.files8'),
    ].join('\n');
  }

  function shortPath(p) {
    if (!p) return '';
    const parts = String(p).split(/[\\/]/).filter(Boolean);
    return parts.length > 3 ? '…\\' + parts.slice(-3).join('\\') : String(p);
  }

  function describe(name, args = {}) {
    const a = args || {};
    const ext = window.BridgeFeatures?.describe(name, a) ?? window.BridgeAcademic?.describe(name, a) ?? window.BridgeDocs?.describe(name, a);
    if (ext != null) return ext;
    switch (name) {
      case 'move_path': return `${shortPath(a.from)} → ${shortPath(a.to)}`;
      case 'search_files': return [a.name_pattern && t('step.byName', { v: a.name_pattern }), a.content && t('step.byText', { v: a.content })].filter(Boolean).join(', ') + (a.path ? t('step.inPath', { p: shortPath(a.path) }) : '');
      case 'list_allowed_folders': return '';
      case 'web_search': return a.query ? `"${a.query}"` : '';
      case 'fetch_url': {
        try { const u = new URL(a.url); return u.hostname.replace(/^www\./, '') + (u.pathname.length > 1 ? u.pathname.slice(0, 50) : ''); }
        catch { return String(a.url || ''); }
      }
      default: return shortPath(a.path);
    }
  }

  // ---------- Diff por líneas (LCS) ----------
  function diffLines(beforeText, afterText) {
    const a = (beforeText ?? '').split(/\r?\n/);
    const b = (afterText ?? '').split(/\r?\n/);
    // Recortar prefijo y sufijo comunes para que el LCS sea pequeño.
    let pre = 0;
    while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
    let suf = 0;
    while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
    const A = a.slice(pre, a.length - suf), B = b.slice(pre, b.length - suf);
    const ops = [];
    for (let i = 0; i < pre; i++) ops.push([' ', a[i], i + 1]);
    if (A.length * B.length > 4_000_000) {
      A.forEach((l) => ops.push(['-', l]));
      B.forEach((l) => ops.push(['+', l]));
    } else {
      const n = A.length, m = B.length;
      const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      let i = 0, j = 0;
      while (i < n && j < m) {
        if (A[i] === B[j]) { ops.push([' ', A[i]]); i++; j++; }
        else if (dp[i + 1][j] >= dp[i][j + 1]) ops.push(['-', A[i++]]);
        else ops.push(['+', B[j++]]);
      }
      while (i < n) ops.push(['-', A[i++]]);
      while (j < m) ops.push(['+', B[j++]]);
    }
    for (let i = a.length - suf; i < a.length; i++) ops.push([' ', a[i]]);
    // Dejar solo 3 líneas de contexto alrededor de cada cambio.
    const keep = new Array(ops.length).fill(false);
    ops.forEach((o, k) => { if (o[0] !== ' ') for (let d = -3; d <= 3; d++) if (ops[k + d]) keep[k + d] = true; });
    const out = [];
    let skipped = 0;
    ops.forEach((o, k) => {
      if (keep[k]) { if (skipped) { out.push(['…', t('diff.unchanged', { n: skipped })]); skipped = 0; } out.push(o); }
      else skipped++;
    });
    if (skipped) out.push(['…', t('diff.unchanged', { n: skipped })]);
    const added = ops.filter((o) => o[0] === '+').length, removed = ops.filter((o) => o[0] === '-').length;
    return { lines: out.slice(0, 1500), added, removed, truncated: out.length > 1500 };
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function renderDiff(preview) {
    const wrap = el('div', 'diff');
    if (preview.before === undefined && preview.after === undefined) return null;
    const isNew = preview.before === null;
    const d = diffLines(isNew ? '' : preview.before, preview.after);
    const stats = el('div', 'diff-stats', isNew ? t('diff.newFile', { n: d.added }) : `+${d.added}  −${d.removed}`);
    wrap.appendChild(stats);
    const pre = el('pre', 'diff-body');
    for (const [op, text] of (isNew ? d.lines.filter((l) => l[0] !== '-') : d.lines)) {
      const line = el('div', 'dl ' + (op === '+' ? 'add' : op === '-' ? 'del' : op === '…' ? 'gap' : 'ctx'));
      line.textContent = (op === '…' ? '   ' : op + ' ') + text;
      pre.appendChild(line);
    }
    if (d.truncated) pre.appendChild(el('div', 'dl gap', '   ' + t('diff.truncated')));
    wrap.appendChild(pre);
    return wrap;
  }

  const ICONS = {
    running: '<span class="spin"></span>',
    ok: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5L20 7"/></svg>',
    error: '<svg viewBox="0 0 24 24"><path d="M12 8v5M12 16.5v.5"/><circle cx="12" cy="12" r="9"/></svg>',
    denied: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    pending: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  };

  // Una fila por herramienta usada; las que esperan permiso se muestran abiertas
  // con la vista previa y los botones.
  function renderStep(step, onDecision) {
    const box = el('details', 'tool-step ' + step.status);
    if (step.status === 'pending') box.open = true;
    const sum = el('summary');
    const icon = el('span', 'ts-icon');
    icon.innerHTML = ICONS[step.status] || ICONS.ok;
    sum.append(icon, el('span', 'ts-name', label(step.name)), el('span', 'ts-arg', describe(step.name, step.args)));
    if (step.status === 'denied') sum.appendChild(el('span', 'ts-badge', t('step.denied')));
    if (step.status === 'error') sum.appendChild(el('span', 'ts-badge err', t('step.error')));
    box.appendChild(sum);

    const detail = el('div', 'ts-detail');
    if (step.status === 'pending' && step.preview) {
      const p = step.preview;
      detail.appendChild(el('div', 'ts-action', p.action + ': ' + p.path + (p.to ? '  →  ' + p.to : '')));
      const diff = renderDiff(p);
      if (diff) detail.appendChild(diff);
      const btns = el('div', 'ts-buttons');
      const allow = el('button', 'btn primary', t('step.allow'));
      const deny = el('button', 'btn ghost', t('step.deny'));
      allow.type = deny.type = 'button';
      allow.addEventListener('click', () => onDecision(true));
      deny.addEventListener('click', () => onDecision(false));
      btns.append(deny, allow);
      detail.appendChild(btns);
    } else if (step.error) {
      detail.appendChild(el('div', 'ts-error', step.error));
    } else if (step.sources?.length) {
      const list = el('div', 'ts-sources');
      for (const s of step.sources) {
        const a = el('a', 'ts-source');
        a.href = s.url; a.target = '_blank'; a.rel = 'noopener';
        a.append(el('span', 'ts-source-title', s.title || s.url), el('span', 'ts-source-url', s.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 80)));
        list.appendChild(a);
      }
      detail.appendChild(list);
    } else if (step.summary) {
      detail.appendChild(el('pre', 'ts-result', step.summary));
    }
    const extra = window.BridgeFeatures?.stepExtra(step) || window.BridgeAcademic?.stepExtra(step);
    if (extra) detail.prepend(extra);
    if (detail.childNodes.length) box.appendChild(detail);
    return box;
  }

  // Texto corto del resultado, para mostrar (no es lo que recibe el modelo).
  function summarize(name, result) {
    if (!result) return '';
    const ext = window.BridgeFeatures?.summarize(name, result) ?? window.BridgeAcademic?.summarize(name, result) ?? window.BridgeDocs?.summarize(name, result);
    if (ext != null) return ext;
    if (name === 'read_file') return `${result.showing} ${t('step.of')} ${result.total_pages ?? result.total_lines}${result.note ? '\n' + result.note : ''}\n\n` + String(result.content || '').slice(0, 1500) + (String(result.content || '').length > 1500 ? '\n…' : '');
    if (name === 'list_directory') return (result.entries || []).slice(0, 60).join('\n') + ((result.entries || []).length > 60 ? '\n…' : '');
    if (name === 'search_files') return (result.results || []).slice(0, 30).map((r) => r.path + (r.matches ? '\n    ' + r.matches.join('\n    ') : '')).join('\n') || t('step.noResults');
    if (name === 'list_allowed_folders') return (result.folders || []).join('\n') || t('step.none');
    if (name === 'fetch_url') return `${result.title ? result.title + '\n' : ''}${result.url}\n${result.showing || ''} ${t('step.of')} ${result.total_chars ?? result.total_pages}${result.note ? '\n' + result.note : ''}\n\n` + String(result.content || '').slice(0, 1200) + (String(result.content || '').length > 1200 ? '\n…' : '');
    if (name === 'web_search') return (result.results || []).map((r) => `${r.title}\n${r.url}`).join('\n\n') || t('step.noResults');
    return JSON.stringify(result, null, 2).slice(0, 1500);
  }

  const ALL_NAMES = new Set([...WEB_NAMES, ...FILE_NAMES]);

  // Las herramientas que se ofrecen al modelo según lo que esté activado.
  function defsFor({ files, web }) {
    return [...(web ? webDefs() : []), ...(files ? fileDefs() : [])];
  }

  window.BridgeTools = { WEB_NAMES, ALL_NAMES, defsFor, MUTATING, label, systemNote, describe, renderStep, summarize, diffLines };
})();
