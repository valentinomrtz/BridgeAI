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

  // Los nombres, descripciones y textos de cada estilo están en el diccionario (style.<id>.*).
  const STYLES = ['normal', 'conciso', 'explicativo', 'formal', 'personalizado'].map((id) => ({
    id,
    get name() { return t('style.' + id + '.name'); },
    get desc() { return t('style.' + id + '.desc'); },
    get prompt() { return BridgeI18n.has('style.' + id + '.prompt') ? t('style.' + id + '.prompt') : ''; },
  }));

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
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ctx.token(), 'X-BridgeAI-Lang': BridgeI18n.lang },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t('err.http', { n: res.status }));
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

  // opts.noMemory: chat confidencial (privacy.js), sin la herramienta ni la nota de memoria.
  function defs(opts = {}) {
    const out = [];
    const skills = enabledSkills();
    if (skills.length) {
      out.push(fn('use_skill', t('tool.use_skill'), {
        id: { type: 'string', enum: skills.map((s) => s.id), description: t('arg.use_skill.id') },
      }, ['id']));
    }
    if (cache.memory.enabled && !opts.noMemory) {
      out.push(fn('memory', t('tool.memory'), {
        action: { type: 'string', enum: ['view', 'add', 'remove'], description: t('arg.memory.action') },
        content: { type: 'string', description: t('arg.memory.content') },
        id: { type: 'string', description: t('arg.memory.id') },
      }, ['action']));
    }
    if (codeEnabled) {
      out.push(fn('run_javascript', t('tool.run_javascript'), {
        code: { type: 'string', description: t('arg.run_javascript.code') },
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
      if (size + line.length > MEMORY_NOTE_CHARS) { lines.push(t('note.mem.more', { n: items.length - i })); break; }
      lines.push(line);
      size += line.length + 1;
    }
    return [
      t('note.mem.intro'),
      items.length ? t('note.mem.known') + '\n' + lines.join('\n') : t('note.mem.empty'),
      t('note.mem.rules'),
      t('note.mem.r1'),
      t('note.mem.r2'),
      t('note.mem.r3'),
      t('note.mem.r4'),
      t('note.mem.r5'),
    ].join('\n');
  }

  function skillsNote() {
    const skills = enabledSkills();
    if (!skills.length) return '';
    return [
      t('note.skills.intro'),
      ...skills.map((s) => `- ${s.id}: ${s.name} — ${s.description}`),
      t('note.skills.outro'),
    ].join('\n');
  }

  function codeNote() {
    if (!codeEnabled) return '';
    return t('note.code');
  }

  function styleNote() {
    if (styleId === 'personalizado') {
      const custom = (localStorage.getItem(STYLE_CUSTOM_KEY) || '').trim();
      return custom ? t('note.styleCustom') + '\n' + custom : '';
    }
    return STYLES.find((s) => s.id === styleId)?.prompt || '';
  }

  // El estilo va al final para que tenga más peso.
  function systemNote(opts = {}) {
    return [skillsNote(), opts.noMemory ? '' : memoryNote(), codeNote(), styleNote()].filter(Boolean).join('\n\n');
  }

  // ---------- run_javascript ----------
  function runJavascript(code, signal) {
    return new Promise((resolve, reject) => {
      if (!String(code || '').trim()) return reject(new Error(t('err.noCode')));
      let worker;
      try { worker = new Worker('sandbox-worker.js'); }
      catch (err) { return reject(new Error(t('err.sandbox', { msg: err.message }))); }
      let timer = 0;
      const onAbort = () => finish(reject, new DOMException('Aborted', 'AbortError'));
      function finish(cb, value) {
        clearTimeout(timer);
        worker.terminate();
        signal?.removeEventListener('abort', onAbort);
        cb(value);
      }
      timer = setTimeout(() => finish(reject, new Error(t('err.timeout'))), CODE_TIMEOUT_MS);
      signal?.addEventListener('abort', onAbort, { once: true });
      worker.onmessage = (e) => finish(resolve, e.data || {});
      worker.onerror = (e) => { e.preventDefault?.(); finish(reject, new Error(e.message || t('err.sandboxRun'))); };
      worker.postMessage({ code: String(code), lang: BridgeI18n.lang });
    });
  }

  function handles(name) { return NAMES.has(name); }

  async function run(name, args, signal) {
    if (name === 'run_javascript') {
      if (!codeEnabled) throw new Error(t('err.codeOff'));
      const r = await runJavascript(args?.code, signal);
      if (!r.ok) throw new Error(r.error + (r.output ? '\n\n' + t('err.outputBefore') + '\n' + r.output : ''));
      const res = { output: r.output || '', ms: r.ms };
      if (r.result !== undefined) res.result = r.result;
      if (!res.output && r.result === undefined) res.note = t('err.noOutput');
      return res;
    }
    const res = await fetch('/bridge/tool', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ctx.token(), 'X-BridgeAI-Lang': BridgeI18n.lang },
      body: JSON.stringify({ name, args, mode: 'run' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t('err.http', { n: res.status }));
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
      const act = (['view', 'add', 'remove'].includes(a?.action) ? t('memory.act.' + a.action) : '') || String(a?.action || '');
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
      const body = String(r.instructions || '');
      return `${r.name}\n\n${body.slice(0, 600)}${body.length > 600 ? '\n…' : ''}`;
    }
    if (name === 'memory') {
      if (r.memories) return r.memories.map((m) => `[${m.id}] ${m.text}`).join('\n') || t('memory.empty');
      if (r.memory) return (r.note ? r.note + '\n' : t('memory.saved') + '\n') + r.memory.text;
      if (r.removed) return t('memory.removed') + '\n' + r.removed.text;
    }
    return null;
  }

  // Bloque extra en la tarjeta: el código ejecutado.
  function stepExtra(step) {
    if (step.name !== 'run_javascript' || !step.args?.code || step.status === 'pending') return null;
    const wrap = el('div', 'fx-code-wrap');
    wrap.appendChild(el('div', 'fx-code-label', t('fx.code')));
    const code = String(step.args.code);
    wrap.appendChild(el('pre', 'fx-code', code.length > 6000 ? code.slice(0, 6000) + '\n…' : code));
    if (step.status === 'ok') wrap.appendChild(el('div', 'fx-code-label', t('fx.output')));
    return wrap;
  }

  if (window.BridgeTools) {
    for (const n of NAMES) BridgeTools.ALL_NAMES.add(n);
  }

  // ---------- Selector de estilo (barra del compositor) ----------
  const picker = $('style-picker');
  function styleLabel() {
    const s = STYLES.find((x) => x.id === styleId);
    const btn = $('style-btn');
    if (!btn) return;
    btn.querySelector('span').textContent = styleId === 'normal' ? '' : s.name;
    btn.classList.toggle('on', styleId !== 'normal');
    btn.title = t('style.title') + ': ' + s.name;
    btn.setAttribute('aria-label', t('style.title'));
  }
  function closeStyleMenu() { $('style-menu')?.classList.add('hidden'); }
  function renderStyleMenu() {
    const menu = $('style-menu');
    menu.innerHTML = '';
    menu.appendChild(el('div', 'm-group', t('style.title')));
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
      ta.placeholder = t('style.customPh');
      ta.value = localStorage.getItem(STYLE_CUSTOM_KEY) || '';
      ta.addEventListener('input', () => localStorage.setItem(STYLE_CUSTOM_KEY, ta.value.slice(0, 4000)));
      menu.appendChild(ta);
    }
  }
  if (picker) {
    picker.innerHTML = '<button type="button" id="style-btn" class="style-btn" aria-label="">' +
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
    if (!root || root.dataset.built === BridgeI18n.lang) return;
    root.dataset.built = BridgeI18n.lang;
    root.innerHTML = '';

    // Ejecución de código
    root.appendChild(el('h2', 'sec', t('fx.codeTitle')));
    root.appendChild(switchRow('code-enabled', codeEnabled, t('fx.codeToggle'), (on) => {
      codeEnabled = on;
      localStorage.setItem(CODE_KEY, on ? '1' : '0');
    }));
    root.appendChild(el('p', 'muted', t('fx.codeHint')));

    // Memoria
    root.appendChild(el('h2', 'sec', t('fx.memoryTitle')));
    root.appendChild(switchRow('memory-enabled', cache.memory.enabled, t('fx.memoryToggle'), async (on, input) => {
      try { cache.memory = await call('/bridge/memory', 'PUT', { enabled: on }); setError(''); }
      catch (err) { input.checked = !on; setError(err.message); }
      renderMemory();
    }));
    root.appendChild(el('p', 'muted', t('fx.memoryHint')));
    const memList = el('div', 'fx-list');
    memList.id = 'memory-list';
    root.appendChild(memList);
    const memAdd = el('div', 'folder-add');
    const memInput = el('input');
    memInput.type = 'text';
    memInput.id = 'memory-input';
    memInput.placeholder = t('fx.memoryPh');
    memInput.maxLength = 500;
    const memAddBtn = el('button', 'btn ghost', t('common.add'));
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
    const memClear = confirmButton(t('fx.memoryClear'), t('fx.memoryClearConfirm'), async () => {
      try { cache.memory = await call('/bridge/memory', 'DELETE'); setError(''); ctx.toast(t('fx.memoryCleared')); }
      catch (err) { setError(err.message); }
      renderMemory();
    });
    memClear.id = 'memory-clear';
    const clearRow = el('div', 'fx-actions');
    clearRow.appendChild(memClear);
    root.appendChild(clearRow);

    // Habilidades
    root.appendChild(el('h2', 'sec', t('fx.skillsTitle')));
    root.appendChild(el('p', 'muted', t('fx.skillsHint')));
    const skList = el('div', 'fx-list');
    skList.id = 'skill-list';
    root.appendChild(skList);
    const newBtn = el('button', 'btn ghost fx-new', t('fx.newSkill'));
    newBtn.type = 'button';
    newBtn.addEventListener('click', () => openEditor(null));
    root.appendChild(newBtn);

    const ed = el('div', 'fx-editor hidden');
    ed.id = 'skill-editor';
    ed.innerHTML = '<label><span data-i18n="fx.skillName"></span><input id="skill-name" type="text" maxlength="60" data-i18n-placeholder="fx.skillNamePh"></label>' +
      '<label><span data-i18n="fx.skillDesc"></span><input id="skill-desc" type="text" maxlength="300" data-i18n-placeholder="fx.skillDescPh"></label>' +
      '<label><span data-i18n="fx.skillBody"></span><textarea id="skill-body" rows="10" data-i18n-placeholder="fx.skillBodyPh"></textarea></label>' +
      '<div class="fx-actions"><button type="button" id="skill-cancel" class="btn ghost" data-i18n="common.cancel"></button><button type="button" id="skill-save" class="btn primary" data-i18n="fx.skillSave"></button></div>';
    BridgeI18n.apply(ed);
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
    if (!items.length) { list.appendChild(el('div', 'folder-empty', on ? t('fx.memoryNone') : t('fx.memoryOff'))); return; }
    for (const m of items) {
      const row = el('div', 'fx-row');
      const text = el('div', 'fx-row-text');
      text.appendChild(el('span', '', m.text));
      if (m.created) text.appendChild(el('small', '', new Date(m.created).toLocaleDateString(BridgeI18n.locale, { day: 'numeric', month: 'short', year: 'numeric' })));
      row.append(text, iconBtn(ICON_X, t('fx.forget'), async () => {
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
    if (!cache.skills.length) { list.appendChild(el('div', 'folder-empty', t('fx.noSkills'))); return; }
    for (const s of cache.skills) {
      const row = el('div', 'fx-row fx-skill' + (s.enabled ? '' : ' fx-off'));
      const sw = el('label', 'switch-row fx-switch');
      const input = el('input');
      input.type = 'checkbox';
      input.checked = s.enabled;
      input.setAttribute('aria-label', t('fx.enable', { name: s.name }));
      input.addEventListener('change', async () => {
        try { cache.skills = (await call('/bridge/skills/' + encodeURIComponent(s.id) + '/enabled', 'PUT', { enabled: input.checked })).skills; setError(''); }
        catch (err) { input.checked = !input.checked; setError(err.message); }
        renderSkills();
      });
      sw.append(input, el('span', 'switch'));
      const text = el('div', 'fx-row-text');
      const title = el('b', '', s.name);
      if (!s.builtin) title.appendChild(el('em', 'fx-badge', t('fx.own')));
      text.append(title, el('small', '', s.description));
      row.append(sw, text);
      if (s.builtin) {
        row.appendChild(iconBtn(ICON_COPY, t('fx.duplicate'), () => openEditor(s, true)));
      } else {
        row.appendChild(iconBtn(ICON_EDIT, t('common.edit'), () => openEditor(s)));
        const del = iconBtn(ICON_X, t('common.delete'), async () => {
          if (del.dataset.armed !== '1') {
            del.dataset.armed = '1';
            del.classList.add('fx-armed');
            del.title = t('common.pressAgain');
            setTimeout(() => { del.dataset.armed = ''; del.classList.remove('fx-armed'); del.title = t('common.delete'); }, 3500);
            return;
          }
          try { await call('/bridge/skills/' + encodeURIComponent(s.id), 'DELETE'); setError(''); ctx.toast(t('fx.skillDeleted')); }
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
    $('skill-name').value = skill ? skill.name + (duplicate ? t('fx.copySuffix') : '') : '';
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
      ctx.toast(t('fx.skillSaved'));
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

  // Al cambiar de idioma: estilo, ajustes y habilidades (los nombres vienen del servidor).
  document.addEventListener('bridgeai:lang', async () => {
    styleLabel();
    if (!$('style-menu')?.classList.contains('hidden')) renderStyleMenu();
    if (ctx.token() == null) return;
    const wasOpen = !$('settings').classList.contains('hidden');
    await loadSkills();
    const root = $('features-settings');
    if (root && root.dataset.built) {
      const draft = { name: $('skill-name')?.value, desc: $('skill-desc')?.value, body: $('skill-body')?.value, open: !$('skill-editor')?.classList.contains('hidden') };
      buildSettings();
      $('code-enabled').checked = codeEnabled;
      renderMemory();
      renderSkills();
      if (draft.open) { $('skill-editor').classList.remove('hidden'); $('skill-name').value = draft.name; $('skill-desc').value = draft.desc; $('skill-body').value = draft.body; }
    }
    if (wasOpen) setError('');
  });

  function init(opts) {
    Object.assign(ctx, opts || {});
    return refresh();
  }

  window.BridgeFeatures = { init, refresh, defs, systemNote, handles, run, describe, summarize, stepExtra, onSettingsOpen, runJavascript, STYLES };
})();
