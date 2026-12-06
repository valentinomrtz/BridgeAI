// Actualizaciones: comprueba GitHub al entrar (como mucho cada 6 h), avisa si hay versión
// nueva y, desde Ajustes → Actualizaciones, la instala y recarga la ventana.
(function () {
  'use strict';

  Object.assign(BridgeI18n.DICT.es, {
    'upd.title': 'Actualizaciones',
    'upd.check': 'Buscar actualizaciones',
    'upd.checking': 'Buscando…',
    'upd.install': 'Actualizar ahora',
    'upd.installing': 'Descargando e instalando…',
    'upd.restarting': 'Reiniciando BridgeAI…',
    'upd.current': 'Versión instalada: {v}',
    'upd.unknown': 'desconocida',
    'upd.upToDate': 'Tienes la última versión.',
    'upd.available': 'Hay una versión nueva ({n} cambios):',
    'upd.availableOne': 'Hay una versión nueva:',
    'upd.toast': 'Hay una actualización de BridgeAI. Instálala en Ajustes → Actualizaciones.',
    'upd.badge': 'Actualización disponible',
    'upd.done': 'BridgeAI se ha actualizado.',
    'upd.timeout': 'El servidor no ha vuelto a arrancar. Cierra y abre BridgeAI.',
    'upd.note': 'Se descarga de GitHub. Tus chats, memoria, habilidades y carpetas no se tocan.',
    'upd.modeGit': 'instalación con git, rama {b}',
    'upd.modeZip': 'descarga sin git, rama {b}',
    'upd.force': 'Guardar mis cambios aparte y actualizar',
    'upd.forceConfirm': 'Los archivos modificados se guardarán aparte con «git stash» (puedes recuperarlos con «git stash pop») y se instalará la versión nueva. ¿Continuar?',
  });
  Object.assign(BridgeI18n.DICT.en, {
    'upd.title': 'Updates',
    'upd.check': 'Check for updates',
    'upd.checking': 'Checking…',
    'upd.install': 'Update now',
    'upd.installing': 'Downloading and installing…',
    'upd.restarting': 'Restarting BridgeAI…',
    'upd.current': 'Installed version: {v}',
    'upd.unknown': 'unknown',
    'upd.upToDate': 'You have the latest version.',
    'upd.available': 'A new version is available ({n} changes):',
    'upd.availableOne': 'A new version is available:',
    'upd.toast': 'A BridgeAI update is available. Install it in Settings → Updates.',
    'upd.badge': 'Update available',
    'upd.done': 'BridgeAI has been updated.',
    'upd.timeout': 'The server did not come back. Close and reopen BridgeAI.',
    'upd.note': 'Downloaded from GitHub. Your chats, memory, skills and folders are not touched.',
    'upd.modeGit': 'git install, branch {b}',
    'upd.modeZip': 'download without git, branch {b}',
    'upd.force': 'Set my changes aside and update',
    'upd.forceConfirm': 'The modified files will be saved aside with "git stash" (recover them with "git stash pop") and the new version will be installed. Continue?',
  });

  const $ = (id) => document.getElementById(id);
  const LAST_KEY = 'bridgeai.updateCheckedAt';
  const DONE_KEY = 'bridgeai.updateDone';
  const AVAIL_KEY = 'bridgeai.updateAvailable';
  let ctx = null;
  let info = null;
  let error = '';
  let phase = 'idle'; // idle | checking | installing | restarting

  async function call(method, force) {
    const res = await fetch('/bridge/update' + (force ? '?force=1' : ''), {
      method,
      headers: { Authorization: 'Bearer ' + ctx.token(), 'X-BridgeAI-Lang': BridgeI18n.lang },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
    return data;
  }

  const short = (sha) => (sha ? String(sha).slice(0, 7) : '');
  const fmtDate = (d) => { try { return d ? new Date(d).toLocaleDateString(BridgeI18n.locale, { day: 'numeric', month: 'short', year: 'numeric' }) : ''; } catch { return ''; } };

  function setBadge(on) {
    const btn = $('open-settings');
    if (!btn) return;
    let dot = btn.querySelector('.upd-dot');
    if (on && !dot) {
      dot = document.createElement('span');
      dot.className = 'upd-dot';
      btn.appendChild(dot);
    } else if (!on && dot) dot.remove();
    if (dot) dot.title = t('upd.badge');
  }

  function render() {
    const box = $('update-settings');
    if (!box) return;
    box.innerHTML = '';
    const h = document.createElement('h2');
    h.className = 'sec';
    h.textContent = t('upd.title');
    const note = document.createElement('p');
    note.className = 'muted';
    note.textContent = t('upd.note');
    box.append(h, note);

    const status = document.createElement('div');
    status.className = 'upd-status';
    if (info) {
      const cur = info.current ? short(info.current.sha) + (info.current.date ? ' · ' + fmtDate(info.current.date) : '') : t('upd.unknown');
      const line = document.createElement('div');
      line.textContent = t('upd.current', { v: cur });
      const sub = document.createElement('div');
      sub.className = 'upd-mode';
      sub.textContent = t(info.mode === 'git' ? 'upd.modeGit' : 'upd.modeZip', { b: info.branch });
      status.append(line, sub);
      if (info.available) {
        const head = document.createElement('div');
        head.className = 'upd-new';
        head.textContent = info.behind > 1 ? t('upd.available', { n: info.behind }) : t('upd.availableOne');
        const list = document.createElement('ul');
        list.className = 'upd-changes';
        for (const c of info.changes.slice(0, 12)) {
          const li = document.createElement('li');
          li.textContent = c.message;
          if (c.date) { const d = document.createElement('span'); d.textContent = fmtDate(c.date); li.appendChild(d); }
          list.appendChild(li);
        }
        status.append(head, list);
      } else {
        const ok = document.createElement('div');
        ok.className = 'upd-ok';
        ok.textContent = t('upd.upToDate');
        status.appendChild(ok);
      }
    }
    const errMsg = error || (info?.available && info.blocked) || '';
    if (errMsg) {
      const e = document.createElement('div');
      e.className = 'error-text';
      e.textContent = errMsg;
      status.appendChild(e);
    }
    if (status.childNodes.length) box.appendChild(status);

    const row = document.createElement('div');
    row.className = 'upd-actions';
    const checkBtn = document.createElement('button');
    checkBtn.type = 'button';
    checkBtn.className = 'btn ghost';
    checkBtn.textContent = phase === 'checking' ? t('upd.checking') : t('upd.check');
    checkBtn.disabled = phase !== 'idle';
    checkBtn.addEventListener('click', () => check(true));
    row.appendChild(checkBtn);
    if (info?.available && !info.blocked) {
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'btn primary';
      go.textContent = phase === 'installing' ? t('upd.installing') : phase === 'restarting' ? t('upd.restarting') : t('upd.install');
      go.disabled = phase !== 'idle';
      go.addEventListener('click', () => install(false));
      row.appendChild(go);
    } else if (info?.available && info.blocked && info.canForce) {
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'btn primary';
      go.textContent = phase === 'installing' ? t('upd.installing') : phase === 'restarting' ? t('upd.restarting') : t('upd.force');
      go.disabled = phase !== 'idle';
      go.addEventListener('click', () => { if (confirm(t('upd.forceConfirm'))) install(true); });
      row.appendChild(go);
    }
    box.appendChild(row);
  }

  async function check(manual) {
    phase = 'checking';
    error = '';
    render();
    try {
      info = await call('GET');
      localStorage.setItem(LAST_KEY, String(Date.now()));
      setBadge(info.available);
      localStorage.setItem(AVAIL_KEY, info.available ? '1' : '0');
      if (!manual && info.available) ctx.toast(t('upd.toast'), 6000);
    } catch (err) {
      if (manual) error = err.message;
    }
    phase = 'idle';
    render();
  }

  async function waitForServer() {
    const start = Date.now();
    await new Promise((r) => setTimeout(r, 1200));
    while (Date.now() - start < 60_000) {
      try {
        const r = await fetch('/freechat-health', { cache: 'no-store' });
        if (r.ok) return true;
      } catch { /* aún reiniciando */ }
      await new Promise((r) => setTimeout(r, 700));
    }
    return false;
  }

  async function install(force) {
    phase = 'installing';
    error = '';
    render();
    try {
      const res = await call('POST', force);
      if (!res.updated) { info = res.info; phase = 'idle'; setBadge(false); render(); return; }
      phase = 'restarting';
      render();
      if (await waitForServer()) {
        localStorage.setItem(DONE_KEY, '1');
        location.reload();
        return;
      }
      error = t('upd.timeout');
    } catch (err) {
      error = err.message;
    }
    phase = 'idle';
    render();
  }

  window.BridgeUpdate = {
    init(c) {
      ctx = c;
      if (localStorage.getItem(DONE_KEY)) {
        localStorage.removeItem(DONE_KEY);
        localStorage.setItem(AVAIL_KEY, '0');
        ctx.toast(t('upd.done'));
      }
      const last = Number(localStorage.getItem(LAST_KEY) || 0);
      if (Date.now() - last > 6 * 3600_000) check(false);
      else setBadge(localStorage.getItem(AVAIL_KEY) === '1');
      render();
    },
    onSettingsOpen() {
      render();
      if (!info && phase === 'idle') check(true);
    },
  };

  document.addEventListener('bridgeai:lang', () => { render(); setBadge(!!info?.available); });
})();
