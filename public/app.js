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
  const BUILTIN_AUTOS = ['auto', 'auto:fast', 'auto:coding'].map((id) => ({
    id,
    get name() { return t('model.' + id + '.name'); },
    get desc() { return t('model.' + id + '.desc'); },
  }));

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
    headers.set('X-BridgeAI-Lang', BridgeI18n.lang);
    if (state.token) headers.set('Authorization', 'Bearer ' + state.token);
    if (opts.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    const res = await fetch(path, { ...opts, headers });
    if (res.status === 401) { logout(true); throw new Error(t('err.sessionExpired')); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || t('err.http', { n: res.status }));
    return data;
  }

  function autoTitle(messages) {
    const first = messages.find((m) => m.role === 'user' && m.content.trim());
    if (!first) return messages.some((m) => m.images?.length) ? t('chat.imageTitle') : '';
    const line = first.content.trim().split('\n')[0].replace(/\s+/g, ' ');
    return line.length > 40 ? line.slice(0, 39).trimEnd() + '…' : line;
  }

  // Lo que se guarda en FreeLLMAPI: sin el estado de streaming ni los pasos de
  // herramientas (el Playground no los conoce; se guardan aparte, en local).
  function stored(messages) {
    return messages.map(({ streaming, steps, refcheck, refcheckPending, ...m }) => m);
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
        data: s.data,
        error: s.error,
      }));
    });
    if (Object.keys(mine).length) all[convId] = mine; else delete all[convId];
    try { localStorage.setItem(STEPS_KEY, JSON.stringify(all)); }
    catch { /* almacenamiento lleno: no es crítico */ }
    window.BridgeAcademic?.saveChecks(convId, messages);
  }
  function restoreSteps(convId, messages) {
    window.BridgeAcademic?.restoreChecks(convId, messages);
    const mine = readStepsStore()[convId];
    if (!mine) return;
    for (const [i, steps] of Object.entries(mine)) if (messages[i]?.role === 'assistant') messages[i].steps = steps;
  }

  function greeting() {
    const h = new Date().getHours();
    const g = t(h < 6 ? 'greet.night' : h < 14 ? 'greet.morning' : h < 21 ? 'greet.afternoon' : 'greet.night');
    return t('greet.full', { g });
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
    showLogin(expired ? t('login.expired') : '');
  }

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter || $('login-form').querySelector('button');
    btn.disabled = true;
    $('login-error').textContent = '';
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-BridgeAI-Lang': BridgeI18n.lang },
        body: JSON.stringify({ email: $('login-email').value.trim(), password: $('login-pass').value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(res.status === 401 ? t('login.badCredentials') : data?.error?.message || t('login.failed'));
      state.token = data.token;
      localStorage.setItem(TOKEN_KEY, data.token);
      $('login-pass').value = '';
      await boot();
    } catch (err) {
      $('login-error').textContent = err.message.includes('fetch') ? t('err.noUpstream') : err.message;
    } finally {
      btn.disabled = false;
    }
  });

  async function boot() {
    let status;
    try {
      status = await fetch('/api/auth/status', { headers: state.token ? { Authorization: 'Bearer ' + state.token } : {} }).then((r) => r.json());
    } catch {
      return showLogin(t('err.noUpstream'));
    }
    if (status.needsSetup) return showLogin(t('login.needsSetup'));
    if (!status.authenticated) return showLogin('');
    state.email = status.email || '';
    try {
      const key = await api('/api/settings/api-key');
      state.apiKey = key.apiKey;
    } catch (err) {
      return showLogin(t('login.keyError', { msg: err.message }));
    }
    $('login').classList.add('hidden');
    $('app').classList.remove('hidden');
    $('user-email').textContent = state.email;
    if (localStorage.getItem(SIDEBAR_KEY) === '1') setCollapsed(true);
    loadModels();
    loadFolders();
    BridgeFeatures.init({ token: () => state.token, toast });
    BridgeUpdate.init({ token: () => state.token, toast });
    window.BridgeAcademic?.init({ token: () => state.token, toast });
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
        if (!autos.some((a) => a.id === m.id)) autos.push({ id: m.id, name: m.name || m.id, desc: t('model.ownChain') });
      } else {
        concrete.push({ id: m.id, name: m.name || m.id, desc: [m.owned_by, m.context_window ? t('model.context', { n: Math.round(m.context_window / 1000) }) : ''].filter(Boolean).join(' · ') });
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
        b.className = 'm-opt' + (m.id === state.model ? ' sel' : '') + (window.BridgePrivacy?.modelBlocked(m.id) ? ' priv-untrusted' : '');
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
    group(t('model.groupAuto'), autos);
    group(t('model.groupConnected'), concrete);
    if (!box.children.length) { const e = document.createElement('div'); e.className = 'side-empty'; e.textContent = t('model.noMatch'); box.appendChild(e); }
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
      toast(t('chat.loadError', { msg: err.message }));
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
      const e = document.createElement('div'); e.className = 'side-empty'; e.textContent = q ? t('side.noResults') : t('side.noChats'); list.appendChild(e);
      return;
    }
    for (const c of convs) {
      const row = document.createElement('div');
      row.className = 'conv' + (c.id === state.activeId ? ' active' : '');
      const btn = document.createElement('button');
      btn.className = 'conv-title';
      btn.textContent = c.title || t('chat.untitled');
      btn.title = c.title || '';
      btn.addEventListener('click', () => openConv(c.id));
      const actions = document.createElement('div');
      actions.className = 'conv-actions';
      const ren = document.createElement('button');
      ren.title = t('common.rename'); ren.innerHTML = ICON_EDIT;
      ren.addEventListener('click', (e) => { e.stopPropagation(); renameConv(c, row, btn); });
      const del = document.createElement('button');
      del.title = t('common.delete'); del.innerHTML = ICON_DEL;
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
        catch (err) { toast(t('chat.renameError', { msg: err.message })); }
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
      btn.title = t('common.pressAgain');
      toast(t('chat.deleteConfirm', { title: c.title || t('chat.untitled') }));
      setTimeout(() => { delete btn.dataset.armed; btn.style.color = ''; btn.title = t('common.delete'); }, 3000);
      return;
    }
    api('/api/conversations/' + c.id, { method: 'DELETE' }).then(() => {
      state.convs = state.convs.filter((x) => x.id !== c.id);
      saveSteps(c.id, []);
      if (c.id === state.activeId) newChat(); else renderConvs();
    }).catch((err) => toast(t('chat.deleteError', { msg: err.message })));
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
      window.BridgePrivacy?.onChat(conv.id);
      if (conv.model && conv.model !== 'fusion') { state.model = conv.model; renderModelLabel(); }
      renderAll();
      renderConvs();
      scrollToBottom(true);
      $('input').focus();
    } catch (err) {
      toast(t('chat.openError', { msg: err.message }));
    }
  }

  function newChat() {
    if (state.busy) stop();
    state.activeId = null;
    state.title = '';
    state.messages = [];
    state.createPromise = null;
    window.BridgePrivacy?.onChat(null);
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
      toast(t('chat.tooBig'), 7000);
      return;
    }
    try {
      if (!state.activeId) {
        if (!state.createPromise) state.createPromise = api('/api/conversations', { method: 'POST', body: JSON.stringify(body) });
        const conv = await state.createPromise;
        state.activeId = conv.id;
        state.createPromise = null;
        window.BridgePrivacy?.onChat(conv.id, true);
      } else {
        await api('/api/conversations/' + state.activeId, { method: 'PUT', body: JSON.stringify(body) });
      }
      saveSteps(state.activeId, state.messages);
      $('chat-title').textContent = state.title;
      const existing = state.convs.find((c) => c.id === state.activeId);
      if (existing) { existing.title = state.title; existing.updatedAt = Date.now(); renderConvs(); }
      else refreshConvs();
    } catch (err) {
      toast(t('chat.saveError', { msg: err.message }));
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
        for (const src of m.images) { const img = document.createElement('img'); img.src = src; img.alt = t('chat.attachedImage'); imgs.appendChild(img); }
        el.appendChild(imgs);
      }
      if (m.content) {
        const b = document.createElement('div');
        b.className = 'bubble';
        b.textContent = m.content;
        el.appendChild(b);
      }
      window.BridgeDocs?.renderChips(el, m);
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
      s.textContent = m.streaming && !m.content ? t('chat.thinking') : t('chat.reasoning');
      const rb = document.createElement('div');
      rb.textContent = m.reasoning;
      d.append(s, rb);
      el.appendChild(d);
    }
    if (m.steps?.length) {
      const steps = document.createElement('div');
      steps.className = 'tool-steps';
      for (const s of m.steps) steps.appendChild(BridgeTools.renderStep(s, (ok) => state.pendingDecision?.(ok)));
      el.appendChild(steps);
    }
    for (const sw of m.switches || []) {
      const n = document.createElement('div');
      n.className = 'model-switch';
      n.textContent = '🔄 ' + t('chat.switchingModel') + ' ' + (sw.from ? sw.from + ' → ' : '→ ') + sw.to;
      n.title = sw.error || '';
      el.appendChild(n);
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
    window.BridgeLatex?.enhance(el, m, index);
    window.BridgeAcademic?.decorate(el, m);
    window.BridgeDocs?.decorate(el, m);
    window.BridgeResearch?.decorate(el, m);

    if (!m.streaming) {
      const meta = document.createElement('div');
      meta.className = 'meta';
      const copy = document.createElement('button');
      copy.className = 'act'; copy.title = t('common.copy'); copy.innerHTML = ICON_COPY;
      copy.addEventListener('click', () => copyText(m.content));
      meta.appendChild(copy);
      if (index === state.messages.length - 1) {
        const retry = document.createElement('button');
        retry.className = 'act'; retry.title = t('chat.regenerate'); retry.innerHTML = ICON_RETRY;
        retry.addEventListener('click', regenerate);
        meta.appendChild(retry);
      }
      const info = [m.meta?.model, m.meta?.platform, m.meta?.latency ? (m.meta.latency / 1000).toFixed(1) + ' s' : ''].filter(Boolean).join(' · ');
      if (info) { const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = info; meta.appendChild(tag); }
      el.appendChild(meta);
    }
  }

  function copyText(text) {
    navigator.clipboard.writeText(text).then(() => toast(t('common.copied'))).catch(() => toast(t('common.copyFailed')));
  }

  $('messages').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-copy-code]');
    if (btn) {
      const code = btn.closest('pre').querySelector('code').textContent;
      navigator.clipboard.writeText(code).then(() => { btn.textContent = t('common.copied'); setTimeout(() => (btn.textContent = t('common.copy')), 1500); });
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
    // Documentos adjuntos (documents.js): texto de los cortos y referencia a los largos.
    const text = window.BridgeDocs ? window.BridgeDocs.withDocs(m) : m.content;
    if (!m.images?.length) return text;
    return [
      ...(text ? [{ type: 'text', text }] : []),
      ...m.images.map((url) => ({ type: 'image_url', image_url: { url } })),
    ];
  }

  async function send() {
    if (state.busy) return stop();
    let text = $('input').value.trim();
    if (!text && !state.attachments.length && !window.BridgeDocs?.count()) return;
    if (window.BridgeDocs?.busy()) return toast(t('doc.wait'));
    // Privacidad (privacy.js): modelo de confianza, revisión por pares, adjuntos y datos personales.
    if (window.BridgePrivacy) {
      const ok = await window.BridgePrivacy.beforeSend({ text, attachments: state.attachments, model: state.model });
      if (!ok || state.busy) return;
      text = ok.text;
    }
    const userMsg = { role: 'user', content: text };
    if (state.attachments.length) userMsg.images = state.attachments.map((a) => a.url);
    window.BridgeDocs?.attachTo(userMsg);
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
    const checks = m.role === 'assistant' ? window.BridgeAcademic?.apiNote(m) || '' : '';
    if (m.role === 'assistant' && m.steps?.length) {
      const used = m.steps.map((s) => `${BridgeTools.label(s.name)} ${BridgeTools.describe(s.name, s.args)} (${t(s.status === 'ok' ? 'note.step.done' : s.status === 'denied' ? 'note.step.denied' : 'note.step.error')})`);
      return m.content + '\n\n' + t('note.toolsUsed', { list: used.join('; ') }) + checks;
    }
    return checks ? m.content + checks : toContent(m);
  }

  // Búsqueda web a través de FreeLLMAPI (Parallel, Keenable, Tavily…).
  async function webSearch({ query, max_results = 6, topic }) {
    if (!query || !String(query).trim()) throw new Error(t('err.noQuery'));
    const body = { query: String(query).trim().slice(0, 400), max_results: Math.max(1, Math.min(Number(max_results) || 6, 10)) };
    if (topic === 'news') body.topic = 'news';
    const res = await fetch('/v1/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.apiKey, 'X-BridgeAI-Lang': BridgeI18n.lang },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || t('err.http', { n: res.status });
      throw new Error(/no search engine/i.test(msg)
        ? t('err.noSearchEngine')
        : msg.replace(/^search error:\s*/i, t('err.searchPrefix')));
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
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.token, 'X-BridgeAI-Lang': BridgeI18n.lang },
      body: JSON.stringify({ name, args, mode }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t('err.http', { n: res.status }));
    return data.result;
  }

  // Una llamada a /v1/chat/completions. Va añadiendo el texto a `reply` y
  // devuelve las herramientas que el modelo haya pedido.
  async function streamOnce(body, signal, reply, paint) {
    const res = await fetch('/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.apiKey, 'X-BridgeAI-Lang': BridgeI18n.lang },
      body: JSON.stringify(body),
      signal,
    });
    const routed = res.headers.get('X-Routed-Via');
    if (routed) { reply.meta.platform = routed.split('/')[0]; reply.meta.model = routed.split('/').slice(1).join('/'); }
    // Chat confidencial: cortar si respondió un proveedor que no es de confianza.
    const privRoute = res.ok && window.BridgePrivacy?.checkRoute(reply.meta);
    if (privRoute) { res.body?.cancel().catch(() => {}); throw Object.assign(new Error(privRoute), { isApi: true, noFallback: true }); }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw Object.assign(new Error(err?.error?.message || t('err.httpFull', { n: res.status })), { isApi: true });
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
      step.error = t('err.badArgs');
      paintNow();
      return JSON.stringify({ error: t('err.badArgsModel') });
    }
    paintNow();

    try {
      if (!BridgeTools.ALL_NAMES.has(name)) throw new Error(t('err.unknownTool', { name }));
      if (BridgeTools.WEB_NAMES.has(name) && !state.webEnabled) throw new Error(t('err.webOff'));
      const privBlock = window.BridgePrivacy?.blockTool(name);
      if (privBlock) throw new Error(privBlock);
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
          return JSON.stringify({ error: t('err.userDenied') });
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
      const data = window.BridgeAcademic?.stepData(name, result);
      if (data) step.data = data;
      paintNow();
      const out = JSON.stringify(result);
      return out.length > MAX_TOOL_RESULT_CHARS ? out.slice(0, MAX_TOOL_RESULT_CHARS) + t('note.truncated') : out;
    } catch (err) {
      delete step.preview;
      step.status = 'error';
      step.error = err.message;
      paintNow();
      return JSON.stringify({ error: err.message });
    }
  }

  // ---------- Cambio automático de modelo ----------
  // Si un modelo falla antes de escribir nada (el error rojo), se avisa con
  // «Cambiando de modelo…» y se repite la misma petición con otro modelo disponible.
  const MAX_MODEL_SWITCHES = 4;
  const sameModel = (a, b) => !!a && !!b && (a === b || a.endsWith('/' + b) || b.endsWith('/' + a));
  function nextModel(tried) {
    return state.models.find((m) => m.id && !m.id.startsWith('auto') && m.id !== 'fusion'
      && !tried.some((x) => sameModel(x, m.id))
      && !window.BridgePrivacy?.modelBlocked?.(m.id) && !window.BridgePrivacy?.modelError?.(m.id))?.id || null;
  }
  // Llama al modelo y, si falla sin haber respondido, prueba con el siguiente.
  async function streamWithFallback(body, signal, reply, paint, paintNow, tried) {
    for (;;) {
      const lenBefore = reply.content.length;
      try {
        return await streamOnce(body, signal, reply, paint);
      } catch (err) {
        if (err.name === 'AbortError' || !err.isApi || err.noFallback || reply.content.length !== lenBefore) throw err;
        const failed = reply.meta.model || body.model || state.model;
        if (failed && !tried.includes(failed)) tried.push(failed);
        if (body.model && !tried.includes(body.model)) tried.push(body.model);
        const next = (reply.switches?.length || 0) < MAX_MODEL_SWITCHES ? nextModel(tried) : null;
        if (!next) throw err;
        (reply.switches ||= []).push({ from: failed && !String(failed).startsWith('auto') ? modelName(failed) : '', to: modelName(next), error: err.message });
        reply.meta = {};
        body.model = next;
        tried.push(next);
        paintNow();
      }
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

    // Chat confidencial (privacy.js): sin internet ni memoria.
    const priv = !!window.BridgePrivacy?.isConfidential();
    const web = state.webEnabled && !priv;
    const system = [state.systemPrompt.trim(), BridgeTools.systemNote(state.folders, web), BridgeFeatures.systemNote({ noMemory: priv }), window.BridgeAcademic?.systemNote(web), window.BridgeLatex?.systemNote()].filter(Boolean).join('\n\n');
    const convo = [
      { role: 'system', content: system },
      ...history.map((m) => ({ role: m.role, content: apiContent(m) })),
    ];
    const toolDefs = [...BridgeTools.defsFor({ files: state.folders.length > 0, web }), ...BridgeFeatures.defs({ noMemory: priv }), ...(window.BridgeAcademic?.defs(web) || []), ...(window.BridgeDocs?.defs(history) || [])];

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
    const tried = state.model && !state.model.startsWith('auto') ? [state.model] : [];
    try {
      // Modo Investigación (research.js): canal guiado por el cliente en vez del bucle de herramientas.
      if (window.BridgeResearch?.claims(history)) await window.BridgeResearch.run({ reply, history, signal: controller.signal, paint, paintNow, web, model: state.model });
      else for (let round = 0; ; round++) {
        const body = { messages: convo, stream: true };
        if (toolDefs.length) { body.tools = toolDefs; body.tool_choice = 'auto'; }
        // Tras un cambio automático, el resto de rondas sigue con el modelo que funcionó.
        const switched = reply.switches?.length ? tried[tried.length - 1] : null;
        if (switched) body.model = switched;
        else if (state.model !== 'auto') body.model = state.model;
        const privModel = window.BridgePrivacy?.modelError(body.model || state.model);
        if (privModel) throw Object.assign(new Error(privModel), { isApi: true, noFallback: true });
        const { text, toolCalls } = await streamWithFallback(body, controller.signal, reply, paint, paintNow, tried);
        if (!toolCalls.length) break;
        if (round >= MAX_TOOL_ROUNDS) {
          reply.content += '\n\n' + t('chat.maxRounds', { n: MAX_TOOL_ROUNDS });
          break;
        }
        convo.push({ role: 'assistant', content: text || null, tool_calls: toolCalls });
        const before = reply.steps.length;
        for (const call of toolCalls) {
          const result = await executeCall(call, reply, paintNow, controller.signal);
          window.BridgeProvenance?.recordStep?.(reply, reply.steps[reply.steps.length - 1]);
          convo.push({ role: 'tool', tool_call_id: call.id, content: result });
          if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        }
        // Cortar si el modelo encadena rondas en las que todo falla.
        failedRounds = reply.steps.slice(before).every((s) => s.status === 'error') ? failedRounds + 1 : 0;
        if (failedRounds >= 3) {
          reply.content += (reply.content ? '\n\n' : '') + t('chat.failedRounds');
          break;
        }
      }
      if (!reply.content && !reply.reasoning && !reply.steps.length) throw Object.assign(new Error(t('err.emptyReply')), { isApi: true });
      // Modelo fijado que ha fallado: el selector se queda con el que sí ha respondido.
      if (reply.switches?.length && state.model && !state.model.startsWith('auto')) {
        state.model = tried[tried.length - 1];
        localStorage.setItem(MODEL_KEY, state.model);
        renderModelLabel();
        if (state.activeId) api('/api/conversations/' + state.activeId, { method: 'PUT', body: JSON.stringify({ model: state.model }) }).catch(() => {});
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        if (!reply.content) reply.content = t('chat.stopped');
      } else {
        reply.isError = !reply.steps.length;
        const msg = err.isApi ? err.message : t('err.noUpstream');
        reply.content = reply.isError ? msg : (reply.content ? reply.content + '\n\n' : '') + t('chat.errorLabel') + ' ' + msg;
        if (reply.isError) reply.reasoning = '';
      }
    } finally {
      cancelAnimationFrame(frame); frame = 0;
      state.pendingDecision = null;
      delete reply.streaming;
      if (!reply.reasoning) delete reply.reasoning;
      if (!reply.steps.length) delete reply.steps;
      reply.meta.latency = Date.now() - start;
      window.BridgeProvenance?.finish?.(reply);
      state.controller = null;
      setBusy(false);
      renderAll();
      scrollToBottom();
      await persist();
      // Comprobación automática de las referencias de la respuesta (no bloquea).
      window.BridgeAcademic?.afterReply(reply, { index, convId: state.activeId, webEnabled: web });
      // Título que sintetiza la conversación (solo tras la primera respuesta; no bloquea).
      window.BridgeTitles?.afterReply({
        state, api, autoTitle, stored,
        onTitle: (title) => {
          state.title = title;
          $('chat-title').textContent = title;
          const c = state.convs.find((x) => x.id === state.activeId);
          if (c) { c.title = title; renderConvs(); } else refreshConvs();
        },
      }, reply);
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
    $('send').disabled = !state.busy && !input.value.trim() && !state.attachments.length && !window.BridgeDocs?.count();
    $('send').title = t(state.busy ? 'composer.stop' : 'composer.send');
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
      reader.onerror = () => reject(new Error(t('img.readError', { name: file.name })));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error(t('img.invalid', { name: file.name })));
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
      if (window.BridgeDocs?.accepts(f)) { window.BridgeDocs.add(f); continue; }
      if (!f.type.startsWith('image/')) { toast(t('img.onlyImages')); continue; }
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
      const img = document.createElement('img'); img.src = a.url; img.alt = t('composer.attachment');
      const x = document.createElement('button');
      x.type = 'button'; x.title = t('common.remove');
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
      const res = await fetch('/bridge/folders', { headers: { Authorization: 'Bearer ' + state.token, 'X-BridgeAI-Lang': BridgeI18n.lang } });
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
    $('folders-chip').title = n ? t('folders.chipOn') + '\n' + state.folders.join('\n') : t('folders.chipOff');
  }

  function renderFolderDraft() {
    const list = $('folder-list');
    list.innerHTML = '';
    if (!state.folderDraft.length) {
      const e = document.createElement('div'); e.className = 'folder-empty'; e.textContent = t('folders.none'); list.appendChild(e);
      return;
    }
    for (const f of state.folderDraft) {
      const row = document.createElement('div');
      row.className = 'folder-row';
      const name = document.createElement('span');
      name.textContent = f;
      const x = document.createElement('button');
      x.type = 'button'; x.className = 'icon-btn'; x.title = t('folders.remove');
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
    $('lang-select').value = BridgeI18n.lang;
    $('system-prompt').value = state.systemPrompt;
    $('web-enabled').checked = state.webEnabled;
    state.folderDraft = [...state.folders];
    $('folder-input').value = '';
    $('settings-error').textContent = '';
    renderFolderDraft();
    BridgeFeatures.onSettingsOpen();
    BridgeUpdate.onSettingsOpen();
    window.BridgeAcademic?.onSettingsOpen();
    window.BridgePrivacy?.onSettingsOpen();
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
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.token, 'X-BridgeAI-Lang': BridgeI18n.lang },
        body: JSON.stringify({ folders: state.folderDraft }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t('folders.saveError'));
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
    toast(t('settings.saved'));
  });
  $('logout').addEventListener('click', () => logout(false));

  // ---------- Idioma ----------
  $('lang-select').value = BridgeI18n.lang;
  $('lang-select').addEventListener('change', (e) => BridgeI18n.set(e.target.value));
  // Cambio de idioma en caliente: se vuelve a pintar todo lo que se construye por JS.
  document.addEventListener('bridgeai:lang', () => {
    $('lang-select').value = BridgeI18n.lang;
    $('greeting').textContent = greeting();
    if (!state.token) return;
    renderConvs();
    renderAll();
    renderModelLabel();
    renderFolderChip();
    if (!$('settings').classList.contains('hidden')) renderFolderDraft();
    if (!$('model-menu').classList.contains('hidden')) renderModelMenu();
    updateSendState();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeModelMenu(); $('settings').classList.add('hidden'); document.querySelector('.lightbox')?.remove(); }
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); newChat(); }
  });

  $('greeting').textContent = greeting();
  updateSendState();
  boot();
})();
