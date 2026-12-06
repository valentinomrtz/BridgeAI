// Biblioteca local de referencias de BridgeAI (data/library.json).
// Almacén puro, sin red: guarda fichas, etiquetas por proyecto y notas, busca y
// exporta a BibTeX y RIS. Las rutas HTTP y las herramientas del modelo están en
// academic.mjs (que sí resuelve DOI contra las APIs permitidas).
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ToolError } from './tools.mjs';
import { L } from './lang.mjs';

const MAX_ITEMS = 20_000;
const MAX_TAGS = 20;
const MAX_NOTES = 20_000;

const str = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/<[^>]+>/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const doiOf = (v) => {
  const m = String(v || '').trim().replace(/^(https?:\/\/)?(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '').match(/^10\.\d{4,9}\/\S+$/);
  return m ? m[0].toLowerCase().replace(/[.,;]+$/, '') : '';
};

export function cleanTags(v) {
  const list = Array.isArray(v) ? v : String(v || '').split(/[,;\n]/);
  const out = [];
  for (const t of list) {
    const s = str(t, 40).replace(/^#/, '');
    if (s && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

function cleanAuthors(v) {
  const list = Array.isArray(v) ? v : String(v || '').replace(/\bet al\.?/gi, '').split(/;|\n| and (?=[A-Z])/);
  return list.map((a) => (typeof a === 'string' ? str(a, 120) : str(a?.family ? a.family + (a.given ? ', ' + a.given : '') : a?.name || a?.literal, 120))).filter(Boolean).slice(0, 100);
}

// Ficha limpia a partir de lo que llegue (modelo, tarjeta del chat, Zotero).
export function normalizePaper(p) {
  p = p && typeof p === 'object' ? p : {};
  const year = Number(p.year);
  const url = String(p.url || '');
  return {
    doi: doiOf(p.doi),
    pmid: /^\d{1,9}$/.test(String(p.pmid || '')) ? String(p.pmid) : '',
    arxiv_id: str(p.arxiv_id, 40),
    title: str(p.title, 500),
    authors: cleanAuthors(p.authors),
    year: Number.isInteger(year) && year > 1000 && year < 3000 ? year : null,
    venue: str(p.venue, 300),
    volume: str(p.volume, 30),
    issue: str(p.issue, 30),
    pages: str(p.pages, 40),
    publisher: str(p.publisher, 200),
    type: str(p.type, 60),
    abstract: str(p.abstract, 3000),
    url: /^https:\/\//i.test(url) ? url.slice(0, 500) : '',
    oa_pdf: /^https:\/\//i.test(String(p.oa_pdf || '')) ? String(p.oa_pdf).slice(0, 500) : '',
    source: str(p.source, 30),
  };
}

const sameWork = (a, b) => (a.doi && b.doi ? a.doi === b.doi : norm(a.title) === norm(b.title) && !!a.title && (a.year || 0) === (b.year || 0));

export function createLibrary({ dataDir, cslToRis }) {
  mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'library.json');
  let items = [];
  try {
    const d = JSON.parse(readFileSync(file, 'utf8'));
    if (Array.isArray(d?.items)) items = d.items;
  } catch { /* primera vez */ }

  function save() {
    const tmp = file + '.' + randomBytes(4).toString('hex') + '.tmp';
    writeFileSync(tmp, JSON.stringify({ version: 1, items }, null, 1));
    renameSync(tmp, file);
  }

  const tagList = () => {
    const m = new Map();
    for (const it of items) for (const t of it.tags || []) m.set(t, (m.get(t) || 0) + 1);
    return [...m].sort((a, b) => a[0].localeCompare(b[0])).map(([tag, count]) => ({ tag, count }));
  };

  function list({ q, tag, limit } = {}) {
    let out = items;
    if (tag) { const t = String(tag).toLowerCase(); out = out.filter((it) => (it.tags || []).some((x) => x.toLowerCase() === t)); }
    const words = norm(q).split(' ').filter(Boolean);
    if (words.length) {
      out = out.filter((it) => {
        const hay = norm([it.title, (it.authors || []).join(' '), it.venue, it.year, it.doi, (it.tags || []).join(' '), it.notes, it.abstract].join(' '));
        return words.every((w) => hay.includes(w));
      });
    }
    out = [...out].sort((a, b) => String(b.added).localeCompare(String(a.added)));
    return { total: out.length, items: limit ? out.slice(0, limit) : out };
  }

  // Añade fichas (sin duplicados por DOI o título+año). Devuelve { added, existing }.
  function add(papers, tags) {
    const added = [], existing = [];
    const t = cleanTags(tags);
    for (const raw of papers) {
      const p = normalizePaper(raw);
      if (!p.title) throw new ToolError(L('La ficha no tiene título.', 'The record has no title.'));
      const dup = items.find((x) => sameWork(x, p));
      if (dup) {
        const merged = cleanTags([...(dup.tags || []), ...t]);
        if (merged.length !== (dup.tags || []).length) dup.tags = merged;
        for (const [k, v] of Object.entries(p)) if (!dup[k] && v) dup[k] = v;
        existing.push(dup);
        continue;
      }
      if (items.length >= MAX_ITEMS) throw new ToolError(L('La biblioteca está llena.', 'The library is full.'));
      const it = { id: randomBytes(6).toString('hex'), ...p, tags: t, notes: '', added: new Date().toISOString() };
      items.push(it);
      added.push(it);
    }
    save();
    return { added, existing };
  }

  function update(id, body) {
    const it = items.find((x) => x.id === id);
    if (!it) throw new ToolError(L('Esa referencia no está en la biblioteca.', 'That reference is not in the library.'));
    if (body.tags !== undefined) it.tags = cleanTags(body.tags);
    if (body.notes !== undefined) it.notes = String(body.notes ?? '').replace(/\u0000/g, '').slice(0, MAX_NOTES);
    save();
    return it;
  }

  function remove(ids) {
    const set = new Set(ids);
    const before = items.length;
    items = items.filter((x) => !set.has(x.id));
    if (items.length !== before) save();
    return before - items.length;
  }

  const byIds = (ids) => (ids?.length ? ids.map((id) => items.find((x) => x.id === id)).filter(Boolean) : items);

  // ---------- Exportación ----------
  // "Apellido, Nombre" o "Nombre Apellido" -> { family, given }.
  function splitName(a) {
    a = String(a || '').trim();
    if (a.includes(',')) { const [f, ...g] = a.split(','); return { family: f.trim(), given: g.join(',').trim() }; }
    const p = a.split(/\s+/);
    if (p.length === 1) return { family: p[0], given: '' };
    // Formato PubMed "Apellido AB": iniciales en mayúsculas al final.
    if (/^[A-Z]{1,3}$/.test(p[p.length - 1]) && p.length === 2) return { family: p[0], given: p[1].split('').join('. ') + '.' };
    return { family: p[p.length - 1], given: p.slice(0, -1).join(' ') };
  }
  const ascii = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]/g, '');
  const bibEsc = (s) => String(s || '').replace(/\\/g, '\\textbackslash{}').replace(/([&%$#_])/g, '\\$1').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
  const STOPW = new Set(['a', 'an', 'the', 'of', 'on', 'in', 'for', 'to', 'and', 'el', 'la', 'los', 'las', 'de', 'del', 'un', 'una']);

  function bibKey(it, used) {
    const fam = ascii(splitName(it.authors?.[0] || '').family) || 'anon';
    const word = ascii((String(it.title || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).find((w) => !STOPW.has(w) && w.length > 2) || '');
    let key = fam + (it.year || '') + (word ? word[0].toUpperCase() + word.slice(1).toLowerCase() : '');
    let k = key, n = 2;
    while (used.has(k)) k = key + (n++);
    used.add(k);
    return k;
  }

  function bibtexType(it) {
    const t = String(it.type || '').toLowerCase();
    if (/book-chapter|chapter/.test(t)) return 'incollection';
    if (/book|monograph/.test(t)) return 'book';
    if (/proceedings|conference/.test(t)) return 'inproceedings';
    if (/thesis|dissertation/.test(t)) return 'phdthesis';
    if (/preprint|posted-content|dataset|report|software/.test(t) || (!it.venue && it.arxiv_id)) return 'misc';
    return 'article';
  }

  function toBibtex(sel) {
    const used = new Set();
    return sel.map((it) => {
      const type = bibtexType(it);
      const f = [];
      const add = (k, v) => { if (v !== undefined && v !== null && String(v).trim()) f.push(`  ${k} = {${k === 'title' ? '{' + bibEsc(v) + '}' : bibEsc(v)}}`); };
      const names = (it.authors || []).map((a) => { const n = splitName(a); return n.given ? `${n.family}, ${n.given}` : n.family; });
      if (names.length) f.push(`  author = {${names.map(bibEsc).join(' and ')}}`);
      add('title', it.title);
      add(type === 'article' ? 'journal' : type === 'misc' ? 'howpublished' : 'booktitle', it.venue);
      add('year', it.year);
      add('volume', it.volume);
      add('number', it.issue);
      if (it.pages) add('pages', String(it.pages).replace(/\s*[-–—]+\s*/, '--'));
      add('publisher', it.publisher);
      if (it.doi) f.push(`  doi = {${it.doi}}`);
      if (it.url) f.push(`  url = {${it.url}}`);
      if (it.arxiv_id) add('eprint', it.arxiv_id);
      if (it.pmid) add('pmid', it.pmid);
      if ((it.tags || []).length) add('keywords', it.tags.join(', '));
      if (it.abstract) add('abstract', it.abstract);
      return `@${type}{${bibKey(it, used)},\n${f.join(',\n')}\n}`;
    }).join('\n\n') + '\n';
  }

  const RIS_CSL = (t) => { t = String(t || '').toLowerCase(); return /chapter/.test(t) ? 'chapter' : /book|monograph/.test(t) ? 'book' : /proceedings|conference/.test(t) ? 'paper-conference' : /thesis|dissertation/.test(t) ? 'thesis' : /dataset/.test(t) ? 'dataset' : /report/.test(t) ? 'report' : 'article-journal'; };
  function toRis(sel) {
    return sel.map((it) => {
      const csl = {
        type: RIS_CSL(it.type),
        author: (it.authors || []).map((a) => { const n = splitName(a); return n.given ? { family: n.family, given: n.given } : { literal: n.family }; }),
        title: it.title,
        'container-title': it.venue,
        issued: it.year ? { 'date-parts': [[it.year]] } : undefined,
        volume: it.volume, issue: it.issue, page: it.pages, publisher: it.publisher, DOI: it.doi, URL: it.url,
      };
      const lines = cslToRis(csl).split('\n');
      const er = lines.pop(); // ER
      if (it.abstract) lines.push(`AB  - ${it.abstract}`);
      for (const t of it.tags || []) lines.push(`KW  - ${t}`);
      if (it.notes) lines.push(`N1  - ${String(it.notes).replace(/\s+/g, ' ').trim()}`);
      lines.push(er);
      return lines.join('\n');
    }).join('\n\n') + '\n';
  }

  function exportText(format, ids) {
    const sel = byIds(ids);
    if (!sel.length) throw new ToolError(L('No hay referencias que exportar.', 'There are no references to export.'));
    if (format === 'ris') return { format, count: sel.length, filename: 'bridgeai-library.ris', text: toRis(sel) };
    if (format === 'bibtex') return { format, count: sel.length, filename: 'bridgeai-library.bib', text: toBibtex(sel) };
    throw new ToolError(L('Formato no válido: usa bibtex o ris.', 'Invalid format: use bibtex or ris.'));
  }

  // Cita sencilla local para fichas sin DOI (el resto se formatea con los metadatos oficiales).
  function plainCitation(it) {
    const au = (it.authors || []).slice(0, 6).map((a) => { const n = splitName(a); const ini = String(n.given || '').split(/[\s.]+/).filter(Boolean).map((g) => g[0].toUpperCase() + '.').join(' '); return n.family + (ini ? ', ' + ini : ''); }).join(', ') + ((it.authors || []).length > 6 ? ' et al.' : '');
    return [au, it.year ? `(${it.year}).` : '', it.title ? it.title.replace(/\.?$/, '.') : '', it.venue ? it.venue + (it.volume ? ', ' + it.volume : '') + (it.issue ? `(${it.issue})` : '') + (it.pages ? ', ' + it.pages : '') + '.' : '', it.doi ? 'https://doi.org/' + it.doi : it.url].filter(Boolean).join(' ');
  }

  return { list, add, update, remove, exportText, tagList, byIds, plainCitation, get count() { return items.length; } };
}
