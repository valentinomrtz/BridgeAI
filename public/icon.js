/* Icono de BridgeAI con los colores del tema: favicon de la ventana y, en Windows, icono de los accesos directos. */
(function () {
  const PREF = 'bridgeai.deskicon', SYNCED = 'bridgeai.deskicon.synced', TOKEN = 'bridgeai.token';
  const SIZES = [256, 48, 32, 16];
  const lum = (h) => { const c = [1, 3, 5].map((i) => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const themeOf = (id) => (window.BridgeTheme?.themes || []).find((t) => t.id === id);

  // Temas oscuros: fondo del tema con la estrella en el acento (como el icono original).
  // Temas claros: fondo en el acento y la estrella en el color (fondo o texto) que más contraste da.
  function colors(t) {
    if (lum(t.bg) < 0.25) return { bg: t.bg, fg: t.accent };
    return { bg: t.accent, fg: contrast(t.accent, t.bg) >= contrast(t.accent, t.text) ? t.bg : t.text };
  }
  function svg(id) {
    const c = colors(themeOf(id) || window.BridgeTheme.themes[0]);
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="' + c.bg + '"/><g fill="' + c.fg + '"><path d="M32 10l4.5 13.2L50 27l-13.5 3.8L32 44l-4.5-13.2L14 27l13.5-3.8z"/><circle cx="46" cy="46" r="4"/><circle cx="18" cy="47" r="2.6"/></g></svg>';
  }
  const dataUrl = (id) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg(id));

  function setFavicon(id) {
    let link = document.querySelector('link[rel~="icon"]');
    if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.appendChild(link); }
    link.type = 'image/svg+xml';
    link.href = dataUrl(id);
  }

  function raster(id) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const out = {};
        SIZES.forEach((s) => {
          const cv = document.createElement('canvas'); cv.width = cv.height = s;
          const ctx = cv.getContext('2d'); ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, s, s);
          out[s] = cv.toDataURL('image/png').split(',')[1];
        });
        resolve(out);
      };
      img.onerror = () => reject(new Error('icon'));
      img.src = dataUrl(id);
    });
  }

  const enabled = () => { try { return localStorage.getItem(PREF) !== '0'; } catch (_) { return true; } };

  async function sync(id, restore) {
    let token = null;
    try { token = localStorage.getItem(TOKEN); } catch (_) {}
    if (!token || !themeOf(id)) return null;
    const body = restore ? { theme: id, restore: true } : { theme: id, pngs: await raster(id) };
    const res = await fetch('/bridge/icon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-BridgeAI-Lang': window.BridgeI18n?.lang || 'es' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) { try { localStorage.setItem(SYNCED, restore ? 'original' : id); } catch (_) {} }
    return data;
  }
  const safeSync = (id, restore) => sync(id, restore).catch(() => null);

  window.BridgeIcon = { svg, setFavicon, sync: safeSync, colors };

  const BT = () => window.BridgeTheme;
  setFavicon(BT().current);
  document.addEventListener('bridgeai:theme', (e) => setFavicon(e.detail.id));
  document.addEventListener('bridgeai:theme-commit', (e) => { if (enabled()) safeSync(e.detail.id); });

  document.addEventListener('DOMContentLoaded', () => {
    const box = document.getElementById('desktop-icon');
    if (box) {
      box.checked = enabled();
      box.addEventListener('change', () => {
        try { localStorage.setItem(PREF, box.checked ? '1' : '0'); } catch (_) {}
        safeSync(BT().saved, !box.checked);
      });
    }
    // Al cargar, deja el acceso directo al día si el tema guardado no es el último sincronizado.
    let last = null; try { last = localStorage.getItem(SYNCED); } catch (_) {}
    if (enabled() && last !== BT().saved) setTimeout(() => safeSync(BT().saved), 1500);
  });
})();
