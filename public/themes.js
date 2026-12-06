/* Temas de color de BridgeAI. Se carga en <head> para aplicar el tema antes del primer pintado. */
(function () {
  const KEY = 'bridgeai.theme';
  const THEMES = [
    { id: 'arandano',  name: 'Blueberry',            bg: '#262936', side: '#1f2230', accent: '#93b4d7', text: '#e8ebf3' },
    { id: 'matcha',    name: 'Matcha Raspberry',     bg: '#e3e3d5', side: '#d7d7c7', accent: '#6a6f34', text: '#22240e' },
    { id: 'melocoton', name: 'Peach Tart',           bg: '#f6e8da', side: '#ebd1bb', accent: '#ffb181', text: '#3a2216' },
    { id: 'moras',     name: 'Berries & Cream',      bg: '#2a2a35', side: '#22222b', accent: '#b98391', text: '#e2e2da' },
    { id: 'regaliz',   name: 'Raspberry Licorice',   bg: '#161016', side: '#0f0a0f', accent: '#c1416b', text: '#f1e6ec' },
    { id: 'lima',      name: 'Lime Wasabi',          bg: '#222a04', side: '#1a2003', accent: '#c0d725', text: '#f0f4d8' },
    { id: 'higos',     name: 'Figs & Honey',         bg: '#4a1f2a', side: '#3b171f', accent: '#d4ae40', text: '#fbf0dc' },
  ];
  const DEFAULT = THEMES[0].id;
  const valid = (id) => THEMES.some((t) => t.id === id);
  const stored = () => { try { const v = localStorage.getItem(KEY); return valid(v) ? v : DEFAULT; } catch (_) { return DEFAULT; } };

  let saved = stored();   // tema confirmado
  let current = saved;    // tema aplicado (puede ser una vista previa)
  function apply(id) {
    if (!valid(id)) id = DEFAULT;
    current = id;
    document.documentElement.setAttribute('data-theme', id);
    document.querySelectorAll('#theme-list .theme-card').forEach((el) => {
      const on = el.dataset.theme === id;
      el.classList.toggle('sel', on);
      el.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    document.dispatchEvent(new CustomEvent('bridgeai:theme', { detail: { id } }));
  }
  apply(saved);

  function commit() {
    saved = current;
    try { localStorage.setItem(KEY, saved); } catch (_) {}
    document.dispatchEvent(new CustomEvent('bridgeai:theme-commit', { detail: { id: saved } }));
  }
  function revert() { if (current !== saved) apply(saved); }

  function render() {
    const box = document.getElementById('theme-list');
    if (!box || box.childElementCount) return;
    THEMES.forEach((t) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'theme-card';
      b.dataset.theme = t.id;
      b.setAttribute('role', 'radio');
      b.innerHTML =
        '<span class="theme-prev" style="background:' + t.bg + '">' +
          '<span class="tp-side" style="background:' + t.side + '"></span>' +
          '<span class="tp-main">' +
            '<span class="tp-dot" style="background:' + t.accent + '"></span>' +
            '<span class="tp-line" style="background:' + t.text + '"></span>' +
            '<span class="tp-line short" style="background:' + t.text + '"></span>' +
          '</span>' +
        '</span><span class="theme-name"></span>';
      b.querySelector('.theme-name').textContent = t.name;
      b.addEventListener('click', () => apply(t.id));
      box.appendChild(b);
    });
    apply(current);
  }

  window.BridgeTheme = { themes: THEMES, apply, commit, revert, get current() { return current; }, get saved() { return saved; } };

  document.addEventListener('DOMContentLoaded', () => {
    render();
    const modal = document.getElementById('settings');
    if (!modal) return;
    // Al abrir se parte del tema guardado; al cerrar sin guardar se revierte la vista previa.
    let wasHidden = modal.classList.contains('hidden');
    new MutationObserver(() => {
      const hidden = modal.classList.contains('hidden');
      if (hidden === wasHidden) return;
      wasHidden = hidden;
      if (hidden) revert(); else apply(saved);
    }).observe(modal, { attributes: true, attributeFilter: ['class'] });
  });
})();
