// BridgeAI: chat propio sobre FreeLLMAPI. Comparte las conversaciones del Playground
// (/api/conversations) y envía los mensajes a /v1/chat/completions con streaming.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const TOKEN_KEY = 'bridgeai.token';
  const SYSTEM_KEY = 'bridgeai.systemPrompt';
  const WEB_KEY = 'bridgeai.web';
  const MODEL_KEY = 'bridgeai.model';
  const SIDEBAR_KEY = 'bridgeai.sidebarCollapsed';
  const MAX_IMAGE_SIDE = 1600;
  const MAX_CONV_BYTES = 2 * 1024 * 1024; // límite del servidor por conversación
  const BUILTIN_AUTOS = [
    { id: 'auto', name: 'Automático', desc: 'El router elige el mejor modelo libre' },
    { id: 'auto:fast', name: 'Automático · rápido', desc: 'Prioriza la velocidad' },
    { id: 'auto:coding', name: 'Automático · programación', desc: 'Prioriza modelos de código' },
  ];

  const state = {
    token: localStorage.getItem(TOKEN_KEY),
    apiKey: null,
    email: '',
    convs: [],
    activeId: null,
    title: '',
    messages: [],
    model: localStorage.getItem(MODEL_KEY) || 'auto',
    models: [],
    attachments: [],
    busy: false,
    controller: null,
    createPromise: null,
    systemPrompt: localStorage.getItem(SYSTEM_KEY) || '',
    search: '',
    folders: [],
    folderDraft: [],
    pendingDecision: null,
    webEnabled: localStorage.getItem('bridgeai.web') !== '0',
  };

  // ---------- Utilidades ----------
  function toast(msg, ms = 3200) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.add('hidden'), ms);
  }

  async function api(path, opts = {}) {
    const headers = new Headers(opts.headers || {});
    if (state.token) headers.set('Authorization', 'Bearer ' + state.token);
    if (opts.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    const res = await fetch(path, { ...opts, headers });
    if (res.status === 401) { logout(true); throw new Error('Sesión caducada'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || 'HTTP ' + res.status);
    return data;
  }

  function autoTitle(messages) {
    const first = messages.find((m) => m.role === 'user' && m.content.trim());
    if (!first) return messages.some((m) => m.images?.length) ? 'Imagen' : '';
    const line = first.content.trim().split('\n')[0].replace(/\s+/g, ' ');
    return line.length > 40 ? line.slice(0, 39).trimEnd() + '…' : line;
  }

  // Lo que se guarda en FreeLLMAPI: sin el estado de streaming ni los pasos de
  // herramientas (el Playground no los conoce; se guardan aparte, en local).
  function stored(messages) {
    return messages.map(({ streaming, steps, ...m }) => m);
  }

  const STEPS_KEY = 'bridgeai.steps';
  function readStepsStore() {
    try { return JSON.parse(localStorage.getItem(STEPS_KEY) || '{}'); } catch { return {}; }
  }
  function saveSteps(convId, messages) {
    const all = readStepsStore();
    const mine = {};
    messages.forEach((m, i) => {
      if (!m.steps?.length) return;
      mine[i] = m.steps.map((s) => ({
        name: s.name,
        status: s.status,
        args: Object.fromEntries(Object.entries(s.args || {}).map(([k, v]) => [k, typeof v === 'string' && v.length > 300 ? v.slice(0, 300) + '…' : v])),
        summary: s.summary ? s.summary.slice(0, 1500) : undefined,
        sources: s.sources ? s.sources.slice(0, 10) : undefined,
        error: s.error,
      }));
    });
    if (Object.keys(mine).length) all[convId] = mine; else delete all[convId];
    try { localStorage.setItem(STEPS_KEY, JSON.stringify(all)); }
    catch { /* almacenamiento lleno: no es crítico */ }
  }
  function restoreSteps(convId, messages) {
    const mine = readStepsStore()[convId];
    if (!mine) return;
    for (const [i, steps] of Object.entries(mine)) if (messages[i]?.role === 'assistant') messages[i].steps = steps;
  }

  function greeting() {
    const h = new Date().getHours();
    const g = h < 6 ? 'Buenas noches' : h < 14 ? 'Buenos días' : h < 21 ? 'Buenas tardes' : 'Buenas noches';
    return g + '. ¿En qué te ayudo?';
  }

  // ---------- Sesión ----------
  function showLogin(msg) {
    $('app').classList.add('hidden');
    $('login').classList.remove('hidden');
    $('login-error').textContent = msg || '';
    setTimeout(() => $('login-email').focus(), 50);
  }

  function logout(expired) {
    if (state.token) fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + state.token } }).catch(() => {});
    state.token = null;
    localStorage.removeItem(TOKEN_KEY);
    state.controller?.abort();
    $('settings').classList.add('hidden');
    showLogin(expired ? 'Tu sesión ha caducado. Vuelve a entrar.' : '');
  }

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter || $('login-form').querySelector('button');
    btn.disabled = true;
    $('login-error').textContent = '';
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: $('login-email').value.trim(), password: $('login-pass').value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(res.status === 401 ? 'Email o contraseña incorrectos.' : data?.error?.message || 'No se pudo entrar.');
      state.token = data.token;
      localStorage.setItem(TOKEN_KEY, data.token);
      $('login-pass').value = '';
      await boot();
    } catch (err) {
      $('login-error').textContent = err.message.includes('fetch') ? 'No se puede conectar con FreeLLMAPI. ¿Está arrancado?' : err.message;
    } finally {
      btn.disabled = false;
    }
  });

  async function boot() {
    let status;
    try {
      status = await fetch('/api/auth/status', { headers: state.token ? { Authorization: 'Bearer ' + state.token } : {} }).then((r) => r.json());
    } catch {
      return showLogin('No se puede conectar con FreeLLMAPI. ¿Está arrancado?');
    }
    if (status.needsSetup) return showLogin('Primero crea tu cuenta en el panel de FreeLLMAPI (http://localhost:5173).');
    if (!status.authenticated) return showLogin('');
    state.email = status.email || '';
    try {
      const key = await api('/api/settings/api-key');
      state.apiKey = key.apiKey;
    } catch (err) {
      return showLogin('No se pudo leer tu clave de FreeLLMAPI: ' + err.message);
    }
    $('login').classList.add('hidden');
    $('app').classList.remove('hidden');
    $('user-email').textContent = state.email;
    if (localStorage.getItem(SIDEBAR_KEY) === '1') setCollapsed(true);
    loadModels();
    loadFolders();
    BridgeFeatures.init({ token: () => state.token, toast });
    if (!usageReady) {
      usageReady = true;
      BridgeUsage.init({ token: () => state.token, getCurrent: currentModel });
    }
    BridgeUsage.refresh(true);
    await refreshConvs();
    newChat();
  }

  // ---------- Modelos ----------
  async function loadModels() {
    try {
      const res = await fetch('/v1/models?available=true', { headers: { Authorization: 'Bearer ' + state.apiKey } });
      const data = await res.json();
      state.models = (data.data || []).filter((m) => m.available !== false);
    } catch {
      state.models = [];
    }
    renderModelLabel();
  }

  function modelName(id) {
    const b = BUILTIN_AUTOS.find((m) => m.id === id);
    if (b) return b.name;
    const m = state.models.find((x) => x.id === id);
    return m?.name || id;
  }

  let usageReady = false;

  // El modelo "en uso": el fijado en el selector o, en automático, el último
  // que respondió en este chat.
  function currentModel() {
    const answered = [...state.messages].reverse().find((m) => m.role === 'assistant' && m.meta?.model && !m.isError);
    const pinned = state.model && !state.model.startsWith('auto') ? state.model : null;
    if (pinned) {
      const a = answered?.meta;
      const match = a && (a.model === pinned || a.model.endsWith('/' + pinned) || pinned.endsWith('/' + a.model));
      return match ? { modelId: a.model, platform: a.platform } : { modelId: pinned };
    }
    return answered ? { modelId: answered.meta.model, platform: answered.meta.platform } : {};
  }

  function renderModelLabel() {
    if (usageReady) BridgeUsage.refresh(false);
    $('model-label').textContent = modelName(state.model);
  }

  function renderModelMenu() {
    const q = $('model-filter').value.trim().toLowerCase();
    const autos = [...BUILTIN_AUTOS];
    const concrete = [];
    for (const m of state.models) {
      if (m.id.startsWith('auto')) {
        if (!autos.some((a) => a.id === m.id)) autos.push({ id: m.id, name: m.name || m.id, desc: 'Cadena de respaldo propia' });
      } else {
        concrete.push({ id: m.id, name: m.name || m.id, desc: [m.owned_by, m.context_window ? Math.round(m.context_window / 1000) + 'K contexto' : ''].filter(Boolean).join(' · ') });
      }
    }
    concrete.sort((a, b) => a.name.localeCompare(b.name));
    const match = (m) => !q || (m.name + ' ' + m.id + ' ' + m.desc).toLowerCase().includes(q);
    const box = $('model-options');
    box.innerHTML = '';
    const group = (label, list) => {
      const items = list.filter(match);
      if (!items.length) return;
      const g = document.createElement('div');
      g.className = 'm-group';
      g.textContent = label;
      box.appendChild(g);
      for (const m of items) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'm-opt' + (m.id === state.model ? ' sel' : '');
        b.innerHTML = '<b></b><small></small>';
        b.querySelector('b').textContent = m.name;
        b.querySelector('small').textContent = m.desc || m.id;
        b.addEventListener('click', () => {
          state.model = m.id;
          localStorage.setItem(MODEL_KEY, m.id);
          renderModelLabel();
          closeModelMenu();
          if (state.activeId) api('/api/conversations/' + state.activeId, { method: 'PUT', body: JSON.stringify({ model: m.id }) }).catch(() => {});
          $('input').focus();
        });
        box.appendChild(b);
      }
    };
    group('Automático', autos);
    group('Modelos conectados', concrete);
    if (!box.children.length) box.innerHTML = '<div class="side-empty">Ningún modelo coincide.</div>';
  }

  function closeModelMenu() { $('model-menu').classList.add('hidden'); }
  $('model-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = $('model-menu');
    if (!menu.classList.contains('hidden')) return closeModelMenu();
    $('model-filter').value = '';
    renderModelMenu();
    menu.classList.remove('hidden');
    $('model-filter').focus();
  });
  $('model-filter').addEventListener('input', renderModelMenu);
  $('model-menu').addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', closeModelMenu);

  // ---------- Conversaciones ----------
  async function refreshConvs() {
    try {
      state.convs = await api('/api/conversations');
    } catch (err) {
      toast('No se pudieron cargar los chats: ' + err.message);
    }
    renderConvs();
  }

  const ICON_EDIT = '<svg viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
  const ICON_DEL = '<svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>';

  function renderConvs() {
    const list = $('conv-list');
    list.innerHTML = '';
    const q = state.search.toLowerCase();
    const convs = [...state.convs].sort((a, b) => b.updatedAt - a.updatedAt).filter((c) => !q || (c.title || '').toLowerCase().includes(q));
    if (!convs.length) {
      list.innerHTML = `<div class="side-empty">${q ? 'Sin resultados.' : 'Aún no hay chats.'}</div>`;
      return;
    }
    for (const c of convs) {
      const row = document.createElement('div');
      row.className = 'conv' + (c.id === state.activeId ? ' active' : '');
      const btn = document.createElement('button');
      btn.className = 'conv-title';
      btn.textContent = c.title || 'Chat sin título';
      btn.title = c.title || '';
      btn.addEventListener('click', () => openConv(c.id));
      const actions = document.createElement('div');
      actions.className = 'conv-actions';
      const ren = document.createElement('button');
      ren.title = 'Renombrar'; ren.innerHTML = ICON_EDIT;
      ren.addEventListener('click', (e) => { e.stopPropagation(); renameConv(c, row, btn); });
      const del = document.createElement('button');
      del.title = 'Borrar'; del.innerHTML = ICON_DEL;
      del.addEventListener('click', (e) => { e.stopPropagation(); deleteConv(c, del); });
      actions.append(ren, del);
      row.append(btn, actions);
      list.appendChild(row);
    }
  }

  function renameConv(c, row, btn) {
    const input = document.createElement('input');
    input.className = 'conv-rename';
    input.value = c.title || '';
    row.replaceChild(input, btn);
    input.focus(); input.select();
    let done = false;
    const finish = async (save) => {
      if (done) return; done = true;
      const title = input.value.trim().slice(0, 200);
      if (save && title && title !== c.title) {
        c.title = title;
        if (c.id === state.activeId) { state.title = title; $('chat-title').textContent = title; }
        try { await api('/api/conversations/' + c.id, { method: 'PUT', body: JSON.stringify({ title }) }); }
        catch (err) { toast('No se pudo renombrar: ' + err.message); }
      }
      renderConvs();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
    input.addEventListener('blur', () => finish(true));
  }

  function deleteConv(c, btn) {
    // Confirmación en dos clics, sin diálogos del navegador.
    if (!btn.dataset.armed) {
      btn.dataset.armed = '1';
      btn.style.color = 'var(--danger)';
      btn.title = 'Pulsa otra vez para borrar';
      toast('Pulsa otra vez la papelera para borrar «' + (c.title || 'Chat sin título') + '»');
      setTimeout(() => { delete btn.dataset.armed; btn.style.color = ''; btn.title = 'Borrar'; }, 3000);
      return;
    }
    api('/api/conversations/' + c.id, { method: 'DELETE' }).then(() => {
      state.convs = state.convs.filter((x) => x.id !== c.id);
      saveSteps(c.id, []);
      if (c.id === state.activeId) newChat(); else renderConvs();
    }).catch((err) => toast('No se pudo borrar: ' + err.message));
  }

  async function openConv(id) {
    if (state.busy) stop();
    try {
      const conv = await api('/api/conversations/' + id);
      state.activeId = conv.id;
      state.title = conv.title || '';
      state.messages = conv.messages || [];
      restoreSteps(conv.id, state.messages);
      state.createPromise = null;
      if (conv.model && conv.model !== 'fusion') { state.model = conv.model; renderModelLabel(); }
      renderAll();
      renderConvs();
      scrollToBottom(true);
      $('input').focus();
    } catch (err) {
      toast('No se pudo abrir el chat: ' + err.message);
    }
  }

  function newChat() {
    if (state.busy) stop();
    state.activeId = null;
    state.title = '';
    state.messages = [];
    state.createPromise = null;
    state.attachments = [];
    renderAttachments();
    renderAll();
    renderConvs();
    $('input').focus();
  }

  async function persist() {
    const messages = stored(state.messages);
    const body = { messages, model: state.model, systemPrompt: state.systemPrompt || null };
    if (!state.title) {
      const t = autoTitle(messages);
      if (t) { state.title = t; body.title = t; }
    }
    if (JSON.stringify(messages).length > MAX_CONV_BYTES) {
      toast('Este chat supera el tamaño máximo (2 MB, sobre todo por las imágenes). No se ha podido guardar el último mensaje: empieza un chat nuevo.', 7000);
      return;
    }
    try {
      if (!state.activeId) {
        if (!state.createPromise) state.createPromise = api('/api/conversations', { method: 'POST', body: JSON.stringify(body) });
        const conv = await state.createPromise;
        state.activeId = conv.id;
        state.createPromise = null;
      } else {
        await api('/api/conversations/' + state.activeId, { method: 'PUT', body: JSON.stringify(body) });
      }
      saveSteps(state.activeId, state.messages);
      $('chat-title').textContent = state.title;
      const existing = state.convs.find((c) => c.id === state.activeId);
      if (existing) { existing.title = state.title; existing.updatedAt = Date.now(); renderConvs(); }
      else refreshConvs();
    } catch (err) {
      toast('No se pudo guardar el chat: ' + err.message);
    }
  }

  // ---------- Renderizado de mensajes ----------
  const ICON_COPY = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
  const ICON_RETRY = '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/></svg>';

  function renderAll() {
    const empty = state.messages.length === 0;
    $('app').classList.toggle('is-empty', empty);
    $('greeting').textContent = greeting();
    $('chat-title').textContent = state.title;
    const box = $('messages');
    box.innerHTML = '';
    state.messages.forEach((m, i) => box.appendChild(renderMessage(m, i)));
    if (usageReady && !state.busy) BridgeUsage.refresh(false);
  }

  function renderMessage(m, index) {
    const el = document.createElement('div');
    el.className = 'msg ' + m.role + (m.isError ? ' error' : '');
    el.dataset.index = index;
    if (m.role === 'user') {
      if (m.images?.length) {
        const imgs = document.createElement('div');
        imgs.className = 'imgs';
        for (const src of m.images) { const img = document.createElement('img'); img.src = src; img.alt = 'Imagen adjunta'; imgs.appendChild(img); }
        el.appendChild(imgs);
      }
      if (m.content) {
        const b = document.createElement('div');
        b.className = 'bubble';
        b.textContent = m.content;
        el.appendChild(b);
      }
      window.BridgeArtifacts?.userActions(el, m, index);
      return el;
    }
    fillAssistant(el, m, index);
    return el;
  }

  function fillAssistant(el, m, index) {
    el.innerHTML = '';
    if (m.reasoning) {
      const d = document.createElement('details');
      d.className = 'thinking';
      if (m.streaming && !m.content) d.open = true;
      const s = document.createElement('summary');
      s.textContent = m.streaming && !m.content ? 'Pensando…' : 'Razonamiento';
      const t = document.createElement('div');
      t.textContent = m.reasoning;
      d.append(s, t);
      el.appendChild(d);
    }
    if (m.steps?.length) {
      const steps = document.createElement('div');
      steps.className = 'tool-steps';
      for (const s of m.steps) steps.appendChild(BridgeTools.renderStep(s, (ok) => state.pendingDecision?.(ok)));
      el.appendChild(steps);
    }
    const waiting = m.streaming && m.steps?.some((s) => s.status === 'pending' || s.status === 'running');
    const body = document.createElement('div');
    body.className = 'body';
    if (m.isError) body.textContent = m.content;
    else if (m.streaming && !m.content && !m.reasoning && !waiting) body.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
    else body.innerHTML = window.renderMarkdown(m.content);
    if (m.streaming && m.content && !waiting) {
      const last = body.lastElementChild;
      (last && /^(P|LI|H\d)$/.test(last.tagName) ? last : body).classList.add('cursor');
    }
    if (body.innerHTML) el.appendChild(body);
    window.BridgeArtifacts?.enhance(el, m, index);

    if (!m.streaming) {
      const meta = document.createElement('div');
      meta.className = 'meta';
      const copy = document.createElement('button');
      copy.className = 'act'; copy.title = 'Copiar'; copy.innerHTML = ICON_COPY;
      copy.addEventListener('click', () => copyText(m.content));
      meta.appendChild(copy);
      if (index === state.messages.length - 1) {
        const retry = document.createElement('button');
        retry.className = 'act'; retry.title = 'Volver a generar'; retry.innerHTML = ICON_RETRY;
        retry.addEventListener('click', regenerate);
        meta.appendChild(retry);
      }
      const info = [m.meta?.model, m.meta?.platform, m.meta?.latency ? (m.meta.latency / 1000).toFixed(1) + ' s' : ''].filter(Boolean).join(' · ');
      if (info) { const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = info; meta.appendChild(tag); }
      el.appendChild(meta);
    }
  }

  function copyText(text) {
    navigator.clipboard.writeText(text).then(() => toast('Copiado')).catch(() => toast('No se pudo copiar'));
  }

  $('messages').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-copy-code]');
    if (btn) {
      const code = btn.closest('pre').querySelector('code').textContent;
      navigator.clipboard.writeText(code).then(() => { btn.textContent = 'Copiado'; setTimeout(() => (btn.textContent = 'Copiar'), 1500); });
      return;
    }
    const img = e.target.closest('.imgs img');
    if (img) {
      const lb = document.createElement('div');
      lb.className = 'lightbox';
      const big = document.createElement('img'); big.src = img.src;
      lb.appendChild(big);
      lb.addEventListener('click', () => lb.remove());
      document.body.appendChild(lb);
    }
  });

  // Seguir el final solo si el usuario no ha subido a leer.
  let follow = true;
  $('scroller').addEventListener('scroll', () => {
    const s = $('scroller');
    follow = s.scrollHeight - s.scrollTop - s.clientHeight < 80;
  });
  function scrollToBottom(force) {
    const s = $('scroller');
    if (force || follow) s.scrollTop = s.scrollHeight;
  }

  // ---------- Envío y streaming ----------
  function toContent(m) {
    if (!m.images?.length) return m.content;
    return [
      ...(m.content ? [{ type: 'text', text: m.content }] : []),
      ...m.images.map((url) => ({ type: 'image_url', image_url: { url } })),
    ];
  }

  async function send() {
    if (state.busy) return stop();
    const text = $('input').value.trim();
    if (!text && !state.attachments.length) return;
    const userMsg = { role: 'user', content: text };
    if (state.attachments.length) userMsg.images = state.attachments.map((a) => a.url);
    state.messages.push(userMsg);
    $('input').value = '';
    autoGrow();
    state.attachments = [];
    renderAttachments();
    follow = true;
    await complete();
  }

  function regenerate() {
    if (state.busy) return;
    const last = state.messages[state.messages.length - 1];
    if (last?.role === 'assistant') state.messages.pop();
    if (!state.messages.length) return;
    follow = true;
    complete();
  }

  // Acceso para artifacts.js (artefactos, editar mensaje, exportar)
  window.BridgeHost = { state, complete, persist, renderAll, toast, copyText };

  function setBusy(b) {
    state.busy = b;
    $('app').classList.toggle('busy', b);
    updateSendState();
  }

  function stop() {
    state.controller?.abort();
  }

  const MAX_TOOL_ROUNDS = 25;
  const MAX_TOOL_RESULT_CHARS = 60000;

  // Contenido que se envía al modelo para un mensaje guardado. A las respuestas
  // que usaron herramientas se les añade una nota, para que el modelo sepa en
  // turnos posteriores qué archivos tocó.
  function apiContent(m) {
    if (m.role === 'assistant' && m.steps?.length) {
      const used = m.steps.map((s) => `${BridgeTools.LABELS[s.name] || s.name} ${BridgeTools.describe(s.name, s.args)} (${s.status === 'ok' ? 'hecho' : s.status === 'denied' ? 'rechazado por el usuario' : 'error'})`);
      return m.content + '\n\n[Herramientas usadas en este turno: ' + used.join('; ') + ']';
    }
    return toContent(m);
  }

  // Búsqueda web a través de FreeLLMAPI (Parallel, Keenable, Tavily…).
  async function webSearch({ query, max_results = 6, topic }) {
    if (!query || !String(query).trim()) throw new Error('Falta la consulta.');
    const body = { query: String(query).trim().slice(0, 400), max_results: Math.max(1, Math.min(Number(max_results) || 6, 10)) };
    if (topic === 'news') body.topic = 'news';
    const res = await fetch('/v1/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.apiKey },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || 'Error ' + res.status;
      throw new Error(/no search engine/i.test(msg)
        ? 'No hay ningún buscador listo en FreeLLMAPI. Añade Parallel o Keenable (no necesitan clave) en la página Keys del panel.'
        : msg.replace(/^search error:\s*/i, 'Error de búsqueda: '));
    }
    return {
      query: data.query,
      engine: data.engine || data.provider,
      ...(data.answer ? { answer: data.answer } : {}),
      results: (data.results || []).map((r) => ({ title: r.title, url: r.url, content: String(r.content || '').slice(0, 1500) })),
    };
  }

  async function bridgeTool(name, args, mode) {
    const res = await fetch('/bridge/tool', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.token },
      body: JSON.stringify({ name, args, mode }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Error ' + res.status);
    return data.result;
  }

  // Una llamada a /v1/chat/completions. Va añadiendo el texto a `reply` y
  // devuelve las herramientas que el modelo haya pedido.
  async function streamOnce(body, signal, reply, paint) {
    const res = await fetch('/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.apiKey },
      body: JSON.stringify(body),
      signal,
    });
    const routed = res.headers.get('X-Routed-Via');
    if (routed) { reply.meta.platform = routed.split('/')[0]; reply.meta.model = routed.split('/').slice(1).join('/'); }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw Object.assign(new Error(err?.error?.message || 'Error HTTP ' + res.status), { isApi: true });
    }
    let text = '';
    const calls = [];
    const startLen = reply.content.length;
    const addText = (t) => {
      if (!t) return;
      if (!text && startLen && !reply.content.endsWith('\n\n')) reply.content += '\n\n';
      text += t;
      reply.content += t;
    };
    const addCall = (tc) => {
      const i = typeof tc.index === 'number' ? tc.index : calls.length;
      const c = (calls[i] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
      if (tc.id) c.id = tc.id;
      if (tc.function?.name) c.function.name += tc.function.name;
      if (tc.function?.arguments) c.function.arguments += typeof tc.function.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function.arguments);
    };

    const type = res.headers.get('Content-Type') || '';
    if (!type.includes('text/event-stream')) {
      const data = await res.json();
      const msg = data.choices?.[0]?.message || {};
      addText(msg.content || '');
      if (msg.reasoning_content) reply.reasoning += msg.reasoning_content;
      (msg.tool_calls || []).forEach((tc, index) => addCall({ ...tc, index }));
      if (data._routed_via) { reply.meta.platform = data._routed_via.platform; reply.meta.model = data._routed_via.model; }
    } else {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let streamError = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let cut;
        while ((cut = buf.search(/\r?\n\r?\n/)) !== -1) {
          const block = buf.slice(0, cut);
          buf = buf.slice(cut).replace(/^\r?\n\r?\n/, '');
          const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
          if (!data || data === '[DONE]') continue;
          let json;
          try { json = JSON.parse(data); } catch { continue; }
          if (json.error) { streamError = json.error.message || String(json.error); continue; }
          const delta = json.choices?.[0]?.delta || {};
          if (typeof delta.content === 'string') addText(delta.content);
          const r = delta.reasoning_content ?? delta.reasoning;
          if (typeof r === 'string') reply.reasoning += r;
          if (Array.isArray(delta.tool_calls)) delta.tool_calls.forEach(addCall);
          if (json.model && !reply.meta.model) reply.meta.model = json.model;
          paint();
        }
      }
      if (streamError && !text && !calls.length) throw Object.assign(new Error(streamError), { isApi: true });
    }
    const toolCalls = calls.filter((c) => c && c.function.name).map((c, i) => ({ ...c, id: c.id || `call_${Date.now().toString(36)}_${i}` }));
    return { text, toolCalls };
  }

  // Los modelos pequeños suelen mandar rutas de Windows sin escapar
  // ({"path":"C:\Users\..."}), que no es JSON válido: se reparan las barras
  // invertidas sueltas antes de rendirse.
  // Ojo: "C:\Users\tu\notas.md" sin escapar SÍ es JSON válido, pero \t y \n
  // se convierten en tabulador y salto de línea; por eso también se repara
  // cuando una ruta sale con caracteres de control.
  const PATH_KEYS = ['path', 'from', 'to'];
  function repairBackslashes(raw) {
    return String(raw)
      .replace(/\\\\/g, '\u0001')      // pares ya escapados
      .replace(/\\(?!")/g, '\\\\')      // cualquier barra suelta pasa a literal
      .replace(/\u0001/g, '\\\\');
  }
  // Reparación mínima: solo las barras que no forman un escape JSON válido
  // (\U, \D, \M…). Respeta \n y \t, que en el contenido suelen ser saltos reales.
  function repairInvalidEscapes(raw) {
    return String(raw)
      .replace(/\\\\/g, '\u0001')
      .replace(/\\(?!["\/bfnrtu])/g, '\\\\')
      .replace(/\\u(?![0-9a-fA-F]{4})/g, '\\\\u')
      .replace(/\u0001/g, '\\\\');
  }
  const tryJson = (s) => { try { const v = JSON.parse(s); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; } };
  function parseArgs(raw) {
    if (!raw || !String(raw).trim()) return {};
    const args = tryJson(raw) || tryJson(repairInvalidEscapes(raw));
    const brokenPath = (o) => PATH_KEYS.some((k) => typeof o[k] === 'string' && /[\b\f\n\r\t]/.test(o[k]));
    if (args && !brokenPath(args)) return args;
    // Rutas con \t, \n… convertidos en caracteres de control: tomar las rutas
    // de la reparación completa y dejar el resto (p. ej. content) como vino.
    const full = tryJson(repairBackslashes(raw));
    if (args && full) {
      for (const k of PATH_KEYS) if (typeof full[k] === 'string') args[k] = full[k];
      return args;
    }
    return args || full;
  }

  // Ejecuta una herramienta pedida por el modelo; las que modifican algo
  // esperan a que el usuario pulse Permitir. Devuelve el texto para el modelo.
  async function executeCall(call, reply, paintNow, signal) {
    const name = call.function.name;
    const args = parseArgs(call.function.arguments);
    const step = { name, args: args || {}, status: 'running' };
    reply.steps.push(step);
    if (!args) {
      step.status = 'error';
      step.error = 'El modelo envió argumentos que no se pueden interpretar.';
      paintNow();
      return JSON.stringify({ error: 'Los argumentos no son JSON válido. Escapa las barras invertidas de las rutas (C:\\\\Users\\\\...) y vuelve a intentarlo.' });
    }
    paintNow();

    try {
      if (!BridgeTools.ALL_NAMES.has(name)) throw new Error('Herramienta desconocida: ' + name);
      if (BridgeTools.WEB_NAMES.has(name) && !state.webEnabled) throw new Error('La búsqueda en internet está desactivada en Ajustes.');
      if (BridgeTools.MUTATING.has(name)) {
        step.preview = await bridgeTool(name, args, 'preview');
        step.status = 'pending';
        paintNow();
        const approved = await new Promise((resolve) => {
          state.pendingDecision = resolve;
          signal.addEventListener('abort', () => resolve(false), { once: true });
        });
        state.pendingDecision = null;
        delete step.preview;
        if (!approved) {
          step.status = 'denied';
          paintNow();
          return JSON.stringify({ error: 'El usuario ha rechazado este cambio. No lo repitas; pregúntale qué prefiere.' });
        }
        step.status = 'running';
        paintNow();
      }
      const result = name === 'web_search' ? await webSearch(args)
        : BridgeFeatures.handles(name) ? await BridgeFeatures.run(name, args, signal)
        : await bridgeTool(name, args, 'run');
      if (name === 'web_search') step.sources = (result.results || []).map((r) => ({ title: r.title, url: r.url }));
      step.status = 'ok';
      step.summary = BridgeTools.summarize(name, result);
      paintNow();
      const out = JSON.stringify(result);
      return out.length > MAX_TOOL_RESULT_CHARS ? out.slice(0, MAX_TOOL_RESULT_CHARS) + '…(recortado)' : out;
    } catch (err) {
      delete step.preview;
      step.status = 'error';
      step.error = err.message;
      paintNow();
      return JSON.stringify({ error: err.message });
    }
  }

  async function complete() {
    const history = state.messages.filter((m) => !m.isError);
    const reply = { role: 'assistant', content: '', reasoning: '', streaming: true, meta: {}, steps: [] };
    state.messages.push(reply);
    renderAll();
    scrollToBottom(true);
    const node = () => $('messages').lastElementChild;
    const index = state.messages.length - 1;
    setBusy(true);

    const system = [state.systemPrompt.trim(), BridgeTools.systemNote(state.folders, state.webEnabled), BridgeFeatures.systemNote()].filter(Boolean).join('\n\n');
    const convo = [
      { role: 'system', content: system },
      ...history.map((m) => ({ role: m.role, content: apiContent(m) })),
    ];
    const toolDefs = [...BridgeTools.defsFor({ files: state.folders.length > 0, web: state.webEnabled }), ...BridgeFeatures.defs()];

    const controller = new AbortController();
    state.controller = controller;
    const start = Date.now();
    let frame = 0;
    const paintNow = () => { cancelAnimationFrame(frame); frame = 0; const n = node(); if (n) fillAssistant(n, reply, index); scrollToBottom(); };
    const paint = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; const n = node(); if (n) fillAssistant(n, reply, index); scrollToBottom(); });
    };

    let failedRounds = 0;
    try {
      for (let round = 0; ; round++) {
        const body = { messages: convo, stream: true };
        if (toolDefs.length) { body.tools = toolDefs; body.tool_choice = 'auto'; }
        if (state.model !== 'auto') body.model = state.model;
        const { text, toolCalls } = await streamOnce(body, controller.signal, reply, paint);
        if (!toolCalls.length) break;
        if (round >= MAX_TOOL_ROUNDS) {
          reply.content += '\n\n*(He parado: se alcanzó el límite de ' + MAX_TOOL_ROUNDS + ' pasos con herramientas.)*';
          break;
        }
        convo.push({ role: 'assistant', content: text || null, tool_calls: toolCalls });
        const before = reply.steps.length;
        for (const call of toolCalls) {
          const result = await executeCall(call, reply, paintNow, controller.signal);
          convo.push({ role: 'tool', tool_call_id: call.id, content: result });
          if (controller.signal.aborted) throw new DOMException('Detenido', 'AbortError');
        }
        // Cortar si el modelo encadena rondas en las que todo falla.
        failedRounds = reply.steps.slice(before).every((s) => s.status === 'error') ? failedRounds + 1 : 0;
        if (failedRounds >= 3) {
          reply.content += (reply.content ? '\n\n' : '') + '*(He parado: el modelo ha fallado 3 veces seguidas al usar las herramientas. Prueba otra vez o elige otro modelo en el selector.)*';
          break;
        }
      }
      if (!reply.content && !reply.reasoning && !reply.steps.length) throw Object.assign(new Error('El modelo no devolvió ninguna respuesta. Prueba otra vez o elige otro modelo.'), { isApi: true });
    } catch (err) {
      if (err.name === 'AbortError') {
        if (!reply.content) reply.content = '*(Respuesta detenida)*';
      } else {
        reply.isError = !reply.steps.length;
        const msg = err.isApi ? err.message : 'No se pudo conectar con FreeLLMAPI. ¿Está arrancado?';
        reply.content = reply.isError ? msg : (reply.content ? reply.content + '\n\n' : '') + '**Error:** ' + msg;
        if (reply.isError) reply.reasoning = '';
      }
    } finally {
      cancelAnimationFrame(frame); frame = 0;
      state.pendingDecision = null;
      delete reply.streaming;
      if (!reply.reasoning) delete reply.reasoning;
      if (!reply.steps.length) delete reply.steps;
      reply.meta.latency = Date.now() - start;
      state.controller = null;
      setBusy(false);
      renderAll();
      scrollToBottom();
      await persist();
      if (usageReady) BridgeUsage.refresh(true);
    }
  }

  // ---------- Compositor ----------
  const input = $('input');
  function autoGrow() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 260) + 'px';
    updateSendState();
  }
  function updateSendState() {
    $('send').disabled = !state.busy && !input.value.trim() && !state.attachments.length;
    $('send').title = state.busy ? 'Detener' : 'Enviar';
  }
  input.addEventListener('input', autoGrow);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });
  $('composer').addEventListener('submit', (e) => { e.preventDefault(); send(); });

  // ---------- Imágenes ----------
  function readImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('No se pudo leer ' + file.name));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error(file.name + ' no es una imagen válida'));
        img.onload = () => {
          const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.width, img.height));
          if (scale === 1 && file.size < 400 * 1024) return resolve(reader.result);
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function addFiles(files) {
    for (const f of files) {
      if (!f.type.startsWith('image/')) { toast('Solo se pueden adjuntar imágenes.'); continue; }
      try { state.attachments.push({ id: Math.random().toString(36).slice(2), url: await readImage(f) }); }
      catch (err) { toast(err.message); }
    }
    renderAttachments();
    input.focus();
  }

  function renderAttachments() {
    const box = $('attachments');
    box.innerHTML = '';
    for (const a of state.attachments) {
      const d = document.createElement('div');
      d.className = 'att';
      const img = document.createElement('img'); img.src = a.url; img.alt = 'Adjunto';
      const x = document.createElement('button');
      x.type = 'button'; x.title = 'Quitar';
      x.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      x.addEventListener('click', () => { state.attachments = state.attachments.filter((y) => y.id !== a.id); renderAttachments(); });
      d.append(img, x);
      box.appendChild(d);
    }
    updateSendState();
  }

  $('attach').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', (e) => { addFiles([...e.target.files]); e.target.value = ''; });
  input.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (files.length) { e.preventDefault(); addFiles(files); }
  });
  let dragDepth = 0;
  const main = $('main');
  main.addEventListener('dragenter', (e) => { if ([...e.dataTransfer.types].includes('Files')) { dragDepth++; $('drop-hint').classList.remove('hidden'); } });
  main.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('drop-hint').classList.add('hidden'); } });
  main.addEventListener('dragover', (e) => e.preventDefault());
  main.addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; $('drop-hint').classList.add('hidden'); addFiles([...e.dataTransfer.files]); });

  // ---------- Lateral, ajustes y atajos ----------
  function setCollapsed(c) {
    $('app').classList.toggle('collapsed', c);
    $('expand').classList.toggle('hidden', !c);
    localStorage.setItem(SIDEBAR_KEY, c ? '1' : '0');
  }
  $('collapse').addEventListener('click', () => setCollapsed(true));
  $('expand').addEventListener('click', () => setCollapsed(false));
  $('new-chat').addEventListener('click', newChat);
  $('search').addEventListener('input', (e) => { state.search = e.target.value.trim(); renderConvs(); });

  // ---------- Carpetas con acceso ----------
  async function loadFolders() {
    try {
      const res = await fetch('/bridge/folders', { headers: { Authorization: 'Bearer ' + state.token } });
      const data = await res.json();
      state.folders = res.ok ? data.folders || [] : [];
    } catch {
      state.folders = [];
    }
    renderFolderChip();
  }

  function renderFolderChip() {
    const n = state.folders.length;
    $('folders-count').textContent = n ? String(n) : '';
    $('folders-chip').classList.toggle('on', n > 0);
    $('folders-chip').title = n ? 'Acceso a archivos:\n' + state.folders.join('\n') : 'Sin acceso a archivos. Pulsa para autorizar una carpeta.';
  }

  function renderFolderDraft() {
    const list = $('folder-list');
    list.innerHTML = '';
    if (!state.folderDraft.length) {
      list.innerHTML = '<div class="folder-empty">Ninguna. BridgeAI no puede ver ni tocar tus archivos.</div>';
      return;
    }
    for (const f of state.folderDraft) {
      const row = document.createElement('div');
      row.className = 'folder-row';
      const name = document.createElement('span');
      name.textContent = f;
      const x = document.createElement('button');
      x.type = 'button'; x.className = 'icon-btn'; x.title = 'Quitar acceso';
      x.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      x.addEventListener('click', () => { state.folderDraft = state.folderDraft.filter((y) => y !== f); renderFolderDraft(); });
      row.append(name, x);
      list.appendChild(row);
    }
  }

  function addFolderFromInput() {
    const v = $('folder-input').value.trim().replace(/^"(.*)"$/, '$1');
    if (!v) return;
    if (!state.folderDraft.some((f) => f.toLowerCase() === v.toLowerCase())) state.folderDraft.push(v);
    $('folder-input').value = '';
    $('settings-error').textContent = '';
    renderFolderDraft();
  }
  $('folder-add').addEventListener('click', addFolderFromInput);
  $('folder-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addFolderFromInput(); } });

  function openSettings(focusFolders) {
    $('system-prompt').value = state.systemPrompt;
    $('web-enabled').checked = state.webEnabled;
    state.folderDraft = [...state.folders];
    $('folder-input').value = '';
    $('settings-error').textContent = '';
    renderFolderDraft();
    BridgeFeatures.onSettingsOpen();
    $('settings').classList.remove('hidden');
    (focusFolders ? $('folder-input') : $('system-prompt')).focus();
  }
  $('open-settings').addEventListener('click', () => openSettings(false));
  $('folders-chip').addEventListener('click', () => openSettings(true));
  $('settings-cancel').addEventListener('click', () => $('settings').classList.add('hidden'));
  $('settings').addEventListener('click', (e) => { if (e.target.id === 'settings') $('settings').classList.add('hidden'); });
  $('settings-save').addEventListener('click', async () => {
    if ($('folder-input').value.trim()) addFolderFromInput();
    const btn = $('settings-save');
    btn.disabled = true;
    try {
      const res = await fetch('/bridge/folders', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.token },
        body: JSON.stringify({ folders: state.folderDraft }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudieron guardar las carpetas.');
      state.folders = data.folders;
      renderFolderChip();
    } catch (err) {
      $('settings-error').textContent = err.message;
      btn.disabled = false;
      return;
    }
    btn.disabled = false;
    state.systemPrompt = $('system-prompt').value;
    localStorage.setItem(SYSTEM_KEY, state.systemPrompt);
    state.webEnabled = $('web-enabled').checked;
    localStorage.setItem(WEB_KEY, state.webEnabled ? '1' : '0');
    window.BridgeTheme?.commit();
    $('settings').classList.add('hidden');
    toast('Ajustes guardados.');
  });
  $('logout').addEventListener('click', () => logout(false));

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeModelMenu(); $('settings').classList.add('hidden'); document.querySelector('.lightbox')?.remove(); }
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); newChat(); }
  });

  updateSendState();
  boot();
})();
