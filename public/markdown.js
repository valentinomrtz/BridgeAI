// Markdown mínimo y seguro: todo el texto se escapa antes de dar formato,
// así que el HTML que devuelva un modelo nunca se ejecuta.
(function () {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function safeUrl(url) {
    const u = url.trim().replace(/&amp;/g, '&');
    return /^(https?:|mailto:)/i.test(u) ? esc(u) : null;
  }

  const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');

  // Una fórmula (texto ya escapado) -> HTML de KaTeX; sin KaTeX, el código fuente en <code>.
  function renderMath(src, display) {
    const tex = unesc(src).replace(/\s*\n\s*/g, ' ').trim();
    if (window.katex && typeof window.katex.renderToString === 'function') {
      try { return window.katex.renderToString(tex, { displayMode: display, throwOnError: false, trust: false, strict: 'ignore' }).replace(/\n/g, ' '); }
      catch { /* cae al código fuente */ }
    }
    return `<code>${src}</code>`;
  }

  // Protege las fórmulas con marcadores para que _ y * no se tomen por énfasis.
  // Orden: $$..$$ y \[..\] (bloque), \(..\), \ce{..} y $..$ (en línea).
  // "$5 y $10" no cuenta: tras el $ de apertura no hay espacio, antes del de cierre
  // tampoco, y tras el de cierre no hay un dígito.
  function protectMath(s, maths) {
    const keep = (src, display) => { maths.push(renderMath(src, display)); return '\u0001' + (maths.length - 1) + '\u0001'; };
    s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, m) => keep(m, true));
    s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_, m) => keep(m, true));
    s = s.replace(/\\\(([\s\S]+?)\\\)/g, (_, m) => keep(m, false));
    s = s.replace(/\\ce\{(?:[^{}]|\{[^{}]*\})*\}/g, (m) => keep(m, false));
    s = s.replace(/(^|[^\\$\w])\$(?![\s$])((?:\\.|[^$\n\\])+?)(?<![\s\\])\$(?!\d)/g, (_, pre, m) => pre + keep(m, false));
    return s;
  }

  // Formato en línea sobre texto YA escapado.
  function inline(text) {
    const codes = [];
    const maths = [];
    let s = text.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
    s = protectMath(s, maths);
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, url) => {
      const u = safeUrl(url); return u ? `<a href="${u}" target="_blank" rel="noopener">${alt || 'imagen'}</a>` : m;
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (m, label, url) => {
      const u = safeUrl(url); return u ? `<a href="${u}" target="_blank" rel="noopener">${label}</a>` : m;
    });
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?])/g, (m, pre, url) => `${pre}<a href="${url}" target="_blank" rel="noopener">${url}</a>`);
    s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/(^|[^_\w])_([^_\n]+)_(?![_\w])/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`);
    s = s.replace(/\u0001(\d+)\u0001/g, (_, i) => maths[+i]);
    return s;
  }

  function splitRow(line) {
    let l = line.trim();
    if (l.startsWith('|')) l = l.slice(1);
    if (l.endsWith('|')) l = l.slice(0, -1);
    return l.split('|').map((c) => c.trim());
  }

  function render(src) {
    const lines = esc(String(src || '')).replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let i = 0;

    const isBlockStart = (l) => /^(#{1,6}\s|```|~~~|>\s?|\s*([-*+]|\d+[.)])\s+|\s*([-*_])(\s*\3){2,}\s*$)/.test(l);

    while (i < lines.length) {
      const line = lines[i];

      // Bloque de código
      const fence = line.match(/^\s*(```|~~~)\s*([\w+#.-]*)/);
      if (fence) {
        const lang = fence[2] || '';
        const body = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
        i++;
        out.push(`<pre data-lang="${lang}"><div class="code-head"><span>${lang || t('md.code')}</span><button type="button" data-copy-code>${t('common.copy')}</button></div><code>${body.join('\n')}</code></pre>`);
        continue;
      }

      if (!line.trim()) { i++; continue; }

      const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
      if (h) { const n = Math.min(h[1].length, 4); out.push(`<h${n}>${inline(h[2])}</h${n}>`); i++; continue; }

      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push('<hr>'); i++; continue; }

      if (/^&gt;\s?/.test(line)) {
        const q = [];
        while (i < lines.length && /^&gt;\s?/.test(lines[i])) q.push(lines[i++].replace(/^&gt;\s?/, ''));
        out.push(`<blockquote>${render.fromEscaped(q.join('\n'))}</blockquote>`);
        continue;
      }

      // Tabla
      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
        const head = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(splitRow(lines[i++]));
        out.push('<table><thead><tr>' + head.map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' +
          rows.map((r) => '<tr>' + head.map((_, k) => `<td>${inline(r[k] || '')}</td>`).join('') + '</tr>').join('') + '</tbody></table>');
        continue;
      }

      // Listas (con anidamiento simple por sangría)
      if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        const html = [];
        const stack = [];
        while (i < lines.length && (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) || (lines[i].trim() && /^\s{2,}/.test(lines[i]) && stack.length))) {
          const m = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
          if (!m) { html.push(' ' + inline(lines[i].trim())); i++; continue; }
          const indent = m[1].length;
          const type = /\d/.test(m[2]) ? 'ol' : 'ul';
          while (stack.length && indent < stack[stack.length - 1].indent) { html.push(`</li></${stack.pop().type}>`); }
          const top = stack[stack.length - 1];
          if (!top || indent > top.indent) {
            const start = type === 'ol' && parseInt(m[2], 10) !== 1 ? ` start="${parseInt(m[2], 10)}"` : '';
            html.push(`<${type}${start}><li>`);
            stack.push({ indent, type });
          } else {
            html.push('</li><li>');
          }
          html.push(inline(m[3]));
          i++;
        }
        while (stack.length) html.push(`</li></${stack.pop().type}>`);
        out.push(html.join(''));
        continue;
      }

      // Párrafo
      const p = [];
      while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i]) &&
             !(lines[i].includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1]))) {
        p.push(lines[i++]);
      }
      if (!p.length) { p.push(lines[i++]); }
      out.push(`<p>${inline(p.join('\n')).replace(/\n/g, '<br>')}</p>`);
    }
    return out.join('\n');
  }

  // Para citas: el texto ya viene escapado, no escapar dos veces.
  render.fromEscaped = function (escaped) {
    const un = escaped.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
    return render(un);
  };

  window.renderMarkdown = render;
})();
