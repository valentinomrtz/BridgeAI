// Herramientas que el modelo puede pedir (formato OpenAI "tools"), la vista
// previa de cambios (diff) y las tarjetas que se muestran en el chat.
(function () {
  'use strict';

  const fn = (name, description, properties, required = []) => ({
    type: 'function',
    function: { name, description, parameters: { type: 'object', properties, required } },
  });
  const str = (description) => ({ type: 'string', description });

  const DEFS = [
    fn('list_allowed_folders', 'Devuelve las carpetas a las que el usuario te ha dado acceso. Úsala si no sabes dónde buscar.', {}),
    fn('list_directory', 'Lista el contenido de una carpeta.', {
      path: str('Ruta absoluta de la carpeta.'),
      recursive: { type: 'boolean', description: 'Incluir subcarpetas (por defecto false).' },
      max_depth: { type: 'integer', description: 'Profundidad máxima si recursive=true (1-6, por defecto 3).' },
    }, ['path']),
    fn('read_file', 'Lee un archivo de texto (.md, .txt, .csv, .json, código…) o el texto de un PDF. Texto: como mucho 2000 líneas por llamada (usa start_line para seguir). PDF: como mucho 40 páginas por llamada (usa start_page para seguir); los PDF escaneados (solo imágenes) no tienen texto legible.', {
      path: str('Ruta absoluta del archivo.'),
      start_line: { type: 'integer', description: 'Archivos de texto: primera línea a leer (empieza en 1).' },
      max_lines: { type: 'integer', description: 'Archivos de texto: número máximo de líneas (máx. 2000).' },
      start_page: { type: 'integer', description: 'PDF: primera página a leer (empieza en 1).' },
      max_pages: { type: 'integer', description: 'PDF: número máximo de páginas (máx. 40).' },
    }, ['path']),
    fn('search_files', 'Busca archivos por nombre (admite * y ?) y/o por texto contenido, dentro de una carpeta y sus subcarpetas.', {
      path: str('Carpeta donde buscar (ruta absoluta).'),
      name_pattern: str('Parte del nombre o patrón, por ejemplo "*.md" o "informe".'),
      content: str('Texto a buscar dentro de los archivos (sin distinguir mayúsculas).'),
    }, ['path']),
    fn('write_file', 'Crea un archivo de texto o lo sobrescribe entero. Para cambios pequeños en un archivo existente usa edit_file. El usuario debe aprobarlo.', {
      path: str('Ruta absoluta del archivo.'),
      content: str('Contenido completo del archivo.'),
    }, ['path', 'content']),
    fn('edit_file', 'Sustituye un fragmento exacto de un archivo de texto por otro. Lee antes el archivo para copiar old_text tal cual. El usuario debe aprobarlo.', {
      path: str('Ruta absoluta del archivo.'),
      old_text: str('Texto exacto que hay ahora (debe aparecer una sola vez salvo replace_all).'),
      new_text: str('Texto nuevo.'),
      replace_all: { type: 'boolean', description: 'Sustituir todas las apariciones.' },
    }, ['path', 'old_text', 'new_text']),
    fn('create_folder', 'Crea una carpeta. El usuario debe aprobarlo.', { path: str('Ruta absoluta de la carpeta nueva.') }, ['path']),
    fn('move_path', 'Mueve o renombra un archivo o carpeta. El usuario debe aprobarlo.', {
      from: str('Ruta absoluta actual.'),
      to: str('Ruta absoluta nueva.'),
    }, ['from', 'to']),
    fn('delete_path', 'Envía un archivo o carpeta a la Papelera de reciclaje. El usuario debe aprobarlo.', { path: str('Ruta absoluta.') }, ['path']),
  ];

  const MUTATING = new Set(['write_file', 'edit_file', 'create_folder', 'move_path', 'delete_path']);

  const LABELS = {
    list_allowed_folders: 'Consultar carpetas permitidas',
    list_directory: 'Listar carpeta',
    read_file: 'Leer archivo',
    search_files: 'Buscar archivos',
    write_file: 'Escribir archivo',
    edit_file: 'Editar archivo',
    create_folder: 'Crear carpeta',
    move_path: 'Mover / renombrar',
    delete_path: 'Enviar a la Papelera',
  };

  function systemNote(folders) {
    if (!folders.length) {
      return 'No tienes acceso a archivos del usuario. Si te pide leer o modificar archivos, explícale que debe autorizar una carpeta en "Instrucciones y ajustes" (abajo a la izquierda).';
    }
    return [
      'Puedes trabajar con archivos del ordenador del usuario (Windows) mediante herramientas.',
      'Carpetas autorizadas (puedes usar todo lo que haya dentro, a cualquier profundidad):',
      ...folders.map((f) => '- ' + f),
      'Reglas:',
      '- Usa siempre rutas absolutas dentro de esas carpetas.',
      '- Si el usuario nombra un archivo sin ruta, búscalo con search_files o list_directory antes de suponer.',
      '- Lee un archivo antes de modificarlo. Para cambios puntuales usa edit_file; write_file solo para archivos nuevos o reescrituras completas.',
      '- Crear, modificar, mover y borrar requieren la aprobación del usuario. Si rechaza un cambio, no lo repitas: pregunta qué prefiere.',
      '- Al terminar, resume en pocas líneas qué has hecho.',
    ].join('\n');
  }

  function shortPath(p) {
    if (!p) return '';
    const parts = String(p).split(/[\\/]/).filter(Boolean);
    return parts.length > 3 ? '…\\' + parts.slice(-3).join('\\') : String(p);
  }

  function describe(name, args = {}) {
    const a = args || {};
    switch (name) {
      case 'move_path': return `${shortPath(a.from)} → ${shortPath(a.to)}`;
      case 'search_files': return [a.name_pattern && `nombre "${a.name_pattern}"`, a.content && `texto "${a.content}"`].filter(Boolean).join(', ') + (a.path ? ` en ${shortPath(a.path)}` : '');
      case 'list_allowed_folders': return '';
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
      if (keep[k]) { if (skipped) { out.push(['…', `${skipped} líneas sin cambios`]); skipped = 0; } out.push(o); }
      else skipped++;
    });
    if (skipped) out.push(['…', `${skipped} líneas sin cambios`]);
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
    const stats = el('div', 'diff-stats', isNew ? `Archivo nuevo · ${d.added} líneas` : `+${d.added}  −${d.removed}`);
    wrap.appendChild(stats);
    const pre = el('pre', 'diff-body');
    for (const [op, text] of (isNew ? d.lines.filter((l) => l[0] !== '-') : d.lines)) {
      const line = el('div', 'dl ' + (op === '+' ? 'add' : op === '-' ? 'del' : op === '…' ? 'gap' : 'ctx'));
      line.textContent = (op === '…' ? '   ' : op + ' ') + text;
      pre.appendChild(line);
    }
    if (d.truncated) pre.appendChild(el('div', 'dl gap', '   (vista previa recortada)'));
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
    sum.append(icon, el('span', 'ts-name', LABELS[step.name] || step.name), el('span', 'ts-arg', describe(step.name, step.args)));
    if (step.status === 'denied') sum.appendChild(el('span', 'ts-badge', 'rechazado'));
    if (step.status === 'error') sum.appendChild(el('span', 'ts-badge err', 'error'));
    box.appendChild(sum);

    const detail = el('div', 'ts-detail');
    if (step.status === 'pending' && step.preview) {
      const p = step.preview;
      detail.appendChild(el('div', 'ts-action', p.action + ': ' + p.path + (p.to ? '  →  ' + p.to : '')));
      const diff = renderDiff(p);
      if (diff) detail.appendChild(diff);
      const btns = el('div', 'ts-buttons');
      const allow = el('button', 'btn primary', 'Permitir');
      const deny = el('button', 'btn ghost', 'Rechazar');
      allow.type = deny.type = 'button';
      allow.addEventListener('click', () => onDecision(true));
      deny.addEventListener('click', () => onDecision(false));
      btns.append(deny, allow);
      detail.appendChild(btns);
    } else if (step.error) {
      detail.appendChild(el('div', 'ts-error', step.error));
    } else if (step.summary) {
      detail.appendChild(el('pre', 'ts-result', step.summary));
    }
    if (detail.childNodes.length) box.appendChild(detail);
    return box;
  }

  // Texto corto del resultado, para mostrar (no es lo que recibe el modelo).
  function summarize(name, result) {
    if (!result) return '';
    if (name === 'read_file') return `${result.showing} de ${result.total_pages ?? result.total_lines}${result.note ? '\n' + result.note : ''}\n\n` + String(result.content || '').slice(0, 1500) + (String(result.content || '').length > 1500 ? '\n…' : '');
    if (name === 'list_directory') return (result.entries || []).slice(0, 60).join('\n') + ((result.entries || []).length > 60 ? '\n…' : '');
    if (name === 'search_files') return (result.results || []).slice(0, 30).map((r) => r.path + (r.matches ? '\n    ' + r.matches.join('\n    ') : '')).join('\n') || 'Sin resultados';
    if (name === 'list_allowed_folders') return (result.folders || []).join('\n') || 'Ninguna';
    return JSON.stringify(result, null, 2).slice(0, 1500);
  }

  window.BridgeTools = { DEFS, MUTATING, LABELS, systemNote, describe, renderStep, summarize, diffLines };
})();
