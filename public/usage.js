// Indicador de consumo del modelo en uso (arriba a la derecha) y su detalle.
// Usa los mismos datos que el panel de FreeLLMAPI.
(function () {
  'use strict';

  let ctx = null;          // { token, getCurrent }
  let cache = null;        // { at, rate, tokens, day, month }
  const TTL = 15_000;

  const $ = (id) => document.getElementById(id);
  const fmt = (n) => (n == null ? '—' : n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'K' : Number(n).toLocaleString(BridgeI18n.locale));
  const PLATFORMS = { google: 'Google', groq: 'Groq', openrouter: 'OpenRouter', cerebras: 'Cerebras', mistral: 'Mistral', nvidia: 'NVIDIA', github: 'GitHub Models', cloudflare: 'Cloudflare', cohere: 'Cohere', sambanova: 'SambaNova', together: 'Together', huggingface: 'Hugging Face', custom: '' };
  const platformName = (p) => (p === 'custom' ? t('usage.custom') : PLATFORMS[p]) || (p ? p.charAt(0).toUpperCase() + p.slice(1) : '');

  async function get(path) {
    const res = await fetch(path, { headers: { Authorization: 'Bearer ' + ctx.token() } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  async function load(force) {
    if (!force && cache && Date.now() - cache.at < TTL) return cache;
    const [rate, tokens, day, month] = await Promise.all([
      get('/api/fallback/rate-limit-usage').catch(() => []),
      get('/api/fallback/token-usage').catch(() => ({ models: [] })),
      get('/api/analytics/by-model?range=24h').catch(() => []),
      get('/api/analytics/by-model?range=30d').catch(() => []),
    ]);
    cache = { at: Date.now(), rate: Array.isArray(rate) ? rate : rate.rows || [], tokens: tokens.models || [], day, month };
    return cache;
  }

  const sameModel = (a, platform, modelId) => a.modelId === modelId && (!platform || a.platform === platform);

  // Todo lo que se sabe de un modelo concreto.
  function info(data, platform, modelId) {
    const rate = data.rate.filter((r) => sameModel(r, platform, modelId));
    const tok = data.tokens.filter((t) => sameModel(t, platform, modelId));
    const day = data.day.filter((d) => sameModel(d, platform, modelId));
    const month = data.month.filter((d) => sameModel(d, platform, modelId));
    if (!rate.length && !tok.length && !day.length && !month.length) return null;
    // Si hay varias filas (mismo modelo en varias plataformas), la más apretada.
    const pick = (list, key) => list.map((r) => r[key]).filter(Boolean).sort((a, b) => b.used / b.limit - a.used / a.limit)[0] || null;
    const sum = (list, key) => list.reduce((s, r) => s + (r[key] || 0), 0);
    return {
      platform: platform || rate[0]?.platform || tok[0]?.platform || day[0]?.platform,
      modelId,
      name: tok[0]?.displayName || day[0]?.displayName || modelId,
      rpd: pick(rate, 'rpd'),
      rpm: pick(rate, 'rpm'),
      tpm: pick(rate, 'tpm'),
      monthUsed: sum(tok, 'used'),
      monthBudget: sum(tok, 'budget'),
      tpdLimit: tok[0]?.tpdLimit ?? null,
      dayRequests: sum(day, 'requests'),
      dayTokens: sum(day, 'totalInputTokens') + sum(day, 'totalOutputTokens'),
      monthRequests: sum(month, 'requests'),
      monthTokensIn: sum(month, 'totalInputTokens'),
      monthTokensOut: sum(month, 'totalOutputTokens'),
      monthCost: month.reduce((s, r) => s + (r.estimatedCost || 0), 0),
    };
  }

  // Fracción "principal" que resume el modelo: lo más cerca de agotarse.
  function mainFraction(i) {
    const parts = [];
    if (i.rpd?.limit) parts.push(i.rpd.used / i.rpd.limit);
    if (i.tpdLimit) parts.push(i.dayTokens / i.tpdLimit);
    if (i.monthBudget) parts.push(i.monthUsed / i.monthBudget);
    return parts.length ? Math.max(...parts) : null;
  }

  const level = (f) => (f == null ? '' : f >= 0.95 ? 'crit' : f >= 0.8 ? 'warn' : '');

  function ring(f) {
    const pct = f == null ? 0 : Math.min(1, f);
    const c = 2 * Math.PI * 7;
    return `<svg class="u-ring ${level(f)}" viewBox="0 0 18 18"><circle cx="9" cy="9" r="7" class="u-ring-bg"/><circle cx="9" cy="9" r="7" class="u-ring-fg" stroke-dasharray="${(pct * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 9 9)"/></svg>`;
  }

  function bar(label, used, limit, extra) {
    const row = document.createElement('div');
    row.className = 'u-row';
    const f = limit ? used / limit : null;
    const top = document.createElement('div');
    top.className = 'u-row-top';
    const l = document.createElement('span'); l.textContent = label;
    const v = document.createElement('span'); v.className = 'u-val';
    v.textContent = limit ? `${fmt(used)} / ${fmt(limit)}` : fmt(used);
    top.append(l, v);
    row.appendChild(top);
    if (limit) {
      const b = document.createElement('div');
      b.className = 'u-bar ' + level(f);
      const fill = document.createElement('i');
      fill.style.width = Math.min(100, f * 100).toFixed(1) + '%';
      b.appendChild(fill);
      row.appendChild(b);
    }
    if (extra) { const e = document.createElement('div'); e.className = 'u-extra'; e.textContent = extra; row.appendChild(e); }
    return row;
  }

  function section(title) {
    const s = document.createElement('div');
    s.className = 'u-sec';
    const h = document.createElement('div'); h.className = 'u-sec-title'; h.textContent = title;
    s.appendChild(h);
    return s;
  }

  function renderDetail(i) {
    const box = document.createElement('div');
    const head = document.createElement('div');
    head.className = 'u-head';
    const n = document.createElement('div'); n.className = 'u-name'; n.textContent = i.name;
    const p = document.createElement('div'); p.className = 'u-plat'; p.textContent = platformName(i.platform) + (i.name !== i.modelId ? ' · ' + i.modelId : '');
    head.append(n, p);
    box.appendChild(head);

    const today = section(t('usage.today'));
    if (i.rpd) today.appendChild(bar(t('usage.reqDay'), i.rpd.used, i.rpd.limit));
    else today.appendChild(bar(t('usage.req24'), i.dayRequests, null, t('usage.noDailyLimit')));
    today.appendChild(bar(t('usage.tok24'), i.dayTokens, i.tpdLimit));
    if (i.rpm) today.appendChild(bar(t('usage.reqMin'), i.rpm.used, i.rpm.limit));
    if (i.tpm) today.appendChild(bar(t('usage.tokMin'), i.tpm.used, i.tpm.limit));
    box.appendChild(today);

    const month = section(t('usage.month'));
    if (i.monthBudget) month.appendChild(bar(t('usage.tokMonth'), i.monthUsed, i.monthBudget));
    month.appendChild(bar(t('usage.last30'), i.monthRequests, null,
      t('usage.tokensInOut', { i: fmt(i.monthTokensIn), o: fmt(i.monthTokensOut) }) +
      (i.monthCost >= 0.01 ? ' · ' + t('usage.paidCost', { cost: i.monthCost.toLocaleString(BridgeI18n.locale, { style: 'currency', currency: 'USD' }) }) : '')));
    box.appendChild(month);
    return box;
  }

  function renderAutoSummary(data) {
    const box = document.createElement('div');
    const head = document.createElement('div');
    head.className = 'u-head';
    const n = document.createElement('div'); n.className = 'u-name'; n.textContent = t('model.auto');
    const p = document.createElement('div'); p.className = 'u-plat'; p.textContent = t('usage.autoIntro');
    head.append(n, p);
    box.appendChild(head);
    const top = [...data.day].sort((a, b) => b.requests - a.requests).slice(0, 5);
    const sec = section(t('usage.today'));
    if (!top.length) {
      const e = document.createElement('div'); e.className = 'u-extra'; e.textContent = t('usage.noneToday');
      sec.appendChild(e);
    }
    for (const r of top) {
      const i = info(data, r.platform, r.modelId);
      if (i?.rpd) sec.appendChild(bar(`${i.name} · ${platformName(i.platform)}`, i.rpd.used, i.rpd.limit));
      else sec.appendChild(bar(`${r.displayName || r.modelId} · ${platformName(r.platform)}`, r.requests, null));
    }
    box.appendChild(sec);
    return box;
  }

  async function refresh(force) {
    if (!ctx) return;
    const pill = $('usage-pill');
    const cur = ctx.getCurrent();
    let data;
    try { data = await load(force); } catch { pill.classList.add('hidden'); return; }
    pill.classList.remove('hidden');
    const label = $('usage-label');
    if (!cur.modelId) {
      label.textContent = t('model.auto');
      $('usage-ring').innerHTML = ring(null);
      pill.title = t('usage.pillAuto');
      return;
    }
    const i = info(data, cur.platform, cur.modelId);
    const f = i ? mainFraction(i) : null;
    $('usage-ring').innerHTML = ring(f);
    const short = (i?.name || cur.modelId).replace(/^.*\//, '');
    label.textContent = i?.rpd ? t('usage.pillRpd', { name: short, used: fmt(i.rpd.used), limit: fmt(i.rpd.limit) }) : f != null ? `${short} · ${Math.round(f * 100)}%` : short;
    pill.title = t('usage.pillOf', { name: i?.name || cur.modelId });
  }

  async function openPopover() {
    const pop = $('usage-pop');
    if (!pop.classList.contains('hidden')) { pop.classList.add('hidden'); return; }
    const body = $('usage-body');
    body.innerHTML = '<div class="u-extra"></div>';
    body.firstChild.textContent = t('usage.loading');
    pop.classList.remove('hidden');
    try {
      const data = await load(true);
      const cur = ctx.getCurrent();
      const i = cur.modelId ? info(data, cur.platform, cur.modelId) : null;
      body.innerHTML = '';
      if (i) body.appendChild(renderDetail(i));
      else if (cur.modelId) {
        const e = document.createElement('div'); e.className = 'u-extra';
        e.textContent = t('usage.noData', { id: cur.modelId });
        body.appendChild(e);
      } else body.appendChild(renderAutoSummary(data));
      refresh(false);
    } catch (err) {
      body.innerHTML = '';
      const e = document.createElement('div'); e.className = 'u-extra'; e.textContent = t('usage.readError', { msg: err.message });
      body.appendChild(e);
    }
  }

  function init(options) {
    ctx = options;
    $('usage-pill').addEventListener('click', (e) => { e.stopPropagation(); openPopover(); });
    $('usage-pop').addEventListener('click', (e) => e.stopPropagation());
    document.addEventListener('click', () => $('usage-pop').classList.add('hidden'));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('usage-pop').classList.add('hidden'); });
    $('usage-open-panel').addEventListener('click', () => window.open('http://localhost:3001/analytics', '_blank'));
  }

  document.addEventListener('bridgeai:lang', () => {
    if (!ctx) return;
    if (!$('usage-pop').classList.contains('hidden')) openPopover().then(openPopover); // recarga el detalle
    refresh(false);
  });

  window.BridgeUsage = { init, refresh };
})();
