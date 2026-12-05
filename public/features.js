// Funciones "tipo Claude" de BridgeAI: habilidades (skills), memoria, estilos
// de respuesta y ejecución de código (run_javascript en un Web Worker aislado).
// app.js llama a BridgeFeatures.init(), defs(), systemNote(), handles()/run()
// y onSettingsOpen(); tools.js usa describe(), summarize() y stepExtra().
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const STYLE_KEY = 'bridgeai.style';
  const STYLE_CUSTOM_KEY = 'bridgeai.styleCustom';
  const CODE_KEY = 'bridgeai.codeExec';
  const CODE_TIMEOUT_MS = 10_000;
  const MEMORY_NOTE_CHARS = 4000;

  const STYLES = [
    { id: 'normal', name: 'Normal', desc: 'Respuestas equilibradas, como siempre', prompt: '' },
    { id: 'conciso', name: 'Conciso', desc: 'Más corto y directo', prompt: 'Estilo de respuesta: conciso. Ve directo al grano: respuestas breves, sin introducciones, repeticiones ni frases de cortesía. Usa listas solo si ahorran espacio. Si el tema es amplio, da lo esencial y ofrece ampliar en una línea.' },
    { id: 'explicativo', name: 'Explicativo', desc: 'Paso a paso, con contexto y ejemplos', prompt: 'Estilo de respuesta: explicativo. Explica como un buen profesor: razona paso a paso, da el contexto y el porqué de las cosas, define los términos técnicos la primera vez, usa ejemplos y analogías, y termina con un breve resumen.' },
    { id: 'formal', name: 'Formal', desc: 'Registro profesional y cuidado', prompt: 'Estilo de respuesta: formal. Usa un registro profesional y cuidado: trato de usted, frases completas y bien construidas, vocabulario preciso, sin coloquialismos, emojis ni humor.' },
    { id: 'personalizado', name: 'Personalizado', desc: 'Tus propias indicaciones de estilo', prompt: '' },
  ];

  const ctx = { token: () => null, toast: () => {} };
  const cache = { skills: [], memory: { enabled: true, memories: [] } };
  let codeEnabled = localStorage.getItem(CODE_KEY) !== '0';
  let styleId = localStorage.getItem(STYLE_KEY) || 'normal';
  if (!STYLES.some((s) => s.id === styleId)) styleId = 'normal';

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const ICON_X = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const ICON_EDIT = '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/></svg>';
  const ICON_COPY = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>';

  async function call(path, method = 'GET', body) {
    const res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ctx.token() },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Error ' + res.status);
    return data;
  }

  async function loadSkills() {
    try { cache.skills = (await call('/bridge/skills')).skills || []; } catch { /* sin sesión todavía */ }
  }
  async function loadMemory() {
    try { cache.memory = await call('/bridge/memory'); } catch { /* sin sesión todavía */ }
  }
  function refresh() { return Promise.all([loadSkills(), loadMemory()]); }

  // ---------- Herramientas ----------
  const fn = (name, description, properties, required = []) => ({
    type: 'function',
    function: { name, description, parameters: { type: 'object', properties, required } },
  });
  const NAMES = new Set(['use_skill', 'memory', 'run_javascript']);

  function enabledSkills() { return cache.skills.filter((s) => s.enabled); }

  function defs() {
    const out = [];
    const skills = enabledSkills();
    if (skills.length) {
      out.push(fn('use_skill', 'Carga las instrucciones completas de una habilidad (guía especializada para un tipo de tarea). Úsala antes de empezar una tarea que encaje con alguna de las habilidades de la lista del sistema.', {
        id: { type: 'string', enum: skills.map((s) => s.id), description: 'Identificador de la habilidad.' },
      }, ['id']));
    }
    if (cache.memory.enabled) {
      out.push(fn('memory', 'Memoria persistente sobre el usuario, compartida entre conversaciones. "view" lista los recuerdos con su id; "add" guarda un dato duradero (preferencias, datos personales no sensibles, proyectos); "remove" borra uno por id. Nunca guardes contraseñas, claves ni datos sensibles.', {
        action: { type: 'string', enum: ['view', 'add', 'remove'], description: 'Qué hacer.' },
        content: { type: 'string', description: 'Para "add": el recuerdo, una frase breve en tercera persona (por ejemplo "Prefiere las respuestas en tablas").' },
        id: { type: 'string', description: 'Para "remove": id del recuerdo (por ejemplo "m1a2b3c").' },
      }, ['action']));
    }
    if (codeEnabled) {
      out.push(fn('run_javascript', 'Ejecuta JavaScript en un entorno aislado (sin internet, sin DOM y sin acceso a archivos; máximo 10 segundos). Úsala para cálculos exactos, análisis de datos, estadísticas, fechas, conversiones o para comprobar código. Escribe los resultados con console.log o devuelve un valor con return; incluye en el código los datos que necesites. Admite await.', {
        code: { type: 'string', description: 'Código JavaScript que se ejecutará.' },
      }, ['code']));
    }
    return out;
  }

  function memoryNote() {
    if (!cache.memory.enabled) return '';
    const items = cache.memory.memories || [];
    const lines = [];
    let size = 0;
    for (let i = 0; i < items.length; i++) {
      const line = `- [${items[i].id}] ${items[i].text}`;
      if (size + line.length > MEMORY_NOTE_CHARS) { lines.push(`- (… y ${items.length - i} recuerdos más; usa memory con action "view" para verlos)`); break; }
      lines.push(line);
      size += line.length + 1;
    }
    return [
      'Memoria: con la herramienta memory recuerdas datos del usuario entre conversaciones.',
      items.length ? 'Lo que sabes del usuario por conversaciones anteriores:\n' + lines.join('\n') : 'Todavía no tienes nada guardado sobre el usuario.',
      'Reglas de la memoria:',
      '- Usa estos recuerdos con naturalidad cuando vengan al caso; no los enumeres sin motivo.',
      '- Guarda (action "add") solo datos duraderos y útiles para futuras conversaciones: preferencias, nombre, idioma, profesión, proyectos, forma de trabajar, o lo que el usuario te pida recordar. Una frase breve en tercera persona por recuerdo.',
      '- Nunca guardes contraseñas, claves, tokens, datos bancarios, de salud u otros datos sensibles, ni detalles pasajeros de esta conversación.',
      '- Si el usuario pide olvidar algo, bórralo con action "remove" y su id. Si un dato cambia, borra el antiguo y guarda el nuevo. No dupliques recuerdos.',
      '- Si te pregunta qué recuerdas de él, díselo.',
    ].join('\n');
  }

  function skillsNote() {
    const skills = enabledSkills();
    if (!skills.length) return '';
    return [
      'Habilidades: tienes guías especializadas que puedes cargar con la herramienta use_skill. Solo ves aquí su nombre y para qué sirven:',
      ...skills.map((s) => `- ${s.id}: ${s.name} — ${s.description}`),
      'Cuando la petición encaje claramente con una habilidad, llama a use_skill con su id ANTES de responder y sigue sus instrucciones. Carga solo las que hagan falta (normalmente una). Las instrucciones cargadas no se conservan de un mensaje a otro: si en un mensaje posterior vuelves a necesitarlas, cárgalas de nuevo. No hace falta que se lo menciones al usuario.',
    ].join('\n');
  }

  function codeNote() {
    if (!codeEnabled) return '';
    return 'Ejecución de código: con run_javascript puedes ejecutar JavaScript aislado (sin internet ni archivos, 10 s como máximo). Úsala para cálculos no triviales, análisis de datos y comprobaciones, en vez de calcular de memoria; no la uses para cosas triviales. El usuario ve el código y la salida.';
  }

  function styleNote() {
    if (styleId === 'personalizado') {
      const custom = (localStorage.getItem(STYLE_CUSTOM_KEY) || '').trim();
      return custom ? 'Estilo de respuesta indicado por el usuario (aplícalo a todas tus respuestas salvo que pida otra cosa):\n' + custom : '';
    }
    return STYLES.find((s) => s.id === styleId)?.prompt || '';
  }

  // El estilo va al final para que tenga más peso.
  function systemNote() {
    return [skillsNote(), memoryNote(), codeNote(), styleNote()].filter(Boolean).join('\n\n');
  }

  // ---------- run_javascript ----------
  function runJavascript(code, signal) {
    return new Promise((resolve, reject) => {
      if (!String(code || '').trim()) return reject(new Error('Falta el código.'));
      let worker;
      try { worker = new Worker('sandbox-worker.js'); }
      catch (err) { return reject(new Error('No se pudo crear el entorno de ejecución: ' + err.message)); }
      let timer = 0;
      const onAbort = () => finish(reject, new DOMException('Detenido', 'AbortError'));
      function finish(cb, value) {
        clearTimeout(timer);
        worker.terminate();
        signal?.removeEventListener('abort', onAbort);
        cb(value);
      }
      timer = setTimeout(() => finish(reject, new Error('Tiempo agotado: el código tardó más de 10 segundos y se ha detenido.')), CODE_TIMEOUT_MS);
      signal?.addEventListener('abort', onAbort, { once: true });
      worker.onmessage = (e) => finish(resolve, e.data || {});
      worker.onerror = (e) => { e.preventDefault?.(); finish(reject, new Error(e.message || 'Error en el entorno de ejecución.')); };
      worker.postMessage({ code: String(code) });
    });
  }

  function handles(name) { return NAMES.has(name); }

  async function run(name, args, signal) {
    if (name === 'run_javascript') {
      if (!codeEnabled) throw new Error('La ejecución de código está desactivada en Ajustes.');
      const r = await runJavascript(args?.code, signal);
      if (!r.ok) throw new Error(r.error + (r.output ? '\n\nSalida antes del error:\n' + r.output : ''));
      const res = { output: r.output || '', ms: r.ms };
      if (r.result !== undefined) res.result = r.result;
      if (!res.output && r.result === undefined) res.note = 'El código no escribió nada. Usa console.log o return para ver resultados.';
      return res;
    }
    const res = await fetch('/bridge/tool', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ctx.token() },
      body: JSON.stringify({ name, args, mode: 'run' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Error ' + res.status);
    if (name === 'memory' && args?.action !== 'view') loadMemory();
    return data.result;
  }

  // ---------- Tarjetas de herramientas ----------
  function describe(name, a) {
    if (name === 'run_javascript') {
      const first = String(a?.code || '').split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('//')) || '';
      return first.length > 60 ? first.slice(0, 59) + '…' : first;
    }
    if (name === 'use_skill') {
      const s = cache.skills.find((x) => x.id === a?.id);
      return s ? s.name : String(a?.id || '');
    }
    if (name === 'memory') {
      const act = { view: 'consultar', add: 'guardar', remove: 'borrar' }[a?.action] || String(a?.action || '');
      const what = a?.action === 'add' ? String(a?.content || a?.text || '') : a?.action === 'remove' ? String(a?.id || '') : '';
      return act + (what ? ': ' + (what.length > 60 ? what.slice(0, 59) + '…' : what) : '');
    }
    return null;
  }

  function summarize(name, r) {
    if (!r) return null;
    if (name === 'run_javascript') {
      return [r.output && r.output.replace(/\n$/, ''), r.result !== undefined && '→ ' + r.result, r.note, `(${r.ms ?? 0} ms)`].filter(Boolean).join('\n');
    }
    if (name === 'use_skill') {
      const t = String(r.instructions || '');
      return `${r.name}\n\n${t.slice(0, 600)}${t.length > 600 ? '\n…' : ''}`;
    }
    if (name === 'memory') {
      if (r.memories) return r.memories.map((m) => `[${m.id}] ${m.text}`).join('\n') || 'La memoria está vacía.';
      if (r.memory) return (r.note ? r.note + '\n' : 'Guardado en la memoria:\n') + r.memory.text;
      if (r.removed) return 'Borrado de la memoria:\n' + r.removed.text;
    }
    return null;
  }

  // Bloque extra en la tarjeta: el código ejecutado.
  function stepExtra(step) {
    if (step.name !== 'run_javascript' || !step.args?.code || step.status === 'pending') return null;
    const wrap = el('div', 'fx-code-wrap');
    wrap.appendChild(el('div', 'fx-code-label', 'Código'));
    const code = String(step.args.code);
    wrap.appendChild(el('pre', 'fx-code', code.length > 6000 ? code.slice(0, 6000) + '\n…' : code));
    if (step.status === 'ok') wrap.appendChild(el('div', 'fx-code-label', 'Salida'));
    return wrap;
  }

  if (window.BridgeTools) {
    for (const n of NAMES) BridgeTools.ALL_NAMES.add(n);
    Object.assign(BridgeTools.LABELS, { run_javascript: 'Ejecutar código', use_skill: 'Cargar habilidad', memory: 'Memoria' });
  }

  // ---------- Selector de estilo (barra del compositor) ----------
  const picker = $('style-picker');
  function styleLabel() {
    const s = STYLES.find((x) => x.id === styleId);
    const btn = $('style-btn');
    if (!btn) return;
    btn.querySelector('span').textContent = styleId === 'normal' ? '' : s.name;
    btn.classList.toggle('on', styleId !== 'normal');
    btn.title = 'Estilo de respuesta: ' + s.name;
  }
  function closeStyleMenu() { $('style-menu')?.classList.add('hidden'); }
  function renderStyleMenu() {
    const menu = $('style-menu');
    menu.innerHTML = '';
    menu.appendChild(el('div', 'm-group', 'Estilo de respuesta'));
    for (const s of STYLES) {
      const b = el('button', 'm-opt' + (s.id === styleId ? ' sel' : ''));
      b.type = 'button';
      b.append(el('b', '', s.name), el('small', '', s.desc));
      b.addEventListener('click', () => {
        styleId = s.id;
        localStorage.setItem(STYLE_KEY, s.id);
        styleLabel();
        if (s.id === 'personalizado') { renderStyleMenu(); $('style-custom')?.focus(); return; }
        closeStyleMenu();
        $('input')?.focus();
      });
      menu.appendChild(b);
    }
    if (styleId === 'personalizado') {
      const ta = el('textarea', 'fx-style-custom');
      ta.id = 'style-custom';
      ta.rows = 4;
      ta.placeholder = 'Describe cómo quieres que responda. Por ejemplo: "Responde como un periodista: titular, entradilla y datos. Tutéame."';
      ta.value = localStorage.getItem(STYLE_CUSTOM_KEY) || '';
      ta.addEventListener('input', () => localStorage.setItem(STYLE_CUSTOM_KEY, ta.value.slice(0, 4000)));
      menu.appendChild(ta);
    }
  }
  if (picker) {
    picker.innerHTML = '<button type="button" id="style-btn" class="style-btn" aria-label="Estilo de respuesta">' +
      '<svg viewBox="0 0 24 24"><path d="M4 7h10M4 12h16M4 17h7"/><circle cx="18" cy="7" r="2"/><circle cx="15" cy="17" r="2"/></svg><span></span></button>' +
      '<div id="style-menu" class="model-menu style-menu hidden"></div>';
    $('style-btn').addEventListener('click', () => {
      const menu = $('style-menu');
      if (!menu.classList.contains('hidden')) return closeStyleMenu();
      renderStyleMenu();
      menu.classList.remove('hidden');
    });
    // En captura: app.js corta la propagación en el botón de modelos.
    document.addEventListener('click', (e) => { if (!picker.contains(e.target)) closeStyleMenu(); }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeStyleMenu(); });
    styleLabel();
  }

  // ---------- Ajustes ----------
  function switchRow(id, checked, label, onChange) {
    const row = el('label', 'switch-row');
    const input = el('input');
    input.type = 'checkbox';
    if (id) input.id = id;
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked, input));
    row.append(input, el('span', 'switch'), el('span', '', label));
    return row;
  }

  function iconBtn(svg, title, onClick, extra = '') {
    const b = el('button', 'icon-btn ' + extra);
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.innerHTML = svg;
    b.addEventListener('click', onClick);
    return b;
  }

  // Botón que pide una segunda pulsación para confirmar.
  function confirmButton(label, confirmLabel, onConfirm) {
    const b = el('button', 'btn ghost fx-danger', label);
    b.type = 'button';
    let armed = false, t = 0;
    b.addEventListener('click', async () => {
      if (!armed) {
        armed = true;
        b.textContent = confirmLabel;
        t = setTimeout(() => { armed = false; b.textContent = label; }, 3500);
        return;
      }
      clearTimeout(t);
      armed = false;
      b.textContent = label;
      await onConfirm();
    });
    return b;
  }

  function setError(msg) { const e = $('fx-error'); if (e) e.textContent = msg || ''; }

  function buildSettings() {
    const root = $('features-settings');
    if (!root || root.dataset.built) return;
    root.dataset.built = '1';

    // Ejecución de código
    root.appendChild(el('h2', 'sec', 'Ejecución de código'));
    root.appendChild(switchRow('code-enabled', codeEnabled, 'Permitir que el modelo ejecute JavaScript para cálculos y análisis', (on) => {
      codeEnabled = on;
      localStorage.setItem(CODE_KEY, on ? '1' : '0');
    }));
    root.appendChild(el('p', 'muted', 'Se ejecuta en esta ventana, aislado: sin internet, sin acceso a tus archivos ni a la página, y se detiene a los 10 segundos. Verás siempre el código y su salida.'));

    // Memoria
    root.appendChild(el('h2', 'sec', 'Memoria'));
    root.appendChild(switchRow('memory-enabled', cache.memory.enabled, 'Recordar preferencias y datos entre conversaciones', async (on, input) => {
      try { cache.memory = await call('/bridge/memory', 'PUT', { enabled: on }); setError(''); }
      catch (err) { input.checked = !on; setError(err.message); }
      renderMemory();
    }));
    root.appendChild(el('p', 'muted', 'El modelo guarda aquí lo que le parezca útil recordar (nunca contraseñas ni claves) y lo recibe al principio de cada chat, también el proveedor que responda. Los cambios se aplican al momento.'));
    const memList = el('div', 'fx-list');
    memList.id = 'memory-list';
    root.appendChild(memList);
    const memAdd = el('div', 'folder-add');
    const memInput = el('input');
    memInput.type = 'text';
    memInput.id = 'memory-input';
    memInput.placeholder = 'Añadir un recuerdo, por ejemplo: Prefiere las respuestas en tablas';
    memInput.maxLength = 500;
    const memAddBtn = el('button', 'btn ghost', 'Añadir');
    memAddBtn.type = 'button';
    const addMem = async () => {
      const text = memInput.value.trim();
      if (!text) return;
      try { cache.memory = await call('/bridge/memory', 'POST', { text }); memInput.value = ''; setError(''); }
      catch (err) { setError(err.message); }
      renderMemory();
    };
    memAddBtn.addEventListener('click', addMem);
    memInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addMem(); } });
    memAdd.append(memInput, memAddBtn);
    memAdd.id = 'memory-add';
    root.appendChild(memAdd);
    const memClear = confirmButton('Borrar toda la memoria', '¿Seguro? Pulsa otra vez para borrarla', async () => {
      try { cache.memory = await call('/bridge/memory', 'DELETE'); setError(''); ctx.toast('Memoria borrada.'); }
      catch (err) { setError(err.message); }
      renderMemory();
    });
    memClear.id = 'memory-clear';
    const clearRow = el('div', 'fx-actions');
    clearRow.appendChild(memClear);
    root.appendChild(clearRow);

    // Habilidades
    root.appendChild(el('h2', 'sec', 'Habilidades'));
    root.appendChild(el('p', 'muted', 'Guías especializadas para tipos de tarea. El modelo solo ve su nombre y descripción, y carga las instrucciones completas cuando las necesita. Los cambios se aplican al momento.'));
    const skList = el('div', 'fx-list');
    skList.id = 'skill-list';
    root.appendChild(skList);
    const newBtn = el('button', 'btn ghost fx-new', '+ Nueva habilidad');
    newBtn.type = 'button';
    newBtn.addEventListener('click', () => openEditor(null));
    root.appendChild(newBtn);

    const ed = el('div', 'fx-editor hidden');
    ed.id = 'skill-editor';
    ed.innerHTML = '<label>Nombre<input id="skill-name" type="text" maxlength="60" placeholder="Por ejemplo: Recetas de cocina"></label>' +
      '<label>Descripción (cuándo usarla, en una línea)<input id="skill-desc" type="text" maxlength="300" placeholder="Por ejemplo: Proponer recetas con lo que hay en la nevera, con cantidades y pasos."></label>' +
      '<label>Instrucciones<textarea id="skill-body" rows="10" placeholder="Explica paso a paso cómo debe trabajar el modelo en este tipo de tarea: qué preguntar, qué formato usar, qué evitar…"></textarea></label>' +
      '<div class="fx-actions"><button type="button" id="skill-cancel" class="btn ghost">Cancelar</button><button type="button" id="skill-save" class="btn primary">Guardar habilidad</button></div>';
    root.appendChild(ed);
    root.appendChild(el('div', 'error-text')).id = 'fx-error';

    ed.querySelector('#skill-cancel').addEventListener('click', closeEditor);
    ed.querySelector('#skill-save').addEventListener('click', saveEditor);
  }

  function renderMemory() {
    const list = $('memory-list');
    if (!list) return;
    const on = cache.memory.enabled;
    $('memory-enabled').checked = on;
    list.innerHTML = '';
    list.classList.toggle('fx-off', !on);
    $('memory-add').classList.toggle('hidden', !on);
    const items = cache.memory.memories || [];
    $('memory-clear').classList.toggle('hidden', !items.length);
    if (!items.length) { list.appendChild(el('div', 'folder-empty', on ? 'Todavía no hay nada guardado.' : 'La memoria está desactivada.')); return; }
    for (const m of items) {
      const row = el('div', 'fx-row');
      const text = el('div', 'fx-row-text');
      text.appendChild(el('span', '', m.text));
      if (m.created) text.appendChild(el('small', '', new Date(m.created).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })));
      row.append(text, iconBtn(ICON_X, 'Olvidar', async () => {
        try { cache.memory = await call('/bridge/memory/' + encodeURIComponent(m.id), 'DELETE'); setError(''); }
        catch (err) { setError(err.message); }
        renderMemory();
      }));
      list.appendChild(row);
    }
  }

  function renderSkills() {
    const list = $('skill-list');
    if (!list) return;
    list.innerHTML = '';
    if (!cache.skills.length) { list.appendChild(el('div', 'folder-empty', 'No hay habilidades.')); return; }
    for (const s of cache.skills) {
      const row = el('div', 'fx-row fx-skill' + (s.enabled ? '' : ' fx-off'));
      const sw = el('label', 'switch-row fx-switch');
      const input = el('input');
      input.type = 'checkbox';
      input.checked = s.enabled;
      input.setAttribute('aria-label', 'Activar ' + s.name);
      input.addEventListener('change', async () => {
        try { cache.skills = (await call('/bridge/skills/' + encodeURIComponent(s.id) + '/enabled', 'PUT', { enabled: input.checked })).skills; setError(''); }
        catch (err) { input.checked = !input.checked; setError(err.message); }
        renderSkills();
      });
      sw.append(input, el('span', 'switch'));
      const text = el('div', 'fx-row-text');
      const title = el('b', '', s.name);
      if (!s.builtin) title.appendChild(el('em', 'fx-badge', 'propia'));
      text.append(title, el('small', '', s.description));
      row.append(sw, text);
      if (s.builtin) {
        row.appendChild(iconBtn(ICON_COPY, 'Duplicar como habilidad propia', () => openEditor(s, true)));
      } else {
        row.appendChild(iconBtn(ICON_EDIT, 'Editar', () => openEditor(s)));
        const del = iconBtn(ICON_X, 'Borrar', async () => {
          if (del.dataset.armed !== '1') {
            del.dataset.armed = '1';
            del.classList.add('fx-armed');
            del.title = 'Pulsa otra vez para borrar';
            setTimeout(() => { del.dataset.armed = ''; del.classList.remove('fx-armed'); del.title = 'Borrar'; }, 3500);
            return;
          }
          try { await call('/bridge/skills/' + encodeURIComponent(s.id), 'DELETE'); setError(''); ctx.toast('Habilidad borrada.'); }
          catch (err) { setError(err.message); }
          await loadSkills();
          renderSkills();
        });
        row.appendChild(del);
      }
      list.appendChild(row);
    }
  }

  let editing = null; // id de la habilidad propia que se edita, o null si es nueva
  async function openEditor(skill, duplicate) {
    const ed = $('skill-editor');
    setError('');
    editing = skill && !duplicate ? skill.id : null;
    $('skill-name').value = skill ? skill.name + (duplicate ? ' (copia)' : '') : '';
    $('skill-desc').value = skill ? skill.description : '';
    $('skill-body').value = '';
    ed.classList.remove('hidden');
    if (skill) {
      try { $('skill-body').value = (await call('/bridge/skills/' + encodeURIComponent(skill.id))).skill.instructions || ''; }
      catch (err) { setError(err.message); }
    }
    $('skill-name').focus();
    ed.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function closeEditor() { $('skill-editor')?.classList.add('hidden'); editing = null; }
  async function saveEditor() {
    const btn = $('skill-save');
    const body = { name: $('skill-name').value, description: $('skill-desc').value, instructions: $('skill-body').value };
    btn.disabled = true;
    try {
      if (editing) await call('/bridge/skills/' + encodeURIComponent(editing), 'PUT', body);
      else await call('/bridge/skills', 'POST', body);
      setError('');
      closeEditor();
      ctx.toast('Habilidad guardada.');
      await loadSkills();
      renderSkills();
    } catch (err) {
      setError(err.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function onSettingsOpen() {
    buildSettings();
    $('code-enabled').checked = codeEnabled;
    closeEditor();
    setError('');
    renderMemory();
    renderSkills();
    await refresh();
    renderMemory();
    renderSkills();
  }

  function init(opts) {
    Object.assign(ctx, opts || {});
    return refresh();
  }

  window.BridgeFeatures = { init, refresh, defs, systemNote, handles, run, describe, summarize, stepExtra, onSettingsOpen, runJavascript, STYLES };
})();
