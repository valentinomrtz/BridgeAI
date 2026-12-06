// «Avisar de un fallo»: abre un issue de GitHub ya rellenado con la versión, el sistema y las
// últimas líneas del registro del servidor (sin claves ni emails). Nunca incluye chats.
(function () {
  'use strict';

  const REPO = 'valentinomrtz/BridgeAI';
  const MAX_URL = 7000; // GitHub rechaza URLs demasiado largas

  Object.assign(BridgeI18n.DICT.es, {
    'rep.title': 'Avisar de un fallo',
    'rep.note': 'Abre una página de GitHub con el aviso ya escrito: versión, sistema y las últimas líneas del registro, sin claves ni conversaciones. Puedes revisarlo y editarlo antes de enviarlo.',
    'rep.btn': 'Avisar de un fallo',
    'rep.working': 'Preparando…',
    'rep.what': 'Qué ha pasado',
    'rep.what.hint': '(describe aquí qué hacías y qué esperabas)',
    'rep.env': 'Entorno',
    'rep.version': 'Versión',
    'rep.system': 'Sistema',
    'rep.language': 'Idioma',
    'rep.theme': 'Tema',
    'rep.log': 'Últimas líneas del registro (sin claves)',
    'rep.unknown': 'desconocida',
    'rep.nolog': '(no disponible)',
    'rep.title.prefix': 'Fallo: ',
  });
  Object.assign(BridgeI18n.DICT.en, {
    'rep.title': 'Report a problem',
    'rep.note': 'Opens a GitHub page with the report already written: version, system and the last log lines, without keys or conversations. You can review and edit it before sending.',
    'rep.btn': 'Report a problem',
    'rep.working': 'Preparing…',
    'rep.what': 'What happened',
    'rep.what.hint': '(describe what you were doing and what you expected)',
    'rep.env': 'Environment',
    'rep.version': 'Version',
    'rep.system': 'System',
    'rep.language': 'Language',
    'rep.theme': 'Theme',
    'rep.log': 'Last log lines (keys removed)',
    'rep.unknown': 'unknown',
    'rep.nolog': '(not available)',
    'rep.title.prefix': 'Bug: ',
  });

  const t = (k) => BridgeI18n.t(k);
  let busy = false;

  async function api(path, ms) {
    const token = localStorage.getItem('bridgeai.token');
    if (!token) throw new Error('no session');
    const res = await fetch(path, {
      headers: { Authorization: 'Bearer ' + token, 'X-BridgeAI-Lang': BridgeI18n.lang },
      signal: AbortSignal.timeout(ms),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  // Por si el servidor no ha filtrado algo: quita lo que parezca una clave, token o email.
  function scrub(s) {
    return String(s)
      .replace(/Bearer\s+[\w.~+\/=-]+/gi, 'Bearer [oculto]')
      .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
      .replace(/\b[A-Fa-f0-9]{32,}\b|\b[\w-]{40,}\b/g, '[oculto]');
  }

  async function build() {
    let version = t('rep.unknown');
    try {
      const u = await api('/bridge/update', 10000);
      if (u?.current?.sha) version = String(u.current.sha).slice(0, 7) + (u.current.date ? ' (' + String(u.current.date).slice(0, 10) + ')' : '');
    } catch { /* sin conexión o sin sesión */ }
    let log = t('rep.nolog');
    try {
      const d = await api('/bridge/logtail', 5000);
      if (Array.isArray(d?.lines) && d.lines.length) log = d.lines.slice(-40).map(scrub).join('\n');
    } catch { /* sin registro */ }
    const theme = window.BridgeTheme?.current || document.documentElement.getAttribute('data-theme') || '';
    const head = [
      '## ' + t('rep.what'),
      t('rep.what.hint'),
      '',
      '## ' + t('rep.env'),
      '- ' + t('rep.version') + ': ' + version,
      '- ' + t('rep.system') + ': ' + navigator.userAgent,
      '- ' + t('rep.language') + ': ' + BridgeI18n.lang,
      '- ' + t('rep.theme') + ': ' + theme,
      '',
      '## ' + t('rep.log'),
    ].join('\n');
    const mk = (l) => head + '\n```\n' + l + '\n```\n';
    const title = t('rep.title.prefix');
    const base = 'https://github.com/' + REPO + '/issues/new?title=' + encodeURIComponent(title) + '&body=';
    // Recorta el registro por el principio hasta que la URL quepa.
    let lines = log.split('\n');
    let body = mk(lines.join('\n'));
    while (lines.length > 1 && (base + encodeURIComponent(body)).length > MAX_URL) {
      lines = lines.slice(Math.ceil(lines.length / 4));
      body = mk(lines.join('\n'));
    }
    return base + encodeURIComponent(body);
  }

  async function open() {
    if (busy) return;
    busy = true;
    render();
    try {
      const url = await build();
      window.open(url, '_blank', 'noopener');
    } finally {
      busy = false;
      render();
    }
  }

  function render() {
    const box = document.getElementById('report-settings');
    if (!box) return;
    box.innerHTML = '';
    const h = document.createElement('h2');
    h.className = 'sec';
    h.textContent = t('rep.title');
    const note = document.createElement('p');
    note.className = 'muted';
    note.textContent = t('rep.note');
    const row = document.createElement('div');
    row.className = 'upd-actions';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'report-btn';
    btn.className = 'btn ghost';
    btn.textContent = busy ? t('rep.working') : t('rep.btn');
    btn.disabled = busy;
    btn.addEventListener('click', open);
    row.appendChild(btn);
    box.append(h, note, row);
  }

  window.BridgeReport = { render, build, scrub };
  render();
  document.addEventListener('bridgeai:lang', render);
})();
