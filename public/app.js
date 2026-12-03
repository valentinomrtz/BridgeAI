// BridgeAI: chat propio sobre FreeLLMAPI. Comparte las conversaciones del Playground
// (/api/conversations) y envía los mensajes a /v1/chat/completions con streaming.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const TOKEN_KEY = 'bridgeai.token';
  const SYSTEM_KEY = 'bridgeai.systemPrompt';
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

  function stored(messages) {
    return messages.map(({ streaming, ...m }) => m);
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

  function renderModelLabel() {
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
    const body = document.createElement('div');
    body.className = 'body';
    if (m.isError) body.textContent = m.content;
    else if (m.streaming && !m.content && !m.reasoning) body.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
    else body.innerHTML = window.renderMarkdown(m.content);
    if (m.streaming && m.content) {
      const last = body.lastElementChild;
      (last && /^(P|LI|H\d)$/.test(last.tagName) ? last : body).classList.add('cursor');
    }
    el.appendChild(body);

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

  function setBusy(b) {
    state.busy = b;
    $('app').classList.toggle('busy', b);
    updateSendState();
  }

  function stop() {
    state.controller?.abort();
  }

  async function complete() {
    const history = state.messages.filter((m) => !m.isError);
    const reply = { role: 'assistant', content: '', reasoning: '', streaming: true, meta: {} };
    state.messages.push(reply);
    renderAll();
    scrollToBottom(true);
    const node = () => $('messages').lastElementChild;
    const index = state.messages.length - 1;
    setBusy(true);

    const body = {
      messages: [
        ...(state.systemPrompt.trim() ? [{ role: 'system', content: state.systemPrompt.trim() }] : []),
        ...history.map((m) => ({ role: m.role, content: toContent(m) })),
      ],
      stream: true,
    };
    if (state.model !== 'auto') body.model = state.model;

    const controller = new AbortController();
    state.controller = controller;
    const start = Date.now();
    let frame = 0;
    const paint = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; const n = node(); if (n) fillAssistant(n, reply, index); scrollToBottom(); });
    };

    try {
      const res = await fetch('/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.apiKey },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const routed = res.headers.get('X-Routed-Via');
      if (routed) { reply.meta.platform = routed.split('/')[0]; reply.meta.model = routed.split('/').slice(1).join('/'); }
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw Object.assign(new Error(err?.error?.message || 'Error HTTP ' + res.status), { isApi: true });
      }
      const type = res.headers.get('Content-Type') || '';
      if (!type.includes('text/event-stream')) {
        const data = await res.json();
        reply.content = data.choices?.[0]?.message?.content ?? '';
        reply.reasoning = data.choices?.[0]?.message?.reasoning_content || '';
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
            if (typeof delta.content === 'string') reply.content += delta.content;
            const r = delta.reasoning_content ?? delta.reasoning;
            if (typeof r === 'string') reply.reasoning += r;
            if (json.model && !reply.meta.model) reply.meta.model = json.model;
            paint();
          }
        }
        if (streamError && !reply.content) throw Object.assign(new Error(streamError), { isApi: true });
      }
      if (!reply.content && !reply.reasoning) throw Object.assign(new Error('El modelo no devolvió ninguna respuesta. Prueba otra vez o elige otro modelo.'), { isApi: true });
    } catch (err) {
      if (err.name === 'AbortError') {
        if (!reply.content) reply.content = '*(Respuesta detenida)*';
      } else {
        reply.isError = true;
        reply.content = err.isApi ? err.message : 'No se pudo conectar con FreeLLMAPI. ¿Está arrancado?';
        reply.reasoning = '';
      }
    } finally {
      cancelAnimationFrame(frame); frame = 0;
      delete reply.streaming;
      if (!reply.reasoning) delete reply.reasoning;
      reply.meta.latency = Date.now() - start;
      state.controller = null;
      setBusy(false);
      renderAll();
      scrollToBottom();
      await persist();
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

  $('open-settings').addEventListener('click', () => {
    $('system-prompt').value = state.systemPrompt;
    $('settings').classList.remove('hidden');
    $('system-prompt').focus();
  });
  $('settings-cancel').addEventListener('click', () => $('settings').classList.add('hidden'));
  $('settings').addEventListener('click', (e) => { if (e.target.id === 'settings') $('settings').classList.add('hidden'); });
  $('settings-save').addEventListener('click', () => {
    state.systemPrompt = $('system-prompt').value;
    localStorage.setItem(SYSTEM_KEY, state.systemPrompt);
    $('settings').classList.add('hidden');
    toast(state.systemPrompt.trim() ? 'Instrucciones guardadas: se aplican a todos los chats.' : 'Instrucciones borradas.');
  });
  $('logout').addEventListener('click', () => logout(false));

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeModelMenu(); $('settings').classList.add('hidden'); document.querySelector('.lightbox')?.remove(); }
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); newChat(); }
  });

  updateSendState();
  boot();
})();
