// BridgeAI: entregables. Exportar a Word (.docx) y a LaTeX (.zip con main.tex y refs.bib),
// revisión de estilo con LanguageTool (opcional, apagada por defecto) y gráficos Chart.js en artefactos.
// Sin dependencias: generador mínimo de OOXML y un zip "store" (sin compresión) con CRC32 propios.
// Núcleo puro (sin DOM) en BridgeDeliver._core, para poder probarlo en Node.
(function () {
  'use strict';

  // ======================================================================
  // Núcleo puro
  // ======================================================================

  // ---------- Zip (store) ----------
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  const utf8 = (s) => new TextEncoder().encode(s);

  function zip(entries, when) {
    const d = when || new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const files = entries.map((e) => {
      const name = utf8(e.name);
      const data = typeof e.data === 'string' ? utf8(e.data) : e.data;
      return { name, data, crc: crc32(data) };
    });
    let size = 22;
    for (const f of files) size += 30 + f.name.length + f.data.length + 46 + f.name.length;
    const out = new Uint8Array(size);
    const v = new DataView(out.buffer);
    let p = 0;
    const offsets = [];
    for (const f of files) {
      offsets.push(p);
      v.setUint32(p, 0x04034b50, true); v.setUint16(p + 4, 20, true); v.setUint16(p + 6, 0x0800, true); v.setUint16(p + 8, 0, true);
      v.setUint16(p + 10, dosTime, true); v.setUint16(p + 12, dosDate, true); v.setUint32(p + 14, f.crc, true);
      v.setUint32(p + 18, f.data.length, true); v.setUint32(p + 22, f.data.length, true);
      v.setUint16(p + 26, f.name.length, true); v.setUint16(p + 28, 0, true);
      out.set(f.name, p + 30); out.set(f.data, p + 30 + f.name.length);
      p += 30 + f.name.length + f.data.length;
    }
    const cdStart = p;
    files.forEach((f, i) => {
      v.setUint32(p, 0x02014b50, true); v.setUint16(p + 4, 20, true); v.setUint16(p + 6, 20, true); v.setUint16(p + 8, 0x0800, true); v.setUint16(p + 10, 0, true);
      v.setUint16(p + 12, dosTime, true); v.setUint16(p + 14, dosDate, true); v.setUint32(p + 16, f.crc, true);
      v.setUint32(p + 20, f.data.length, true); v.setUint32(p + 24, f.data.length, true);
      v.setUint16(p + 28, f.name.length, true); v.setUint16(p + 30, 0, true); v.setUint16(p + 32, 0, true);
      v.setUint16(p + 34, 0, true); v.setUint16(p + 36, 0, true); v.setUint32(p + 38, 0, true); v.setUint32(p + 42, offsets[i], true);
      out.set(f.name, p + 46);
      p += 46 + f.name.length;
    });
    v.setUint32(p, 0x06054b50, true); v.setUint16(p + 4, 0, true); v.setUint16(p + 6, 0, true);
    v.setUint16(p + 8, files.length, true); v.setUint16(p + 10, files.length, true);
    v.setUint32(p + 12, p - cdStart, true); v.setUint32(p + 16, cdStart, true); v.setUint16(p + 20, 0, true);
    return out;
  }

  // ---------- Markdown -> árbol ----------
  const SAFE_URL = /^(https?:|mailto:)/i;

  function parseInline(s) {
    s = String(s ?? '');
    const out = [];
    let buf = '';
    const flush = () => { if (buf) { out.push({ t: 'text', v: buf }); buf = ''; } };
    const RE = {
      dollar: /^\$(?![\s$])((?:\\.|[^$\n\\])+?)(?<![\s\\])\$(?!\d)/,
      dd: /^\$\$([\s\S]+?)\$\$/,
      par: /^\\\(([\s\S]+?)\\\)/,
      brk: /^\\\[([\s\S]+?)\\\]/,
      ce: /^\\ce\{(?:[^{}]|\{[^{}]*\})*\}/,
      code: /^`([^`\n]+)`/,
      img: /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/,
      link: /^\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/,
      url: /^https?:\/\/[^\s<)]+[^\s<).,;:!?]/,
      b3: /^\*\*\*(?!\s)([^*]+?)\*\*\*/,
      b2: /^\*\*(?!\s)([\s\S]+?)(?<!\s)\*\*/,
      b2u: /^__(?!\s)([^_]+?)(?<!\s)__/,
      i1: /^\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/,
      i1u: /^_(?!\s)([^_\n]+?)(?<!\s)_(?![\w_])/,
      del: /^~~([^~]+?)~~/,
    };
    let i = 0;
    while (i < s.length) {
      const rest = s.slice(i);
      const c = s[i];
      const prev = i ? s[i - 1] : '';
      let m;
      if (c === '$' || c === '\\') {
        if ((m = RE.dd.exec(rest))) { flush(); out.push({ t: 'math', tex: m[1].trim(), display: true }); i += m[0].length; continue; }
        if ((m = RE.par.exec(rest))) { flush(); out.push({ t: 'math', tex: m[1].trim() }); i += m[0].length; continue; }
        if ((m = RE.brk.exec(rest))) { flush(); out.push({ t: 'math', tex: m[1].trim(), display: true }); i += m[0].length; continue; }
        if ((m = RE.ce.exec(rest))) { flush(); out.push({ t: 'math', tex: m[0], ce: true }); i += m[0].length; continue; }
        if (c === '$' && !/[\\$\w]/.test(prev) && (m = RE.dollar.exec(rest))) { flush(); out.push({ t: 'math', tex: m[1].trim() }); i += m[0].length; continue; }
        if (c === '\\' && i + 1 < s.length && /[\\`*_{}[\]()#+\-.!|~$<>]/.test(s[i + 1])) { buf += s[i + 1]; i += 2; continue; }
      }
      if (c === '`' && (m = RE.code.exec(rest))) { flush(); out.push({ t: 'code', v: m[1] }); i += m[0].length; continue; }
      if (c === '!' && (m = RE.img.exec(rest))) {
        flush();
        out.push(SAFE_URL.test(m[2]) ? { t: 'link', href: m[2], c: [{ t: 'text', v: m[1] || m[2] }] } : { t: 'text', v: m[1] });
        i += m[0].length; continue;
      }
      if (c === '[' && (m = RE.link.exec(rest))) {
        flush();
        out.push(SAFE_URL.test(m[2]) ? { t: 'link', href: m[2], c: parseInline(m[1]) } : { t: 'text', v: m[1] });
        i += m[0].length; continue;
      }
      if (c === 'h' && !/[\w/]/.test(prev) && (m = RE.url.exec(rest))) { flush(); out.push({ t: 'link', href: m[0], c: [{ t: 'text', v: m[0] }] }); i += m[0].length; continue; }
      if (c === '*') {
        if ((m = RE.b3.exec(rest))) { flush(); out.push({ t: 'b', c: [{ t: 'i', c: parseInline(m[1]) }] }); i += m[0].length; continue; }
        if ((m = RE.b2.exec(rest))) { flush(); out.push({ t: 'b', c: parseInline(m[1]) }); i += m[0].length; continue; }
        if (!/[*\w]/.test(prev) && (m = RE.i1.exec(rest))) { flush(); out.push({ t: 'i', c: parseInline(m[1]) }); i += m[0].length; continue; }
      }
      if (c === '_' && !/[_\w]/.test(prev)) {
        if ((m = RE.b2u.exec(rest))) { flush(); out.push({ t: 'b', c: parseInline(m[1]) }); i += m[0].length; continue; }
        if ((m = RE.i1u.exec(rest))) { flush(); out.push({ t: 'i', c: parseInline(m[1]) }); i += m[0].length; continue; }
      }
      if (c === '~' && (m = RE.del.exec(rest))) { flush(); out.push({ t: 's', c: parseInline(m[1]) }); i += m[0].length; continue; }
      buf += c; i++;
    }
    flush();
    return out;
  }

  const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const HR_RE = /^\s*([-*_])(\s*\1){2,}\s*$/;
  const TABLE_SEP_RE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

  function splitRow(line) {
    let l = line.trim();
    if (l.startsWith('|')) l = l.slice(1);
    if (l.endsWith('|') && !l.endsWith('\\|')) l = l.slice(0, -1);
    return l.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  }

  function parseBlocks(src) {
    const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let i = 0;
    const isTableAt = (k) => lines[k]?.includes('|') && k + 1 < lines.length && TABLE_SEP_RE.test(lines[k + 1]);
    const isStart = (k) => {
      const l = lines[k];
      return /^\s*(```|~~~)/.test(l) || /^#{1,6}\s/.test(l) || /^\s*>/.test(l) || LIST_RE.test(l) || HR_RE.test(l) || /^\s*\$\$/.test(l) || /^\s*\\\[/.test(l) || isTableAt(k);
    };
    while (i < lines.length) {
      const line = lines[i];
      let m;
      if ((m = line.match(/^\s*(```|~~~)\s*([\w+#.-]*)/))) {
        const body = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith(m[1])) body.push(lines[i++]);
        i++;
        out.push({ t: 'code', lang: m[2] || '', text: body.join('\n') });
        continue;
      }
      if (!line.trim()) { i++; continue; }
      if ((m = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/))) { out.push({ t: 'h', level: m[1].length, c: parseInline(m[2]) }); i++; continue; }
      if (HR_RE.test(line)) { out.push({ t: 'hr' }); i++; continue; }
      if (/^\s*\$\$/.test(line) || /^\s*\\\[/.test(line)) {
        const close = /^\s*\$\$/.test(line) ? '$$' : '\\]';
        const open = close === '$$' ? '$$' : '\\[';
        let text = line.trim().slice(open.length);
        const parts = [];
        if (text.includes(close)) { parts.push(text.slice(0, text.indexOf(close))); i++; }
        else {
          parts.push(text); i++;
          while (i < lines.length && !lines[i].includes(close)) parts.push(lines[i++]);
          if (i < lines.length) { parts.push(lines[i].slice(0, lines[i].indexOf(close))); i++; }
        }
        out.push({ t: 'math', tex: parts.join('\n').trim() });
        continue;
      }
      if (/^\s*>/.test(line)) {
        const q = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ''));
        out.push({ t: 'quote', c: parseBlocks(q.join('\n')) });
        continue;
      }
      if (isTableAt(i)) {
        const head = splitRow(line);
        const aligns = splitRow(lines[i + 1]).map((a) => (/^:-+:$/.test(a) ? 'c' : /-:$/.test(a) ? 'r' : 'l'));
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(splitRow(lines[i++]));
        out.push({ t: 'table', aligns, head: head.map(parseInline), rows: rows.map((r) => head.map((_, k) => parseInline(r[k] || ''))) });
        continue;
      }
      if (LIST_RE.test(line)) {
        const items = [];
        while (i < lines.length) {
          const mm = lines[i].match(LIST_RE);
          if (mm && !HR_RE.test(lines[i])) {
            items.push({ indent: mm[1].replace(/\t/g, '    ').length, ordered: /\d/.test(mm[2]), num: parseInt(mm[2], 10) || 1, text: mm[3] });
            i++;
          } else if (items.length && lines[i].trim() && /^\s{2,}/.test(lines[i]) && !isStart(i)) {
            items[items.length - 1].text += ' ' + lines[i].trim(); i++;
          } else if (!lines[i].trim() && i + 1 < lines.length && LIST_RE.test(lines[i + 1])) i++;
          else break;
        }
        const stack = [];
        for (const it of items) {
          while (stack.length && it.indent < stack[stack.length - 1]) stack.pop();
          if (!stack.length || it.indent > stack[stack.length - 1]) stack.push(it.indent);
          it.level = stack.length - 1;
          it.c = parseInline(it.text);
          delete it.text;
        }
        out.push({ t: 'list', items });
        continue;
      }
      const para = [line.trim()];
      i++;
      while (i < lines.length && lines[i].trim() && !isStart(i)) para.push(lines[i++].trim());
      out.push({ t: 'p', c: parseInline(para.join(' ')) });
    }
    return out;
  }

  // Texto plano (para LanguageTool): sin formato, sin código ni fórmulas.
  function plainInline(nodes) {
    return nodes.map((n) => {
      if (n.t === 'text') return n.v;
      if (n.t === 'code') return n.v;
      if (n.t === 'math') return n.display ? '' : '…';
      return plainInline(n.c || []);
    }).join('');
  }
  function plainText(src) {
    const out = [];
    const walk = (blocks) => {
      for (const b of blocks) {
        if (b.t === 'h' || b.t === 'p') out.push(plainInline(b.c));
        else if (b.t === 'quote') walk(b.c);
        else if (b.t === 'list') for (const it of b.items) out.push(plainInline(it.c));
        else if (b.t === 'table') { out.push(b.head.map(plainInline).join(' | ')); for (const r of b.rows) out.push(r.map(plainInline).join(' | ')); }
      }
    };
    walk(parseBlocks(src));
    return out.join('\n\n');
  }

  // ======================================================================
  // DOCX
  // ======================================================================
  const xesc = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

  function docxStyles() {
    const pStyle = (id, name, o = {}) =>
      `<w:style w:type="paragraph" w:styleId="${id}"${o.def ? ' w:default="1"' : ''}><w:name w:val="${name}"/>` +
      (o.base ? `<w:basedOn w:val="${o.base}"/>` : '') + (o.next ? `<w:next w:val="${o.next}"/>` : '') + (o.q ? '<w:qFormat/>' : '') +
      (o.ppr ? `<w:pPr>${o.ppr}</w:pPr>` : '') + (o.rpr ? `<w:rPr>${o.rpr}</w:rPr>` : '') + '</w:style>';
    const head = (n, sz, before, after) => pStyle('Heading' + n, 'heading ' + n, { base: 'Normal', next: 'Normal', q: true, ppr: `<w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="${after}"/><w:outlineLvl w:val="${n - 1}"/>`, rpr: `<w:rFonts w:ascii="Calibri Light" w:hAnsi="Calibri Light"/><w:b/><w:color w:val="1F3864"/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>` });
    return XML + `<w:styles ${NS}>` +
      '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="es-ES" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault>' +
      '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      pStyle('Normal', 'Normal', { def: true, q: true }) +
      pStyle('Title', 'Title', { base: 'Normal', next: 'Normal', q: true, ppr: '<w:spacing w:after="200"/>', rpr: '<w:rFonts w:ascii="Calibri Light" w:hAnsi="Calibri Light"/><w:b/><w:color w:val="1F3864"/><w:sz w:val="48"/><w:szCs w:val="48"/>' }) +
      pStyle('Subtitle', 'Subtitle', { base: 'Normal', next: 'Normal', q: true, rpr: '<w:i/><w:color w:val="595959"/>' }) +
      head(1, 34, 360, 120) + head(2, 30, 280, 100) + head(3, 26, 220, 80) + head(4, 24, 180, 60) + head(5, 22, 160, 60) + head(6, 22, 160, 60) +
      pStyle('CodeBlock', 'Code Block', { base: 'Normal', q: true, ppr: '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:left="170" w:right="170"/>', rpr: '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/><w:szCs w:val="19"/>' }) +
      pStyle('MathBlock', 'Math Block', { base: 'Normal', q: true, ppr: '<w:spacing w:before="120" w:after="160"/><w:jc w:val="center"/>', rpr: '<w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/><w:i/><w:color w:val="1F4E79"/>' }) +
      pStyle('Quote', 'Quote', { base: 'Normal', next: 'Normal', q: true, ppr: '<w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="8EAADB"/></w:pBdr><w:ind w:left="567"/>', rpr: '<w:i/><w:color w:val="404040"/>' }) +
      pStyle('ListParagraph', 'List Paragraph', { base: 'Normal', q: true, ppr: '<w:spacing w:after="40"/><w:contextualSpacing/>' }) +
      pStyle('Reference', 'Reference', { base: 'Normal', q: true, ppr: '<w:spacing w:after="100"/><w:ind w:left="567" w:hanging="567"/>' }) +
      pStyle('AINote', 'AI Note', { base: 'Normal', q: true, ppr: '<w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="A6A6A6"/></w:pBdr><w:spacing w:before="240"/>', rpr: '<w:i/><w:color w:val="595959"/><w:sz w:val="19"/><w:szCs w:val="19"/>' }) +
      '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>' +
      '<w:style w:type="character" w:styleId="CodeChar"><w:name w:val="Code Char"/><w:basedOn w:val="DefaultParagraphFont"/><w:qFormat/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/></w:rPr></w:style>' +
      '<w:style w:type="character" w:styleId="MathText"><w:name w:val="Math Text"/><w:basedOn w:val="DefaultParagraphFont"/><w:qFormat/><w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/><w:i/><w:color w:val="1F4E79"/></w:rPr></w:style>' +
      '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:basedOn w:val="DefaultParagraphFont"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>' +
      '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
      '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:tblPr><w:tblBorders>' +
      ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/>`).join('') + '</w:tblBorders><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
      '</w:styles>';
  }

  function docxNumbering(extraNums) {
    const lvls = (kind) => [0, 1, 2, 3, 4, 5, 6, 7, 8].map((l) => {
      const left = 567 + l * 454;
      const fmt = kind === 'bullet' ? 'bullet' : (['decimal', 'lowerLetter', 'lowerRoman'][l % 3]);
      const text = kind === 'bullet' ? ['•', '◦', '▪'][l % 3] : `%${l + 1}.`;
      return `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${left}" w:hanging="283"/></w:pPr></w:lvl>`;
    }).join('');
    let nums = '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>';
    for (const n of extraNums) nums += `<w:num w:numId="${n.id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="${n.start}"/></w:lvlOverride></w:num>`;
    return XML + `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${lvls('bullet')}</w:abstractNum>` +
      `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${lvls('dec')}</w:abstractNum>${nums}</w:numbering>`;
  }

  function buildDocx(o) {
    const links = []; // {id, url}
    const extraNums = [];
    let nextNum = 2;
    const rel = (url) => { let l = links.find((x) => x.url === url); if (!l) { l = { id: 'rIdL' + (links.length + 1), url }; links.push(l); } return l.id; };

    const run = (text, fmt, style) => {
      if (!text) return '';
      const rpr = (style ? `<w:rStyle w:val="${style}"/>` : '') + (fmt.b ? '<w:b/>' : '') + (fmt.i ? '<w:i/>' : '') + (fmt.s ? '<w:strike/>' : '');
      return `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${xesc(text)}</w:t></w:r>`;
    };
    const runs = (nodes, fmt = {}) => nodes.map((n) => {
      if (n.t === 'text') return run(n.v, fmt);
      if (n.t === 'code') return run(n.v, fmt, 'CodeChar');
      if (n.t === 'math') return run(n.ce || n.display ? n.tex : n.tex, fmt, 'MathText');
      if (n.t === 'b') return runs(n.c, { ...fmt, b: true });
      if (n.t === 'i') return runs(n.c, { ...fmt, i: true });
      if (n.t === 's') return runs(n.c, { ...fmt, s: true });
      if (n.t === 'link') {
        const inner = n.c.map((x) => (x.t === 'text' ? run(x.v, fmt, 'Hyperlink') : runs([x], fmt))).join('');
        return `<w:hyperlink r:id="${rel(n.href)}">${inner}</w:hyperlink>`;
      }
      return '';
    }).join('');
    const para = (style, inner, extraPpr = '') => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extraPpr}</w:pPr>${inner}</w:p>`;
    const textRuns = (text) => text.split('\n').map((l) => l.replace(/\t/g, '    ')).map((l) => `<w:r><w:t xml:space="preserve">${xesc(l)}</w:t></w:r>`);

    function table(b) {
      const cols = Math.max(1, b.head.length);
      const w = Math.floor(9026 / cols);
      const jc = { l: 'left', c: 'center', r: 'right' };
      const cell = (nodes, k, head) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="D9E2F3"/>' : ''}</w:tcPr>` +
        `<w:p><w:pPr><w:jc w:val="${jc[b.aligns[k]] || 'left'}"/></w:pPr>${runs(nodes, head ? { b: true } : {})}</w:p></w:tc>`;
      return '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="5000" w:type="pct"/><w:tblLayout w:type="fixed"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>' +
        `<w:tblGrid>${'<w:gridCol w:w="' + w + '"/>'.repeat(cols)}</w:tblGrid>` +
        `<w:tr><w:trPr><w:tblHeader/></w:trPr>${b.head.map((c, k) => cell(c, k, true)).join('')}</w:tr>` +
        b.rows.map((r) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${r.map((c, k) => cell(c, k, false)).join('')}</w:tr>`).join('') + '</w:tbl>' + para('', '');
    }

    function blocksXml(blocks, shift, quote) {
      let x = '';
      for (const b of blocks) {
        if (b.t === 'h') x += para('Heading' + Math.min(6, b.level + shift), runs(b.c));
        else if (b.t === 'p') x += para(quote ? 'Quote' : '', runs(b.c));
        else if (b.t === 'code') x += (b.text ? b.text.split('\n') : ['']).map((l) => para('CodeBlock', textRuns(l).join(''))).join('') + para('', '');
        else if (b.t === 'math') x += para('MathBlock', run(b.tex.replace(/\s*\n\s*/g, ' '), {}, 'MathText'));
        else if (b.t === 'quote') x += blocksXml(b.c, shift, true);
        else if (b.t === 'hr') x += para('', '', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="A6A6A6"/></w:pBdr>');
        else if (b.t === 'table') x += table(b);
        else if (b.t === 'list') {
          let orderedId = 0;
          for (const it of b.items) {
            let id = 1;
            if (it.ordered) {
              if (!orderedId) { orderedId = nextNum++; extraNums.push({ id: orderedId, start: it.num }); }
              id = orderedId;
            }
            x += para('ListParagraph', runs(it.c), `<w:numPr><w:ilvl w:val="${Math.min(it.level, 8)}"/><w:numId w:val="${id}"/></w:numPr>`);
          }
        }
      }
      return x;
    }

    let body = '';
    if (o.title) body += para('Title', run(o.title, {}));
    if (o.subtitle) body += para('Subtitle', run(o.subtitle, {}));
    for (const it of o.items || []) {
      if (it.label) body += para('Heading1', run(it.label, {}));
      body += blocksXml(parseBlocks(it.text), it.label ? 1 : 0, false);
    }
    if (o.refs?.length) {
      body += para('Heading1', run(o.refsTitle || 'References', {}));
      for (const r of o.refs) body += para('Reference', runs(parseInline(String(r).replace(/\s*\n\s*/g, ' '))));
      if (o.refsNote) body += para('Subtitle', run(o.refsNote, {}));
    }
    if (o.notice) body += para('AINote', run(o.notice, {}));
    body += '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>';

    const lang = o.lang === 'en' ? 'en-US' : 'es-ES';
    let styles = docxStyles().replace('w:val="es-ES"', `w:val="${lang}"`);
    const now = (o.created || new Date()).toISOString().replace(/\.\d+Z$/, 'Z');
    const rels = XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>' +
      links.map((l) => `<Relationship Id="${l.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xesc(l.url)}" TargetMode="External"/>`).join('') + '</Relationships>';
    return zip([
      { name: '[Content_Types].xml', data: XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
        '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>' },
      { name: '_rels/.rels', data: XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>' },
      { name: 'word/document.xml', data: XML + `<w:document ${NS}><w:body>${body}</w:body></w:document>` },
      { name: 'word/_rels/document.xml.rels', data: rels },
      { name: 'word/styles.xml', data: styles },
      { name: 'word/numbering.xml', data: docxNumbering(extraNums) },
      { name: 'docProps/core.xml', data: XML + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
        `<dc:title>${xesc(o.title || '')}</dc:title><dc:creator>BridgeAI</dc:creator><dc:language>${lang}</dc:language><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>` },
      { name: 'docProps/app.xml', data: XML + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>BridgeAI</Application></Properties>' },
    ], o.created);
  }

  // ======================================================================
  // LaTeX
  // ======================================================================
  const GREEK = { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'varepsilon', ζ: 'zeta', η: 'eta', θ: 'theta', ι: 'iota', κ: 'kappa', λ: 'lambda', μ: 'mu', ν: 'nu', ξ: 'xi', π: 'pi', ρ: 'rho', σ: 'sigma', τ: 'tau', υ: 'upsilon', φ: 'varphi', χ: 'chi', ψ: 'psi', ω: 'omega', Γ: 'Gamma', Δ: 'Delta', Θ: 'Theta', Λ: 'Lambda', Ξ: 'Xi', Π: 'Pi', Σ: 'Sigma', Φ: 'Phi', Ψ: 'Psi', Ω: 'Omega' };
  const SYMS = { '≤': 'leq', '≥': 'geq', '≠': 'neq', '≈': 'approx', '±': 'pm', '×': 'times', '÷': 'div', '→': 'rightarrow', '←': 'leftarrow', '↔': 'leftrightarrow', '⇒': 'Rightarrow', '∞': 'infty', '∑': 'sum', '∫': 'int', '√': 'surd', '∈': 'in', '∂': 'partial', '∇': 'nabla', '−': '-', '·': 'cdot', '∼': 'sim', '∝': 'propto', '∀': 'forall', '∃': 'exists', '∩': 'cap', '∪': 'cup', '⊂': 'subset', '⊆': 'subseteq', '≡': 'equiv', '′': 'prime' };
  const TEXT_FIX = { '…': '\\ldots{}', '€': '\\texteuro{}', '•': '\\textbullet{}', '‘': '`', '’': "'", '“': '``', '”': "''", '–': '--', '—': '---', '\u00A0': '~', '\u202F': '~', '\u2009': '\\,', '²': '\\textsuperscript{2}', '³': '\\textsuperscript{3}', '¹': '\\textsuperscript{1}', '✓': '\\ensuremath{\\checkmark}', '™': '\\texttrademark{}', '℃': '\\textcelsius{}' };

  function texEscape(s) {
    let out = '';
    for (const ch of String(s)) {
      const cp = ch.codePointAt(0);
      switch (ch) {
        case '\\': out += '\\textbackslash{}'; continue;
        case '&': case '%': case '$': case '#': case '_': case '{': case '}': out += '\\' + ch; continue;
        case '~': out += '\\textasciitilde{}'; continue;
        case '^': out += '\\textasciicircum{}'; continue;
        case '<': out += '\\textless{}'; continue;
        case '>': out += '\\textgreater{}'; continue;
        case '|': out += '\\textbar{}'; continue;
        default:
      }
      if (TEXT_FIX[ch]) out += TEXT_FIX[ch];
      else if (GREEK[ch]) out += '\\ensuremath{\\' + GREEK[ch] + '}';
      else if (SYMS[ch]) out += '\\ensuremath{' + (/^[a-z]/i.test(SYMS[ch]) ? '\\' : '') + SYMS[ch] + '}';
      else if (cp < 0x7F || (cp >= 0xA0 && cp <= 0x17F) || (cp >= 0x2000 && cp <= 0x206F && false)) out += ch;
      else if (cp >= 0x1F000 || (cp >= 0x2190 && cp <= 0x2BFF) || (cp >= 0x2000 && cp <= 0x206F)) out += ''; // emojis, flechas y símbolos sin glifo
      else if (cp < 0x20) out += ch === '\n' ? '\n' : '';
      else out += '?';
    }
    return out;
  }

  const texUrl = (u) => u.replace(/\\/g, '/').replace(/([%#&_{}^~$])/g, '\\$1');

  function buildTex(o) {
    const es = o.lang !== 'en';
    const shiftDefault = o.shift ?? 0;
    const inl = (nodes, plain) => nodes.map((n) => {
      if (n.t === 'text') return texEscape(n.v);
      if (n.t === 'code') return '\\texttt{' + texEscape(n.v) + '}';
      if (n.t === 'math') return n.ce ? n.tex : (n.display ? '\\[' + n.tex + '\\]' : '$' + n.tex + '$');
      if (n.t === 'b') return plain ? inl(n.c, plain) : '\\textbf{' + inl(n.c, plain) + '}';
      if (n.t === 'i') return plain ? inl(n.c, plain) : '\\emph{' + inl(n.c, plain) + '}';
      if (n.t === 's') return plain ? inl(n.c, plain) : '\\sout{' + inl(n.c, plain) + '}';
      if (n.t === 'link') return plain ? inl(n.c, plain) : (n.c.length === 1 && n.c[0].t === 'text' && n.c[0].v === n.href ? '\\url{' + texUrl(n.href) + '}' : '\\href{' + texUrl(n.href) + '}{' + inl(n.c, plain) + '}');
      return '';
    }).join('');
    const SECT = ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'];

    function blocks(bs, shift) {
      const out = [];
      for (const b of bs) {
        if (b.t === 'h') out.push(`\\${SECT[Math.min(SECT.length - 1, Math.max(0, b.level - 1 + shift))]}{${inl(b.c, true)}}`);
        else if (b.t === 'p') out.push(inl(b.c));
        else if (b.t === 'code') out.push('\\begin{verbatim}\n' + b.text.replace(/\\end\{verbatim\}/g, '\\end {verbatim}') + '\n\\end{verbatim}');
        else if (b.t === 'math') out.push('\\[\n' + b.tex + '\n\\]');
        else if (b.t === 'quote') out.push('\\begin{quote}\n' + blocks(b.c, shift).join('\n\n') + '\n\\end{quote}');
        else if (b.t === 'hr') out.push('\\par\\noindent\\rule{\\linewidth}{0.4pt}\\par');
        else if (b.t === 'table') {
          const cols = Math.max(1, b.head.length);
          const spec = Array.from({ length: cols }, (_, k) => ({ l: '>{\\raggedright\\arraybackslash}X', c: '>{\\centering\\arraybackslash}X', r: '>{\\raggedleft\\arraybackslash}X' }[b.aligns[k]] || '>{\\raggedright\\arraybackslash}X')).join('');
          const row = (cells) => cells.map((c) => inl(c)).join(' & ') + ' \\\\';
          out.push('\\begin{center}\n\\begin{tabularx}{\\linewidth}{' + spec + '}\n\\toprule\n' + row(b.head.map((c) => [{ t: 'b', c }])) + '\n\\midrule\n' + b.rows.map(row).join('\n') + '\n\\bottomrule\n\\end{tabularx}\n\\end{center}');
        } else if (b.t === 'list') {
          const lines = [];
          const stack = []; // tipo de entorno por nivel
          for (const it of b.items) {
            const env = it.ordered ? 'enumerate' : 'itemize';
            while (stack.length > it.level + 1) lines.push('\\end{' + stack.pop() + '}');
            if (stack.length === it.level + 1 && stack[stack.length - 1] !== env) { lines.push('\\end{' + stack.pop() + '}'); }
            while (stack.length < it.level + 1) { stack.push(env); lines.push('\\begin{' + env + '}'); }
            lines.push('\\item ' + inl(it.c));
          }
          while (stack.length) lines.push('\\end{' + stack.pop() + '}');
          out.push(lines.join('\n'));
        }
      }
      return out;
    }

    // backend=bibtex: Tectonic (el compilador integrado) trae BibTeX, no Biber. biblatex-apa exige
    // Biber, así que APA usa el estilo autor-año estándar de biblatex; el resto, su estilo propio.
    const BIB = { apa: 'authoryear', vancouver: 'vancouver', ieee: 'ieee', chicago: 'chicago-authordate', iso690: 'iso-numeric' };
    const bibStyle = BIB[o.style] || 'apa';
    const body = [];
    for (const it of o.items || []) {
      if (it.label) body.push(`\\section{${texEscape(it.label)}}`);
      body.push(...blocks(parseBlocks(it.text), (it.label ? 1 : 0) + shiftDefault));
    }
    const pre = [
      '% Generado por BridgeAI.' + (o.hasBib ? ' Compila con: pdflatex main && bibtex main && pdflatex main && pdflatex main (o: tectonic main.tex)' : ' Compila con: pdflatex main'),
      '\\documentclass[11pt,a4paper]{article}',
      // XeTeX (Tectonic) necesita fontspec: con T1 confunde ¿ con £; pdflatex sigue con T1 + utf8.
      '\\usepackage{iftex}', '\\ifXeTeX\\usepackage{fontspec}\\else\\usepackage[T1]{fontenc}\\usepackage[utf8]{inputenc}\\usepackage{lmodern}\\fi',
      `\\usepackage[${es ? 'spanish' : 'english'}]{babel}`,
      '\\usepackage{amsmath,amssymb}', '\\usepackage[version=4]{mhchem}', '\\usepackage{booktabs,tabularx,array}', '\\usepackage[normalem]{ulem}',
      '\\usepackage[autostyle]{csquotes}',
    ];
    if (o.hasBib) pre.push(`\\usepackage[style=${bibStyle},backend=bibtex]{biblatex}`, '\\addbibresource{refs.bib}');
    pre.push('\\usepackage{hyperref}', '\\hypersetup{colorlinks=true,linkcolor=black,urlcolor=blue,citecolor=black}');
    pre.push(`\\title{${texEscape(o.title || '')}}`, '\\author{}', `\\date{${texEscape(o.date || '')}}`, '', '\\begin{document}', '\\maketitle', '');
    const post = [];
    if (o.hasBib) post.push('', '\\nocite{*}', `\\printbibliography${es ? '[title={Referencias}]' : '[title={References}]'}`);
    if (o.notice) post.push('', '\\vfill', '\\noindent\\rule{\\linewidth}{0.4pt}\\\\', '{\\small\\itshape ' + texEscape(o.notice) + '\\par}');
    post.push('', '\\end{document}', '');
    return pre.join('\n') + body.join('\n\n') + '\n' + post.join('\n');
  }

  const core = { crc32, zip, parseInline, parseBlocks, plainText, buildDocx, buildTex, texEscape, xesc };

  if (typeof document === 'undefined' || typeof BridgeI18n === 'undefined') {
    (typeof window !== 'undefined' ? window : globalThis).BridgeDeliver = { _core: core };
    return;
  }

  // ======================================================================
  // Interfaz
  // ======================================================================
  const t = (k, v) => BridgeI18n.t(k, v);
  const $ = (id) => document.getElementById(id);
  const H = () => window.BridgeHost;
  const LT_KEY = 'bridgeai.deliver.lt';
  const STYLE_KEY = 'bridgeai.acad.style';
  const LT_MAX = 19000;

  Object.assign(BridgeI18n.DICT.es, {
    'dlv.menu.docx': 'Exportar a Word (.docx)',
    'dlv.menu.tex': 'Exportar a LaTeX (.zip con .tex y .bib)',
    'dlv.menu.pdf': 'Compilar a PDF (LaTeX)',
    'dlv.msg.docx': 'Exportar esta respuesta a Word',
    'dlv.msg.check': 'Revisar estilo',
    'dlv.working': 'Preparando el archivo…',
    'dlv.saved': 'Archivo descargado.',
    'dlv.fail': 'No se pudo generar el archivo.',
    'dlv.empty': 'No hay nada que exportar.',
    'dlv.refs': 'Referencias',
    'dlv.you': 'Tú',
    'dlv.assistant': 'Asistente',
    'dlv.exportedOn': 'Exportado el {date}',
    'dlv.answerTitle': 'Respuesta del asistente',
    'dlv.bibFail': 'No se pudo formatear la bibliografía; se incluyen los DOI como enlaces.',
    'dlv.bibNote': 'Generadas con format_citation (estilo {style}). Revisa el formato antes de entregar.',
    'dlv.bibtexFail': 'No se pudo obtener el BibTeX de los DOI; el .zip no incluye bibliografía.',
    'dlv.lt.title': 'Revisión de estilo y gramática',
    'dlv.lt.toggle': 'Activar la revisión de estilo y gramática con LanguageTool',
    'dlv.lt.note': 'Apagada por defecto. Al usarla, el texto que revisas se envía a LanguageTool (api.languagetool.org, un servicio externo) a través de este equipo. No actives esta opción con textos confidenciales o con datos personales.',
    'dlv.lt.composer': 'Revisar estilo del mensaje',
    'dlv.lt.header': 'Revisar estilo',
    'dlv.lt.sent': 'Texto enviado a LanguageTool (languagetool.org). Pulsa un subrayado para ver las sugerencias.',
    'dlv.lt.checking': 'Revisando…',
    'dlv.lt.none': 'No se han encontrado problemas.',
    'dlv.lt.count': '{n} sugerencias',
    'dlv.lt.count1': '1 sugerencia',
    'dlv.lt.cut': 'El texto era largo: solo se ha revisado el principio.',
    'dlv.lt.fail': 'No se pudo contactar con LanguageTool: {err}',
    'dlv.lt.off': 'Activa la revisión de estilo en Ajustes.',
    'dlv.lt.ignore': 'Ignorar',
    'dlv.lt.copy': 'Copiar texto corregido',
    'dlv.lt.apply': 'Aplicar al mensaje',
    'dlv.lt.noText': 'No hay texto que revisar.',
    'dlv.lt.lang': 'Idioma detectado: {lang}',
    'dlv.charts.note': 'Para gráficos estadísticos en un artefacto html puedes usar la librería Chart.js, ya disponible como variable global Chart (no añadas <script> ni CDN). Calcula los datos con run_javascript y pásalos al gráfico; rotula ejes con unidades y muestra la incertidumbre.',
  });
  Object.assign(BridgeI18n.DICT.en, {
    'dlv.menu.docx': 'Export to Word (.docx)',
    'dlv.menu.tex': 'Export to LaTeX (.zip with .tex and .bib)',
    'dlv.menu.pdf': 'Compile to PDF (LaTeX)',
    'dlv.msg.docx': 'Export this answer to Word',
    'dlv.msg.check': 'Check style',
    'dlv.working': 'Preparing the file…',
    'dlv.saved': 'File downloaded.',
    'dlv.fail': 'Could not generate the file.',
    'dlv.empty': 'Nothing to export.',
    'dlv.refs': 'References',
    'dlv.you': 'You',
    'dlv.assistant': 'Assistant',
    'dlv.exportedOn': 'Exported on {date}',
    'dlv.answerTitle': 'Assistant answer',
    'dlv.bibFail': 'Could not format the bibliography; DOIs are included as links.',
    'dlv.bibNote': 'Generated with format_citation ({style} style). Check the formatting before submitting.',
    'dlv.bibtexFail': 'Could not fetch BibTeX for the DOIs; the .zip has no bibliography.',
    'dlv.lt.title': 'Style and grammar check',
    'dlv.lt.toggle': 'Enable style and grammar checking with LanguageTool',
    'dlv.lt.note': 'Off by default. When you use it, the text you check is sent to LanguageTool (api.languagetool.org, an external service) through this computer. Do not enable it for confidential text or personal data.',
    'dlv.lt.composer': 'Check message style',
    'dlv.lt.header': 'Check style',
    'dlv.lt.sent': 'Text sent to LanguageTool (languagetool.org). Click an underline to see suggestions.',
    'dlv.lt.checking': 'Checking…',
    'dlv.lt.none': 'No issues found.',
    'dlv.lt.count': '{n} suggestions',
    'dlv.lt.count1': '1 suggestion',
    'dlv.lt.cut': 'The text was long: only the beginning was checked.',
    'dlv.lt.fail': 'Could not reach LanguageTool: {err}',
    'dlv.lt.off': 'Enable style checking in Settings.',
    'dlv.lt.ignore': 'Ignore',
    'dlv.lt.copy': 'Copy corrected text',
    'dlv.lt.apply': 'Apply to message',
    'dlv.lt.noText': 'There is no text to check.',
    'dlv.lt.lang': 'Detected language: {lang}',
    'dlv.charts.note': 'For statistical charts in an html artifact you can use the Chart.js library, already available as the global variable Chart (do not add a <script> or a CDN). Compute the data with run_javascript and pass it to the chart; label axes with units and show uncertainty.',
  });

  const toast = (m) => H()?.toast(m);
  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const ltOn = () => localStorage.getItem(LT_KEY) === '1';
  const styleNow = () => { const s = localStorage.getItem(STYLE_KEY); return ['apa', 'vancouver', 'ieee', 'chicago', 'iso690'].includes(s) ? s : 'apa'; };
  const slug = (s) => (s || 'chat').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 50) || 'chat';

  function saveBlob(name, data, mime) {
    const url = URL.createObjectURL(new Blob([data], { type: mime }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function bridgeTool(name, args) {
    const res = await fetch('/bridge/tool', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('bridgeai.token'), 'X-BridgeAI-Lang': BridgeI18n.lang },
      body: JSON.stringify({ name, args, mode: 'run' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.result?.citations) throw new Error(name);
    return data.result.citations;
  }

  async function formattedRefs(dois) {
    const style = styleNow();
    const lines = [];
    for (let i = 0; i < dois.length; i += 20) {
      const cs = await bridgeTool('format_citation', { ids: dois.slice(i, i + 20), style });
      for (const c of cs) lines.push(c.text || `https://doi.org/${c.id}`);
    }
    return { style, lines };
  }
  async function bibtexOf(dois) {
    const out = [];
    for (let i = 0; i < dois.length; i += 20) {
      for (const c of await bridgeTool('format_citation', { ids: dois.slice(i, i + 20), style: 'bibtex' })) if (c.text && /^\s*@/.test(c.text)) out.push(c.text.trim());
    }
    return out.join('\n\n') + (out.length ? '\n' : '');
  }

  function chatItems(messages) {
    const items = [];
    for (const m of messages) {
      if ((m.role !== 'user' && m.role !== 'assistant') || m.isError) continue;
      const text = (m.content || '').trim();
      const imgs = m.images?.length ? m.images.map(() => t('export.image')).join(' ') : '';
      if (!text && !imgs) continue;
      items.push({ label: t(m.role === 'user' ? 'dlv.you' : 'dlv.assistant'), text: [imgs, text].filter(Boolean).join('\n\n') });
    }
    return items;
  }

  const doisOf = (messages) => window.BridgeProvenance?.collect?.(messages)?.dois || [];

  async function exportDocx(messages, title, single) {
    const items = single ? [{ label: '', text: (messages[0].content || '').trim() }] : chatItems(messages);
    if (!items.length || !items.some((x) => x.text)) { toast(t('dlv.empty')); return; }
    toast(t('dlv.working'));
    const dois = doisOf(messages);
    let refs = [], refsNote = '';
    if (dois.length) {
      try { const r = await formattedRefs(dois); refs = r.lines; refsNote = t('dlv.bibNote', { style: r.style }); }
      catch { refs = dois.map((d) => `https://doi.org/${d}`); toast(t('dlv.bibFail')); }
    }
    const date = new Date().toLocaleString(BridgeI18n.locale, { dateStyle: 'long', timeStyle: 'short' });
    try {
      const bytes = buildDocx({ title, subtitle: t('dlv.exportedOn', { date }), items, refsTitle: t('dlv.refs'), refs, refsNote, notice: t('prov.aiNotice'), lang: BridgeI18n.lang });
      saveBlob(slug(title) + '-' + new Date().toISOString().slice(0, 10) + '.docx', bytes, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      toast(t('dlv.saved'));
    } catch (e) { console.error(e); toast(t('dlv.fail')); }
  }

  // main.tex (+ refs.bib si hay DOI) del chat; null si no hay nada que exportar.
  async function texFiles(messages, title) {
    const items = chatItems(messages);
    if (!items.length) { toast(t('dlv.empty')); return null; }
    toast(t('dlv.working'));
    const dois = doisOf(messages);
    let bib = '';
    if (dois.length) { try { bib = await bibtexOf(dois); if (!bib) throw new Error('empty'); } catch { toast(t('dlv.bibtexFail')); bib = ''; } }
    const date = new Date().toLocaleDateString(BridgeI18n.locale, { dateStyle: 'long' });
    const tex = buildTex({ title, date, items, lang: BridgeI18n.lang, style: styleNow(), hasBib: !!bib, notice: t('prov.aiNotice') });
    const files = [{ name: 'main.tex', data: tex }];
    if (bib) files.push({ name: 'refs.bib', data: bib });
    return files;
  }

  async function exportTex(messages, title) {
    try {
      const files = await texFiles(messages, title);
      if (!files) return;
      saveBlob(slug(title) + '-' + new Date().toISOString().slice(0, 10) + '.zip', zip(files), 'application/zip');
      toast(t('dlv.saved'));
    } catch (e) { console.error(e); toast(t('dlv.fail')); }
  }

  // Compilar a PDF con Tectonic (latex.js) y verlo en el panel lateral.
  async function compileTex(messages, title) {
    if (!window.BridgeLatex?.openFiles) return;
    try {
      const files = await texFiles(messages, title);
      if (!files) return;
      await BridgeLatex.openFiles({ files: Object.fromEntries(files.map((f) => [f.name, f.data])), main: 'main.tex', title });
    } catch (e) { console.error(e); toast(t('dlv.fail')); }
  }

  // ---------- LanguageTool ----------
  let dlg = null;
  async function ltRequest(text) {
    const res = await fetch('/bridge/langtool', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('bridgeai.token'), 'X-BridgeAI-Lang': BridgeI18n.lang },
      body: JSON.stringify({ text, lang: BridgeI18n.lang }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : data.error?.message || 'HTTP ' + res.status);
    return data;
  }

  function closeDlg() { dlg?.remove(); dlg = null; document.querySelectorAll('.dlv-pop').forEach((p) => p.remove()); document.removeEventListener('keydown', onEsc); }
  const onEsc = (e) => { if (e.key === 'Escape') closeDlg(); };

  async function openCheck(rawText, { markdown, onApply } = {}) {
    if (!ltOn()) { toast(t('dlv.lt.off')); return; }
    let text = (markdown ? plainText(rawText) : String(rawText || '')).trim();
    if (!text) { toast(t('dlv.lt.noText')); return; }
    let cut = false;
    if (text.length > LT_MAX) { const k = text.lastIndexOf('\n', LT_MAX); text = text.slice(0, k > 2000 ? k : LT_MAX); cut = true; }
    closeDlg();
    dlg = mk('div', 'modal dlv-modal');
    const card = mk('div', 'modal-card dlv-card');
    const status = mk('p', 'muted dlv-status', t('dlv.lt.checking'));
    const view = mk('div', 'dlv-view');
    const actions = mk('div', 'modal-actions');
    const bCopy = mk('button', 'btn primary', t('dlv.lt.copy')); bCopy.type = 'button';
    const bApply = onApply ? mk('button', 'btn ghost', t('dlv.lt.apply')) : null; if (bApply) bApply.type = 'button';
    const bClose = mk('button', 'btn ghost', t('common.close')); bClose.type = 'button';
    actions.append(bCopy, ...(bApply ? [bApply] : []), mk('div', 'spacer'), bClose);
    card.append(mk('h2', '', t('dlv.lt.header')), mk('p', 'prov-note dlv-note', t('dlv.lt.sent')), status, view, actions);
    dlg.appendChild(card);
    dlg.addEventListener('mousedown', (e) => { if (e.target === dlg) closeDlg(); });
    bClose.addEventListener('click', closeDlg);
    bCopy.addEventListener('click', () => navigator.clipboard.writeText(text).then(() => toast(t('common.copied'))).catch(() => toast(t('common.copyFailed'))));
    bApply?.addEventListener('click', () => { onApply(text); closeDlg(); });
    document.addEventListener('keydown', onEsc);
    document.body.appendChild(dlg);

    let matches = [];
    let langName = '';
    try {
      const data = await ltRequest(text);
      matches = (data.matches || []).filter((m) => m.length > 0).sort((a, b) => a.offset - b.offset);
      langName = data.language?.detectedLanguage?.name || data.language?.name || '';
    } catch (e) { status.textContent = t('dlv.lt.fail', { err: e.message }); status.classList.add('dlv-err'); view.remove(); bCopy.remove(); bApply?.remove(); return; }

    const closePop = () => document.querySelectorAll('.dlv-pop').forEach((p) => p.remove());
    function render() {
      closePop();
      view.replaceChildren();
      let pos = 0;
      matches.forEach((m, k) => {
        if (m.offset < pos) return;
        if (m.offset > pos) view.appendChild(document.createTextNode(text.slice(pos, m.offset)));
        const mark = mk('mark', 'dlv-issue dlv-' + (/typo|spell|misspell/i.test(m.rule?.id + ' ' + m.rule?.category?.id) ? 'spell' : 'gram'), text.substr(m.offset, m.length));
        mark.dataset.k = k; mark.tabIndex = 0;
        view.appendChild(mark);
        pos = m.offset + m.length;
      });
      view.appendChild(document.createTextNode(text.slice(pos)));
      const n = matches.length;
      status.textContent = [n ? (n === 1 ? t('dlv.lt.count1') : t('dlv.lt.count', { n })) : t('dlv.lt.none'), langName && t('dlv.lt.lang', { lang: langName }), cut && t('dlv.lt.cut')].filter(Boolean).join(' · ');
    }
    function pop(mark) {
      closePop();
      const m = matches[+mark.dataset.k];
      const box = mk('div', 'dlv-pop');
      box.append(mk('div', 'dlv-pop-msg', m.message || m.shortMessage || ''));
      if (m.rule?.category?.name) box.append(mk('div', 'dlv-pop-cat', m.rule.category.name));
      const row = mk('div', 'dlv-pop-row');
      for (const r of (m.replacements || []).slice(0, 5)) {
        const b = mk('button', 'dlv-sug', r.value === '' ? '∅' : r.value); b.type = 'button';
        b.addEventListener('click', () => {
          const delta = r.value.length - m.length;
          text = text.slice(0, m.offset) + r.value + text.slice(m.offset + m.length);
          matches = matches.filter((x) => x !== m).map((x) => (x.offset > m.offset ? { ...x, offset: x.offset + delta } : x));
          render();
        });
        row.appendChild(b);
      }
      const ig = mk('button', 'dlv-ign', t('dlv.lt.ignore')); ig.type = 'button';
      ig.addEventListener('click', () => { matches = matches.filter((x) => x !== m); render(); });
      row.appendChild(ig);
      box.appendChild(row);
      document.body.appendChild(box);
      const r = mark.getBoundingClientRect();
      const bw = box.offsetWidth, bh = box.offsetHeight;
      box.style.left = Math.max(8, Math.min(window.innerWidth - bw - 8, r.left)) + 'px';
      box.style.top = (r.bottom + bh + 12 > window.innerHeight ? Math.max(8, r.top - bh - 6) : r.bottom + 6) + 'px';
    }
    view.addEventListener('click', (e) => { const mk2 = e.target.closest('mark.dlv-issue'); if (mk2) { e.stopPropagation(); pop(mk2); } else closePop(); });
    view.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('mark.dlv-issue')) { e.preventDefault(); pop(e.target); } });
    card.addEventListener('mousedown', (e) => { if (!e.target.closest('.dlv-issue,.dlv-pop')) closePop(); });
    render();
  }

  // ---------- Gráficos en artefactos ----------
  const CHART_URL = '/vendor/chartjs/chart.umd.js';
  function injectCharts(doc) {
    try {
      if (!/\bChart\b/.test(doc) || /chart(\.umd)?(\.min)?\.js/i.test(doc)) return doc;
      const tag = '<script src="' + location.origin + CHART_URL + '"></script>';
      if (/<head[^>]*>/i.test(doc)) return doc.replace(/<head[^>]*>/i, (m) => m + tag);
      if (/<html[^>]*>/i.test(doc)) return doc.replace(/<html[^>]*>/i, (m) => m + '<head>' + tag + '</head>');
      return tag + doc;
    } catch { return doc; }
  }

  // ---------- Ajustes ----------
  function buildSettings() {
    if ($('deliver-settings')) return;
    const host = $('settings-error');
    if (!host?.parentNode) return;
    const box = mk('div', 'deliver-settings'); box.id = 'deliver-settings';
    box.innerHTML = '<h2 class="sec"></h2><label class="switch-row"><input id="dlv-lt-toggle" type="checkbox"><span class="switch"></span><span class="dlv-lt-label"></span></label><p class="muted dlv-lt-note"></p>';
    host.parentNode.insertBefore(box, host);
    const fill = () => {
      box.querySelector('h2').textContent = t('dlv.lt.title');
      box.querySelector('.dlv-lt-label').textContent = t('dlv.lt.toggle');
      box.querySelector('.dlv-lt-note').textContent = t('dlv.lt.note');
    };
    fill();
    const cb = box.querySelector('#dlv-lt-toggle');
    cb.checked = ltOn();
    cb.addEventListener('change', () => { localStorage.setItem(LT_KEY, cb.checked ? '1' : '0'); syncUi(); });
    document.addEventListener('bridgeai:lang', fill);
    $('open-settings')?.addEventListener('click', () => { cb.checked = ltOn(); });
  }

  function syncUi() { document.documentElement.classList.toggle('dlv-lt-on', ltOn()); }

  // ---------- Menú de exportar, acciones de mensaje y compositor ----------
  const ICON_WORD = '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M8.5 12l1.5 5 2-5 2 5 1.5-5"/></svg>';
  const ICON_CHECK = '<svg viewBox="0 0 24 24"><path d="M4 7h10M4 12h7M4 17h5"/><path d="M13 16l3 3 5-6"/></svg>';

  function mountMenu() {
    const menu = $('export-menu');
    if (!menu || menu.querySelector('[data-dlv]')) return;
    const add = (id, key, fn) => {
      const b = mk('button'); b.type = 'button'; b.dataset.dlv = id; b.dataset.key = key; b.textContent = t(key);
      b.addEventListener('click', () => { menu.classList.add('hidden'); fn(); });
      menu.appendChild(b);
    };
    const chat = () => ({ msgs: H().state.messages, title: H().state.title || t('chat.untitled') });
    add('docx', 'dlv.menu.docx', () => { const c = chat(); exportDocx(c.msgs, c.title, false); });
    add('tex', 'dlv.menu.tex', () => { const c = chat(); exportTex(c.msgs, c.title); });
    if (window.BridgeLatex || document.querySelector('script[src="latex.js"]')) add('pdf', 'dlv.menu.pdf', () => { const c = chat(); compileTex(c.msgs, c.title); });
  }

  function decorateMessages() {
    document.querySelectorAll('#messages .msg.assistant:not(.error) .meta:not([data-dlv])').forEach((meta) => {
      meta.dataset.dlv = '1';
      const msgEl = meta.closest('.msg');
      const idx = +msgEl.dataset.index;
      const m = H()?.state.messages[idx];
      if (!m || !m.content) return;
      const w = mk('button', 'act', ''); w.type = 'button'; w.innerHTML = ICON_WORD;
      w.title = t('dlv.msg.docx'); w.setAttribute('aria-label', t('dlv.msg.docx')); w.dataset.key = 'dlv.msg.docx';
      w.addEventListener('click', () => {
        const first = (m.content.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/m) || [])[1];
        exportDocx([m], (first || t('dlv.answerTitle')).replace(/[*_`]/g, ''), true);
      });
      const c = mk('button', 'act dlv-check', ''); c.type = 'button'; c.innerHTML = ICON_CHECK;
      c.title = t('dlv.msg.check'); c.setAttribute('aria-label', t('dlv.msg.check')); c.dataset.key = 'dlv.msg.check';
      c.addEventListener('click', () => openCheck(m.content, { markdown: true }));
      const first = meta.querySelector('.act');
      meta.insertBefore(w, first?.nextSibling || meta.firstChild);
      meta.insertBefore(c, w.nextSibling);
    });
  }

  function mountComposer() {
    const bar = document.querySelector('#composer .composer-bar');
    if (!bar || $('dlv-composer-check')) return;
    const b = mk('button', 'icon-btn dlv-check', ''); b.type = 'button'; b.id = 'dlv-composer-check'; b.innerHTML = ICON_CHECK;
    b.title = t('dlv.lt.composer'); b.setAttribute('aria-label', t('dlv.lt.composer')); b.dataset.key = 'dlv.lt.composer';
    b.addEventListener('click', () => {
      const input = $('input');
      openCheck(input.value, { markdown: false, onApply: (fixed) => { input.value = fixed; input.dispatchEvent(new Event('input', { bubbles: true })); input.focus(); } });
    });
    const sp = bar.querySelector('.spacer');
    if (sp) bar.insertBefore(b, sp); else bar.appendChild(b);
  }

  document.addEventListener('bridgeai:lang', () => {
    document.querySelectorAll('[data-dlv][data-key]').forEach((b) => { b.textContent = t(b.dataset.key); });
    document.querySelectorAll('.dlv-check[data-key],[data-key^="dlv."]').forEach((b) => { if (b.tagName === 'BUTTON' && b.dataset.dlv === undefined) { b.title = t(b.dataset.key); b.setAttribute('aria-label', t(b.dataset.key)); } });
    if (dlg) closeDlg();
  });

  function systemNote() { return t('dlv.charts.note'); }

  function init() {
    syncUi();
    mountMenu(); mountComposer(); buildSettings();
    const box = $('messages');
    if (box) {
      let raf = 0;
      new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; decorateMessages(); }); }).observe(box, { childList: true, subtree: true });
      decorateMessages();
    }
  }
  init();

  window.BridgeDeliver = { _core: core, exportDocx, exportTex, compileTex, openCheck, injectCharts, systemNote, ltEnabled: ltOn };
})();
