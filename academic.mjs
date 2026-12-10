// Fuentes académicas de BridgeAI: búsqueda de artículos, fichas, verificación
// de referencias, formateo de citas y comprobación de revistas.
// - Solo se conecta a una lista fija de APIs públicas (ALLOWED_HOSTS). Las URLs
//   se construyen aquí; nunca se acepta una URL del modelo.
// - Cola por servicio (respeta sus límites), caché en memoria y tiempo límite.
// - Privacidad: el email solo se envía si el usuario lo ha puesto en Ajustes.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import dns from 'node:dns';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ToolError } from './tools.mjs';
import { isPrivateAddress } from './web.mjs';
import { L, getLang } from './lang.mjs';
import { createLibrary, normalizePaper, cleanTags } from './library.mjs';

const UA = 'BridgeAI (academic assistant)';
const TIMEOUT_MS = 20_000;
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 4;
const CACHE_MAX = 500;
const CACHE_TTL = 60 * 60 * 1000;
const MAX_WAITING = 80; // peticiones en cola por servicio
const MAX_RESULTS = 10;
const MAX_REFS = 25;
const MAX_IDS = 20;
const ABSTRACT_SEARCH = 800;
const ABSTRACT_PAPER = 2500;

// Servicios permitidos: concurrencia y separación mínima entre peticiones (ms).
const HOSTS = {
  'api.openalex.org': { conc: 4, gap: 125, name: 'OpenAlex' },       // ≤ 8/s
  'api.crossref.org': { conc: 1, gap: 250, name: 'Crossref' },       // búsquedas: 1/s (ver QUERY_GAP)
  'api.datacite.org': { conc: 2, gap: 500, name: 'DataCite' },
  'eutils.ncbi.nlm.nih.gov': { conc: 1, gap: 340, name: 'PubMed' },  // ≤ 3/s sin clave
  'www.ebi.ac.uk': { conc: 2, gap: 500, name: 'Europe PMC' },
  'export.arxiv.org': { conc: 1, gap: 3000, name: 'arXiv' },         // 3 s entre llamadas
  'doi.org': { conc: 2, gap: 500, name: 'doi.org' },
  'doaj.org': { conc: 1, gap: 500, name: 'DOAJ' },
  'api.unpaywall.org': { conc: 2, gap: 500, name: 'Unpaywall' },
  'api.semanticscholar.org': { conc: 1, gap: 1100, name: 'Semantic Scholar' }, // sin clave: ~1 petición/s
  'api.core.ac.uk': { conc: 1, gap: 1000, name: 'CORE' },                    // v3, funciona sin clave (con límites)
  // Destinos de las redirecciones de doi.org (negociación de contenido).
  'data.crosscite.org': { conc: 2, gap: 500, name: 'DataCite' },
  'data.datacite.org': { conc: 2, gap: 500, name: 'DataCite' },
  'data.crossref.org': { conc: 1, gap: 250, name: 'Crossref' },
};
export const ALLOWED_HOSTS = Object.freeze(Object.keys(HOSTS));

// ---------- Red ----------
class LRU {
  constructor(max, ttl) { this.max = max; this.ttl = ttl; this.map = new Map(); }
  get(k) {
    const e = this.map.get(k);
    if (!e) return undefined;
    if (e.exp < Date.now()) { this.map.delete(k); return undefined; }
    this.map.delete(k); this.map.set(k, e);
    return e.v;
  }
  set(k, v) {
    this.map.delete(k);
    this.map.set(k, { v, exp: Date.now() + this.ttl });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
  }
}

const buckets = new Map();
function pump(host) {
  const cfg = HOSTS[host];
  const b = buckets.get(host);
  while (b.active < cfg.conc && b.waiters.length) {
    const now = Date.now();
    if (now < b.next) {
      if (!b.timer) b.timer = setTimeout(() => { b.timer = null; pump(host); }, b.next - now);
      return;
    }
    const w = b.waiters.shift();
    b.active++;
    b.next = now + (w.gap ?? cfg.gap);
    let done = false;
    w.resolve(() => { if (!done) { done = true; b.active--; pump(host); } });
  }
}
function slot(host, gap) {
  if (!buckets.has(host)) buckets.set(host, { active: 0, next: 0, waiters: [], timer: null });
  const b = buckets.get(host);
  if (b.waiters.length >= MAX_WAITING) throw new ToolError(L(`${HOSTS[host].name} tiene demasiadas consultas en cola; inténtalo en un momento.`, `${HOSTS[host].name} has too many queued requests; try again shortly.`));
  return new Promise((resolve) => { b.waiters.push({ resolve, gap }); pump(host); });
}

// Comprobación best-effort: si el nombre resuelve a una IP privada, no se conecta.
const dnsOk = new LRU(50, 10 * 60 * 1000);
function checkDns(host) {
  if (dnsOk.get(host)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    dns.lookup(host, { all: true, verbatim: true }, (err, addrs) => {
      if (err || !addrs?.length) return resolve(); // sin DNS local (p. ej. tras un proxy): fetch decidirá
      if (addrs.some((a) => isPrivateAddress(a.address))) return reject(new ToolError(L(`Bloqueado por seguridad: ${host} apunta a una dirección privada.`, `Blocked for security: ${host} points to a private address.`)));
      dnsOk.set(host, true);
      resolve();
    });
  });
}

function checkTarget(u) {
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') || !HOSTS[u.hostname]) {
    throw new ToolError(L(`Destino no permitido para las fuentes académicas: ${u.hostname}`, `Destination not allowed for academic sources: ${u.hostname}`));
  }
}

async function readCapped(res) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) { await reader.cancel().catch(() => {}); throw new ToolError(L('La respuesta del servicio es demasiado grande.', 'The service response is too large.')); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const cache = new LRU(CACHE_MAX, CACHE_TTL);
// Se registra cada host contactado (para pruebas y auditoría).
export const requestLog = [];

// GET a una URL de la lista fija. Devuelve { status, type, text, url }.
async function get(url, { accept = 'application/json', gap } = {}) {
  let u = new URL(url);
  checkTarget(u);
  const key = accept + ' ' + u.href;
  const hit = cache.get(key);
  if (hit) return hit;
  let retried = false;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    checkTarget(u);
    const host = u.hostname;
    await checkDns(host);
    const release = await slot(host, gap);
    let res, text;
    try {
      requestLog.push(host);
      if (requestLog.length > 1000) requestLog.splice(0, 500);
      res = await fetch(u, { redirect: 'manual', headers: { 'User-Agent': UA, Accept: accept }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      text = res.status >= 300 && res.status < 400 ? '' : await readCapped(res);
    } catch (err) {
      if (err instanceof ToolError) throw err;
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') throw new ToolError(L(`${HOSTS[host].name} tardó demasiado en responder.`, `${HOSTS[host].name} took too long to respond.`));
      throw new ToolError(L(`No se pudo conectar con ${HOSTS[host].name}.`, `Could not connect to ${HOSTS[host].name}.`));
    } finally {
      release();
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      u = new URL(res.headers.get('location'), u);
      continue; // checkTarget al principio del bucle: solo hosts de la lista
    }
    if ((res.status === 429 || res.status === 503) && !retried) {
      retried = true;
      const ra = Number(res.headers.get('retry-after'));
      await new Promise((r) => setTimeout(r, Math.min(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 2000, 8000)));
      hop--;
      continue;
    }
    const out = { status: res.status, type: String(res.headers.get('content-type') || ''), text, url: u.href };
    if (res.status === 200 || res.status === 404) cache.set(key, out);
    return out;
  }
  throw new ToolError(L('Demasiadas redirecciones.', 'Too many redirects.'));
}

function serviceError(url, status) {
  const name = HOSTS[new URL(url).hostname]?.name || 'API';
  if (status === 429) return new ToolError(L(`${name} está limitando las consultas (429). Espera un poco y vuelve a intentarlo.`, `${name} is rate limiting requests (429). Wait a little and try again.`));
  return new ToolError(L(`${name} respondió con un error ${status}.`, `${name} responded with error ${status}.`));
}

// JSON o null si no existe (404).
async function getJson(url, opts) {
  const r = await get(url, opts);
  if (r.status === 404 || r.status === 410) return null;
  if (r.status !== 200) throw serviceError(url, r.status);
  try { return JSON.parse(r.text); } catch { throw new ToolError(L('Respuesta no válida de ', 'Invalid response from ') + (HOSTS[new URL(url).hostname]?.name || 'API') + '.'); }
}

async function getText(url, opts) {
  const r = await get(url, opts);
  if (r.status === 404 || r.status === 410) return null;
  if (r.status !== 200) throw serviceError(url, r.status);
  return r.text;
}

const qs = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(String(v))).join('&');

// ---------- Utilidades de texto ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeXml(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') { const c = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(c); } catch { return m; } }
    return ENT[e.toLowerCase()] ?? m;
  });
}
const stripTags = (s) => decodeXml(String(s || '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
const oneLine = (s, n = 300) => clip(String(s ?? '').replace(/[\r\n\t]+/g, ' '), n);

const STOP = new Set(['a', 'an', 'the', 'of', 'and', 'in', 'on', 'for', 'to', 'with', 'by', 'at', 'from', 'de', 'la', 'el', 'los', 'las', 'y', 'en', 'del', 'por', 'para', 'un', 'una', 'e', 'o', 'et', 'des', 'der', 'die', 'und', 'is', 'are', 'be', 'you', 'we', 'it', 'its', 'this', 'that', 'as', 'or', 'es', 'se', 'al', 'lo']);
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/<[^>]+>/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const tokens = (s) => norm(s).split(' ').filter((w) => w && !STOP.has(w));
const cleanTitle = (s) => String(s || '').replace(/^\s*(retracted|withdrawn|retraction)\s*(article)?\s*[:.-]\s*/i, '');

function jaccard(a, b) {
  const A = new Set(norm(a).split(' ').filter(Boolean)), B = new Set(norm(b).split(' ').filter(Boolean));
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  return n / (A.size + B.size - n);
}
function levRatio(a, b) {
  a = norm(a).slice(0, 300); b = norm(b).slice(0, 300);
  if (!a || !b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}
// Qué parte de las palabras de `part` aparece en `whole`.
function containment(part, whole) {
  const P = tokens(part), W = new Set(tokens(whole));
  if (!P.length) return 0;
  return P.filter((w) => W.has(w)).length / P.length;
}

// ---------- Identificadores ----------
const DOI_RE = /\b(10\.\d{4,9}\/[^\s"<>]+)/i;
export function cleanDoi(raw) {
  let d = String(raw || '').trim();
  try { d = decodeURIComponent(d); } catch { /* tal cual */ }
  d = d.replace(/^(https?:\/\/)?(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  const m = d.match(DOI_RE);
  if (!m) return null;
  d = m[1];
  // Quitar puntuación final, respetando paréntesis equilibrados (10.1016/S0140-6736(97)11096-0).
  for (;;) {
    const last = d.slice(-1);
    if (/[.,;:'"\]}>*_]/.test(last)) { d = d.slice(0, -1); continue; }
    if (last === ')' && (d.match(/\(/g) || []).length < (d.match(/\)/g) || []).length) { d = d.slice(0, -1); continue; }
    break;
  }
  return /^10\.\d{4,9}\/\S+$/.test(d) ? d.toLowerCase() : null;
}

function parseId(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const doi = /(^|doi\.org\/|doi:\s*)10\.\d{4,9}\//i.test(s) ? cleanDoi(s) : null;
  if (doi) {
    const ax = doi.match(/^10\.48550\/arxiv\.(.+)$/i);
    return ax ? { type: 'arxiv', id: ax[1], doi } : { type: 'doi', id: doi };
  }
  let m = s.match(/arxiv\.org\/(?:abs|pdf)\/([^\s?#]+?)(?:\.pdf)?(?:[?#].*)?$/i) || s.match(/^(?:arxiv:\s*)?(\d{4}\.\d{4,5}(?:v\d+)?)$/i) || s.match(/^(?:arxiv:\s*)?([a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?)$/i);
  if (m) return { type: 'arxiv', id: m[1] };
  m = s.match(/^(?:pmid:?\s*)?(\d{1,9})$/i) || s.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d{1,9})/i);
  if (m) return { type: 'pmid', id: m[1] };
  m = s.match(/^(?:pmcid:?\s*)?(PMC\d{3,10})$/i);
  if (m) return { type: 'pmcid', id: m[1].toUpperCase() };
  return null;
}

// ---------- Registros ----------
function authorsShort(list, n = 5) {
  const a = (list || []).filter(Boolean);
  if (!a.length) return '';
  return a.slice(0, n).join('; ') + (a.length > n ? ' et al.' : '');
}

const RETRACT_TYPES = new Set(['retraction', 'withdrawal', 'removal', 'partial_retraction']);
function retractionFrom(updates, title) {
  const notices = (updates || []).map((u) => ({ type: String(u.type || '').toLowerCase().replace(/[\s-]+/g, '_'), doi: u.DOI ? String(u.DOI).toLowerCase() : undefined, date: u.updated?.['date-time']?.slice(0, 10), source: u.source }));
  let status = null;
  if (notices.some((n) => RETRACT_TYPES.has(n.type)) || /^\s*retracted\b/i.test(title || '')) status = 'retracted';
  else if (notices.some((n) => n.type === 'expression_of_concern')) status = 'expression_of_concern';
  else if (notices.some((n) => ['correction', 'erratum', 'corrigendum'].includes(n.type))) status = 'corrected';
  return { status, notices: notices.slice(0, 6) };
}

function fromCrossref(m) {
  if (!m) return null;
  const title = [((m.title || [])[0] || ''), ((m.subtitle || [])[0] || '')].filter(Boolean).join(': ');
  const date = m.issued?.['date-parts']?.[0] || m.published?.['date-parts']?.[0] || m['published-print']?.['date-parts']?.[0] || m['published-online']?.['date-parts']?.[0] || [];
  const authors = (m.author || []).map((a) => (a.family ? a.family + (a.given ? ', ' + a.given : '') : a.name)).filter(Boolean);
  const retraction = retractionFrom(m['updated-by'], title);
  const notice = (m['update-to'] || []).find((u) => RETRACT_TYPES.has(String(u.type || '').toLowerCase()));
  return {
    title: stripTags(title),
    authors,
    first_author_family: m.author?.[0]?.family || m.author?.[0]?.name || '',
    year: date[0] || null,
    venue: stripTags((m['container-title'] || [])[0] || '') || (m.type === 'book' || m.type === 'monograph' ? m.publisher : '') || '',
    volume: m.volume, issue: m.issue, pages: m.page,
    publisher: m.publisher,
    issn: m.ISSN?.[0],
    doi: String(m.DOI || '').toLowerCase(),
    type: m.type,
    cited_by: m['is-referenced-by-count'],
    abstract: m.abstract ? stripTags(m.abstract) : undefined,
    retraction,
    is_retraction_notice: notice ? { doi: String(notice.DOI || '').toLowerCase(), type: notice.type } : undefined,
    url: m.DOI ? 'https://doi.org/' + String(m.DOI).toLowerCase() : m.URL,
    source: 'crossref',
  };
}

function fromDatacite(d) {
  const a = d?.data?.attributes;
  if (!a) return null;
  const title = a.titles?.[0]?.title || '';
  const authors = (a.creators || []).map((c) => (c.familyName ? c.familyName + (c.givenName ? ', ' + c.givenName : '') : c.name)).filter(Boolean);
  return {
    title: stripTags(title),
    authors,
    first_author_family: a.creators?.[0]?.familyName || a.creators?.[0]?.name || '',
    year: a.publicationYear || null,
    venue: a.container?.title || a.publisher?.name || a.publisher || '',
    publisher: a.publisher?.name || a.publisher,
    doi: String(a.doi || '').toLowerCase(),
    type: a.types?.resourceTypeGeneral || a.types?.resourceType,
    abstract: a.descriptions?.find((x) => x.descriptionType === 'Abstract')?.description,
    retraction: { status: null, notices: [] },
    url: a.doi ? 'https://doi.org/' + String(a.doi).toLowerCase() : a.url,
    source: 'datacite',
  };
}

function rebuildAbstract(inv) {
  if (!inv || typeof inv !== 'object') return '';
  const words = [];
  for (const [w, pos] of Object.entries(inv)) for (const p of pos) if (p < 5000) words[p] = w;
  return words.filter((w) => w !== undefined).join(' ');
}

const OA_SELECT = 'id,doi,display_name,publication_year,authorships,primary_location,best_oa_location,open_access,cited_by_count,abstract_inverted_index,type,is_retracted,ids';
function fromOpenAlex(w, absMax = ABSTRACT_SEARCH) {
  if (!w) return null;
  const doi = w.doi ? cleanDoi(w.doi) : null;
  const pmid = w.ids?.pmid ? String(w.ids.pmid).replace(/\D/g, '') : undefined;
  return {
    title: stripTags(w.display_name || w.title || ''),
    authors: (w.authorships || []).map((a) => a.author?.display_name).filter(Boolean),
    year: w.publication_year || null,
    venue: w.primary_location?.source?.display_name || '',
    doi: doi || undefined,
    pmid: pmid || undefined,
    type: w.type,
    cited_by: w.cited_by_count,
    is_oa: w.open_access?.is_oa,
    oa_pdf: w.best_oa_location?.pdf_url || w.open_access?.oa_url || undefined,
    abstract: clip(rebuildAbstract(w.abstract_inverted_index), absMax) || undefined,
    is_retracted: w.is_retracted || undefined,
    url: doi ? 'https://doi.org/' + doi : w.id,
    openalex_id: w.id ? String(w.id).replace('https://openalex.org/', '') : undefined,
    source: 'openalex',
  };
}

// Forma compacta para resultados de búsqueda.
function compact(r) {
  return {
    title: r.title,
    authors: authorsShort(r.authors),
    year: r.year ?? undefined,
    venue: r.venue ? clip(r.venue, 100) : undefined,
    doi: r.doi || undefined,
    pmid: r.pmid || undefined,
    arxiv_id: r.arxiv_id || undefined,
    type: r.type || undefined,
    cited_by: r.cited_by ?? undefined,
    oa_pdf: r.oa_pdf || undefined,
    abstract: r.abstract ? clip(r.abstract, ABSTRACT_SEARCH) : undefined,
    is_retracted: r.is_retracted || undefined,
    url: r.url,
    source: r.source,
  };
}

// ---------- PubMed / Europe PMC / arXiv ----------
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i')); return m ? m[1] : ''; };
const tagsAll = (xml, name) => [...xml.matchAll(new RegExp(`<${name}\\b([^>]*)>([\\s\\S]*?)</${name}>`, 'gi'))].map((m) => ({ attrs: m[1], body: m[2] }));

function parsePubmedXml(xml) {
  return xml.split(/<PubmedArticle>/).slice(1).map((a) => {
    const pmid = stripTags(tag(a, 'PMID'));
    const abs = tagsAll(a, 'AbstractText').map((x) => { const lab = x.attrs.match(/Label="([^"]+)"/); return (lab ? lab[1] + ': ' : '') + stripTags(x.body); }).join(' ');
    const authors = tagsAll(a, 'Author').map((x) => { const last = stripTags(tag(x.body, 'LastName')); const ini = stripTags(tag(x.body, 'Initials')); return last ? last + (ini ? ' ' + ini : '') : stripTags(tag(x.body, 'CollectiveName')); }).filter(Boolean);
    const pubDate = tag(a, 'PubDate');
    const year = Number((stripTags(tag(pubDate, 'Year')) || stripTags(tag(pubDate, 'MedlineDate'))).match(/\d{4}/)?.[0]) || null;
    const ids = tagsAll(a, 'ArticleId');
    const doi = cleanDoi(stripTags(ids.find((x) => /IdType="doi"/.test(x.attrs))?.body || '')) || undefined;
    const pmc = stripTags(ids.find((x) => /IdType="pmc"/.test(x.attrs))?.body || '') || undefined;
    const types = tagsAll(a, 'PublicationType').map((x) => stripTags(x.body));
    return {
      title: stripTags(tag(a, 'ArticleTitle')),
      authors,
      year,
      venue: stripTags(tag(tag(a, 'Journal'), 'Title')) || stripTags(tag(a, 'MedlineTA')),
      doi, pmid, pmcid: pmc,
      type: types.find((x) => !/^(Journal Article|Research Support)/.test(x)) || types[0],
      oa_pdf: pmc ? `https://www.ncbi.nlm.nih.gov/pmc/articles/${pmc}/` : undefined,
      abstract: abs || undefined,
      is_retracted: types.includes('Retracted Publication') || undefined,
      url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      source: 'pubmed',
    };
  });
}

function fromEuropePmc(r) {
  const pdf = (r.fullTextUrlList?.fullTextUrl || []).find((f) => /open|free/i.test(f.availability || '') && f.documentStyle === 'pdf')
    || (r.fullTextUrlList?.fullTextUrl || []).find((f) => /open|free/i.test(f.availability || ''));
  const types = r.pubTypeList?.pubType || [];
  return {
    title: stripTags(r.title || ''),
    authors: (r.authorList?.author || []).map((a) => a.fullName || a.collectiveName).filter(Boolean),
    year: Number(r.pubYear) || null,
    venue: r.journalInfo?.journal?.title || r.bookOrReportDetails?.publisher || '',
    doi: r.doi ? cleanDoi(r.doi) : undefined,
    pmid: r.pmid || undefined,
    pmcid: r.pmcid || undefined,
    type: types[0],
    cited_by: r.citedByCount,
    oa_pdf: pdf?.url || undefined,
    abstract: r.abstractText ? stripTags(r.abstractText) : undefined,
    is_retracted: types.some((t) => /retracted publication/i.test(t)) || undefined,
    url: r.doi ? 'https://doi.org/' + cleanDoi(r.doi) : r.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${r.pmid}/` : `https://europepmc.org/article/${r.source}/${r.id}`,
    source: 'europepmc',
  };
}

const S2_FIELDS = 'title,authors,year,venue,externalIds,abstract,citationCount,openAccessPdf,publicationTypes,url';
function fromSemanticScholar(p) {
  if (!p?.title) return null;
  const ext = p.externalIds || {};
  const doi = ext.DOI ? cleanDoi(ext.DOI) : null;
  return {
    title: stripTags(p.title),
    authors: (p.authors || []).map((a) => a.name).filter(Boolean),
    year: p.year || null,
    venue: p.venue || '',
    doi: doi || undefined,
    pmid: ext.PubMed ? String(ext.PubMed) : undefined,
    arxiv_id: ext.ArXiv || undefined,
    type: (p.publicationTypes || [])[0] || undefined,
    cited_by: p.citationCount,
    oa_pdf: p.openAccessPdf?.url || undefined,
    abstract: p.abstract ? clip(p.abstract, ABSTRACT_SEARCH) : undefined,
    url: doi ? 'https://doi.org/' + doi : p.url,
    source: 'semanticscholar',
  };
}

function fromCore(w) {
  if (!w?.title) return null;
  const doi = w.doi ? cleanDoi(w.doi) : null;
  const dl = String(w.downloadUrl || '');
  return {
    title: stripTags(w.title),
    authors: (w.authors || []).map((a) => a.name).filter(Boolean),
    year: Number(w.yearPublished) || null,
    venue: (w.journals || [])[0]?.title || w.publisher || '',
    doi: doi || undefined,
    type: w.documentType || undefined,
    cited_by: w.citationCount || undefined,
    oa_pdf: /^https:\/\//i.test(dl) ? dl : undefined,
    abstract: w.abstract ? clip(stripTags(w.abstract), ABSTRACT_SEARCH) : undefined,
    url: doi ? 'https://doi.org/' + doi : (w.links || []).map((l) => l.url).find((u) => /^https:\/\//i.test(u || '')) || (w.id ? 'https://core.ac.uk/works/' + w.id : undefined),
    source: 'core',
  };
}

function parseArxiv(xml) {
  return xml.split(/<entry>/).slice(1).map((e) => {
    const idUrl = stripTags(tag(e, 'id'));
    const id = idUrl.replace(/^https?:\/\/arxiv\.org\/abs\//, '');
    const doi = cleanDoi(stripTags(tag(e, 'arxiv:doi'))) || undefined;
    return {
      title: stripTags(tag(e, 'title')),
      authors: tagsAll(e, 'author').map((a) => stripTags(tag(a.body, 'name'))).filter(Boolean),
      year: Number(stripTags(tag(e, 'published')).slice(0, 4)) || null,
      venue: stripTags(tag(e, 'arxiv:journal_ref')) || 'arXiv',
      doi: doi || undefined,
      arxiv_id: id,
      type: 'preprint',
      oa_pdf: `https://arxiv.org/pdf/${id}`,
      abstract: stripTags(tag(e, 'summary')),
      url: `https://arxiv.org/abs/${id}`,
      source: 'arxiv',
    };
  }).filter((r) => r.arxiv_id && r.title && !/^Error$/i.test(r.title));
}

const BIOMED_RE = /\b(patient|clinic|clinical|disease|cancer|tumou?r|therap|treatment|trial|drug|dose|gene|genom|protein|cell|virus|viral|covid|sars|vaccin|infect|diabet|cardio|heart|brain|neuro|surgery|surgical|hospital|medic|pharma|epidemiolog|mortality|syndrome|enfermedad|paciente|tratamiento|ensayo|fármaco|farmaco|cáncer|vacuna|clínic|salud|health|nurs|enfermer)/i;

// ---------- Fábrica ----------
function writeAtomic(file, text) {
  const tmp = file + '.' + randomBytes(4).toString('hex') + '.tmp';
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

const EMAIL_RE = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,190}\.[a-z]{2,24}$/i;
const KEY_RE = /^[A-Za-z0-9_-]{8,128}$/;

export function createAcademic({ dataDir }) {
  mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'academic.json');
  let settings = { email: '', openalex_key: '', citation_style: 'apa' };
  try { settings = { ...settings, ...JSON.parse(readFileSync(file, 'utf8')) }; } catch { /* primera vez */ }

  const email = () => (EMAIL_RE.test(settings.email || '') ? settings.email : '');
  const queryGap = () => (email() ? 500 : 1000);

  function view() {
    return { email: settings.email || '', has_openalex_key: !!settings.openalex_key, citation_style: settings.citation_style || 'apa', sources: ALLOWED_HOSTS.filter((h) => !h.startsWith('data.')) };
  }
  function update(body) {
    const next = { ...settings };
    if (body.email !== undefined) {
      const e = String(body.email || '').trim();
      if (e && !EMAIL_RE.test(e)) throw new ToolError(L('El email no es válido.', 'The email is not valid.'));
      next.email = e;
    }
    if (body.openalex_key !== undefined) {
      const k = String(body.openalex_key || '').trim();
      if (k && !KEY_RE.test(k)) throw new ToolError(L('La clave de OpenAlex no es válida.', 'The OpenAlex key is not valid.'));
      next.openalex_key = k;
    }
    if (body.citation_style !== undefined) {
      const c = String(body.citation_style || '');
      if (!['apa', 'vancouver', 'ieee', 'chicago', 'iso690'].includes(c)) throw new ToolError(L('Estilo de cita no válido.', 'Invalid citation style.'));
      next.citation_style = c;
    }
    settings = next;
    writeAtomic(file, JSON.stringify(settings, null, 2));
    return view();
  }

  // Parámetros de identificación: solo si el usuario los ha configurado.
  const oaAuth = () => ({ api_key: settings.openalex_key || undefined, mailto: email() || undefined });
  const crMail = () => ({ mailto: email() || undefined });
  const ncbiAuth = () => ({ tool: 'BridgeAI', email: email() || undefined });

  // --- Consultas básicas ---
  async function crossrefWork(doi) {
    const d = await getJson(`https://api.crossref.org/works/${encodeURIComponent(doi)}?${qs(crMail())}`);
    return d?.message ? fromCrossref(d.message) : null;
  }
  async function dataciteWork(doi) {
    return fromDatacite(await getJson(`https://api.datacite.org/dois/${encodeURIComponent(doi)}`));
  }
  async function openalexWork(key, absMax) {
    const w = await getJson(`https://api.openalex.org/works/${encodeURIComponent(key)}?${qs({ select: OA_SELECT, ...oaAuth() })}`);
    return fromOpenAlex(w, absMax);
  }
  async function doiExists(doi) {
    const d = await getJson(`https://doi.org/api/handles/${encodeURIComponent(doi)}`).catch(() => null);
    return d?.responseCode === 1;
  }
  async function crossrefNotices(doi) {
    const d = await getJson(`https://api.crossref.org/works?${qs({ filter: 'updates:' + doi, rows: 5, select: 'DOI,type,update-to', ...crMail() })}`, { gap: queryGap() });
    const out = [];
    for (const it of d?.message?.items || []) for (const u of it['update-to'] || []) if (String(u.DOI || '').toLowerCase() === doi) out.push({ ...u, DOI: it.DOI });
    return out;
  }
  async function unpaywall(doi) {
    if (!email()) return null;
    const d = await getJson(`https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?${qs({ email: email() })}`).catch(() => null);
    if (!d) return null;
    return { is_oa: d.is_oa, oa_status: d.oa_status, oa_pdf: d.best_oa_location?.url_for_pdf || d.best_oa_location?.url || undefined };
  }

  // URLs de PDF en acceso abierto (legales) para un DOI: OpenAlex, Unpaywall (si hay email) y arXiv.
  async function pdfLocations(rawDoi) {
    const doi = cleanDoi(rawDoi);
    if (!doi) return [];
    const out = [];
    const add = (url, source) => { if (url && /^https?:\/\//i.test(url) && !out.some((x) => x.url === url)) out.push({ url, source }); };
    const ax = doi.match(/^10\.48550\/arxiv\.(.+)$/i);
    if (ax) add('https://arxiv.org/pdf/' + ax[1], 'arXiv');
    const w = await getJson(`https://api.openalex.org/works/${encodeURIComponent('doi:' + doi)}?${qs({ select: 'best_oa_location,locations', ...oaAuth() })}`).catch(() => null);
    if (w) {
      add(w.best_oa_location?.pdf_url, 'OpenAlex');
      for (const l of w.locations || []) if (l.is_oa) add(l.pdf_url, l.source?.display_name || 'OpenAlex');
    }
    if (email()) {
      const d = await getJson(`https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?${qs({ email: email() })}`).catch(() => null);
      add(d?.best_oa_location?.url_for_pdf, 'Unpaywall');
      for (const l of d?.oa_locations || []) add(l.url_for_pdf, 'Unpaywall');
      // Sin enlace directo al PDF: la página de aterrizaje suele declarar citation_pdf_url.
      for (const l of d?.oa_locations || []) if (!l.url_for_pdf) add(l.url_for_landing_page, 'Unpaywall');
    }
    if (w) for (const l of w.locations || []) if (l.is_oa && !l.pdf_url) add(l.landing_page_url, l.source?.display_name || 'OpenAlex');
    return out.slice(0, 8);
  }

  // --- Búsquedas ---
  async function searchOpenAlex(q, o) {
    const filter = [];
    if (o.year_from && o.year_to) filter.push(`publication_year:${o.year_from}-${o.year_to}`);
    else if (o.year_from) filter.push(`publication_year:>${o.year_from - 1}`);
    else if (o.year_to) filter.push(`publication_year:<${o.year_to + 1}`);
    if (o.open_access_only) filter.push('is_oa:true');
    const d = await getJson(`https://api.openalex.org/works?${qs({ search: q, filter: filter.join(',') || undefined, 'per-page': o.n, select: OA_SELECT, ...oaAuth() })}`);
    return (d?.results || []).map((w) => fromOpenAlex(w));
  }
  async function searchCrossref(q, o) {
    const filter = [];
    if (o.year_from) filter.push(`from-pub-date:${o.year_from}`);
    if (o.year_to) filter.push(`until-pub-date:${o.year_to}`);
    const d = await getJson(`https://api.crossref.org/works?${qs({ query: q, filter: filter.join(',') || undefined, rows: o.n, select: 'DOI,title,subtitle,author,issued,container-title,type,is-referenced-by-count,publisher,updated-by', ...crMail() })}`, { gap: queryGap() });
    return (d?.message?.items || []).map((m) => { const r = fromCrossref(m); r.is_retracted = r.retraction.status === 'retracted' || undefined; return r; });
  }
  async function searchPubmed(q, o) {
    let term = q;
    if (o.open_access_only) term += ' AND free full text[sb]';
    const es = await getJson(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?${qs({ db: 'pubmed', term, retmax: o.n, retmode: 'json', sort: 'relevance', datetype: o.year_from || o.year_to ? 'pdat' : undefined, mindate: o.year_from || o.year_to ? (o.year_from || 1800) : undefined, maxdate: o.year_from || o.year_to ? (o.year_to || 3000) : undefined, ...ncbiAuth() })}`);
    const ids = (es?.esearchresult?.idlist || []).slice(0, o.n);
    if (!ids.length) return [];
    return pubmedFetch(ids);
  }
  async function pubmedFetch(ids) {
    const xml = await getText(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?${qs({ db: 'pubmed', id: ids.join(','), retmode: 'xml', ...ncbiAuth() })}`);
    return xml ? parsePubmedXml(xml) : [];
  }
  async function searchEuropePmc(q, o) {
    let query = `(${q})`;
    if (o.year_from || o.year_to) query += ` AND PUB_YEAR:[${o.year_from || 1800} TO ${o.year_to || 3000}]`;
    if (o.open_access_only) query += ' AND OPEN_ACCESS:y';
    const d = await getJson(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${qs({ query, format: 'json', resultType: 'core', pageSize: o.n })}`);
    return (d?.resultList?.result || []).map(fromEuropePmc);
  }
  async function searchSemanticScholar(q, o) {
    const yr = o.year_from || o.year_to ? `${o.year_from || ''}-${o.year_to || ''}` : undefined;
    const d = await getJson(`https://api.semanticscholar.org/graph/v1/paper/search?${qs({ query: q, limit: o.n, fields: S2_FIELDS, year: yr })}${o.open_access_only ? '&openAccessPdf' : ''}`);
    return (d?.data || []).map(fromSemanticScholar).filter(Boolean);
  }
  async function searchCore(q, o) {
    let query = q;
    if (o.year_from || o.year_to) query += ` AND yearPublished>=${o.year_from || 1000} AND yearPublished<=${o.year_to || 3000}`;
    const d = await getJson(`https://api.core.ac.uk/v3/search/works?${qs({ q: query, limit: o.n })}`);
    let r = (d?.results || []).map(fromCore).filter(Boolean);
    if (o.open_access_only) r = r.filter((x) => x.oa_pdf);
    return r;
  }
  async function searchArxiv(q, o) {
    const words = tokens(q).slice(0, 12);
    if (!words.length) return [];
    let sq = words.map((w) => 'all:' + w).join(' AND ');
    if (o.year_from || o.year_to) sq += ` AND submittedDate:[${o.year_from || 1991}01010000 TO ${o.year_to || 2999}12312359]`;
    const xml = await getText(`https://export.arxiv.org/api/query?${qs({ search_query: sq, max_results: o.n, sortBy: 'relevance' })}`);
    return xml ? parseArxiv(xml) : [];
  }

  async function searchPapers(args) {
    const q = oneLine(args?.query, 400);
    if (!q) throw new ToolError(L('Falta la consulta (query).', 'The query is missing.'));
    const year = (v) => { const n = Number(v); return Number.isInteger(n) && n > 1500 && n < 3000 ? n : undefined; };
    const o = { n: Math.max(1, Math.min(Number(args?.max_results) || 6, MAX_RESULTS)), year_from: year(args?.year_from), year_to: year(args?.year_to), open_access_only: args?.open_access_only === true };
    const src = ['openalex', 'pubmed', 'europepmc', 'arxiv', 'crossref', 'semanticscholar', 'core', 'auto'].includes(args?.source) ? args.source : 'auto';
    let results, used = [];
    const notes = [];
    if (src === 'auto') {
      const tasks = [searchOpenAlex(q, o).then((r) => (used.push('openalex'), r)).catch(() => searchCrossref(q, o).then((r) => (used.push('crossref'), notes.push(L('OpenAlex no respondió; se ha usado Crossref.', 'OpenAlex did not respond; Crossref was used.')), r)).catch(() => searchSemanticScholar(q, o).then((r) => (used.push('semanticscholar'), notes.push(L('OpenAlex y Crossref no respondieron; se ha usado Semantic Scholar.', 'OpenAlex and Crossref did not respond; Semantic Scholar was used.')), r))))];
      if (BIOMED_RE.test(q)) tasks.push(searchEuropePmc(q, { ...o, n: Math.ceil(o.n / 2) }).then((r) => (used.push('europepmc'), r)).catch(() => []));
      const [a, b = []] = await Promise.all(tasks);
      // Intercalar y quitar duplicados por DOI o título.
      const seen = new Set();
      results = [];
      for (let i = 0; i < Math.max(a.length, b.length); i++) for (const r of [a[i], b[i]]) {
        if (!r) continue;
        const k = r.doi || norm(r.title);
        if (seen.has(k)) continue;
        seen.add(k);
        results.push(r);
      }
      results = results.slice(0, o.n);
    } else {
      const fn = { openalex: searchOpenAlex, pubmed: searchPubmed, europepmc: searchEuropePmc, arxiv: searchArxiv, crossref: searchCrossref, semanticscholar: searchSemanticScholar, core: searchCore }[src];
      results = await fn(q, o);
      used = [src];
    }
    if (o.open_access_only && used.includes('crossref')) notes.push(L('Crossref no permite filtrar por acceso abierto.', 'Crossref cannot filter by open access.'));
    if (results.some((r) => r.is_retracted)) notes.push(L('Hay resultados RETRACTADOS (is_retracted): no los cites como evidencia válida.', 'Some results are RETRACTED (is_retracted): do not cite them as valid evidence.'));
    return {
      query: q,
      sources: used,
      count: results.length,
      results: results.map(compact),
      note: [L('Cita solo lo que aparece aquí; usa get_paper para la ficha completa.', 'Cite only what appears here; use get_paper for the full record.'), ...notes].join(' '),
    };
  }

  // --- Ficha ---
  async function getPaper(args, { full = false } = {}) {
    const raw = String(args?.id ?? args?.doi ?? '').trim();
    const id = parseId(raw);
    if (!id) throw new ToolError(L(`No reconozco el identificador "${oneLine(raw, 80)}". Usa un DOI (10.xxxx/...), un PMID, un PMCID o un ID de arXiv.`, `Unrecognized identifier "${oneLine(raw, 80)}". Use a DOI (10.xxxx/...), a PMID, a PMCID or an arXiv ID.`));
    const used = [];
    let rec = null;
    let doi = id.type === 'doi' ? id.id : id.doi;
    if (id.type === 'pmid' || id.type === 'pmcid') {
      const q = id.type === 'pmid' ? `EXT_ID:${id.id} AND SRC:MED` : `PMCID:${id.id}`;
      const d = await getJson(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${qs({ query: q, format: 'json', resultType: 'core', pageSize: 1 })}`);
      const r = d?.resultList?.result?.[0];
      if (r) { rec = fromEuropePmc(r); used.push('europepmc'); doi = rec.doi || doi; }
      else if (id.type === 'pmid') { rec = (await pubmedFetch([id.id]))[0] || null; if (rec) { used.push('pubmed'); doi = rec.doi || doi; } }
    }
    if (id.type === 'arxiv') {
      const base = id.id.replace(/v\d+$/, '');
      const xml = await getText(`https://export.arxiv.org/api/query?${qs({ id_list: id.id })}`);
      rec = xml ? parseArxiv(xml)[0] || null : null;
      if (rec) used.push('arxiv');
      doi = rec?.doi || '10.48550/arxiv.' + base.toLowerCase();
    }
    // Crossref (o DataCite) para el DOI.
    let reg = null;
    if (doi) {
      reg = await crossrefWork(doi).catch((e) => { if (!rec) throw e; return null; });
      if (reg) used.push('crossref');
      else {
        reg = await dataciteWork(doi).catch(() => null);
        if (reg) used.push('datacite');
      }
    }
    if (!rec && !reg) {
      if (id.type === 'doi' && await doiExists(doi)) throw new ToolError(L(`El DOI ${doi} existe, pero ni Crossref ni DataCite tienen sus datos.`, `The DOI ${doi} exists, but neither Crossref nor DataCite has its metadata.`));
      throw new ToolError(L(`No se ha encontrado "${oneLine(raw, 80)}" en ninguna fuente. Puede que no exista.`, `"${oneLine(raw, 80)}" was not found in any source. It may not exist.`));
    }
    const out = { ...(rec || {}), ...(reg ? Object.fromEntries(Object.entries(reg).filter(([, v]) => v !== undefined && v !== '' && v !== null)) : {}) };
    if (rec?.abstract && !reg?.abstract) out.abstract = rec.abstract;
    // OpenAlex: resumen, acceso abierto, citas y retractación.
    const oa = doi ? await openalexWork('doi:' + doi, ABSTRACT_PAPER).catch(() => null) : id.type === 'pmid' ? await openalexWork('pmid:' + id.id, ABSTRACT_PAPER).catch(() => null) : null;
    if (oa) {
      used.push('openalex');
      out.abstract ||= oa.abstract;
      out.cited_by = Math.max(out.cited_by || 0, oa.cited_by || 0);
      out.is_oa = oa.is_oa;
      out.oa_pdf ||= oa.oa_pdf;
      out.pmid ||= oa.pmid;
      out.openalex_id = oa.openalex_id;
      if (oa.is_retracted) out.is_retracted = true;
      if (!out.authors?.length) out.authors = oa.authors;
    }
    // Retractaciones y correcciones (Crossref + Retraction Watch).
    let retraction = reg?.retraction || { status: null, notices: [] };
    if (doi && reg?.source === 'crossref') {
      const extra = await crossrefNotices(doi).catch(() => []);
      if (extra.length) {
        const merged = retractionFrom([...(reg?.retraction?.notices || []).map((n) => ({ type: n.type, DOI: n.doi, updated: { 'date-time': n.date }, source: n.source })), ...extra], reg?.title);
        const seen = new Set();
        merged.notices = merged.notices.filter((n) => { const k = n.type + n.doi; if (seen.has(k)) return false; seen.add(k); return true; });
        retraction = merged;
      }
    }
    if (!retraction.status && (out.is_retracted || /^\s*retracted\b/i.test(out.title || ''))) retraction = { ...retraction, status: 'retracted' };
    out.retraction = retraction.status || retraction.notices?.length ? retraction : undefined;
    out.is_retracted = retraction.status === 'retracted' || undefined;
    const up = doi ? await unpaywall(doi) : null;
    if (up) { used.push('unpaywall'); out.is_oa = up.is_oa; out.oa_status = up.oa_status; out.oa_pdf ||= up.oa_pdf; }
    out.abstract = out.abstract ? clip(out.abstract, ABSTRACT_PAPER) : undefined;
    out.authors = full ? (out.authors || []) : authorsShort(out.authors, 15);
    delete out.first_author_family;
    delete out.source;
    out.doi = doi || out.doi;
    if (id.type === 'arxiv') out.arxiv_id = id.id;
    out.sources = used;
    const notes = [];
    if (retraction.status === 'retracted') notes.push(L('ARTÍCULO RETRACTADO: no lo cites como evidencia válida (salvo para hablar de la retractación).', 'RETRACTED ARTICLE: do not cite it as valid evidence (except to discuss the retraction).'));
    else if (retraction.status === 'expression_of_concern') notes.push(L('Tiene una expresión de preocupación (expression of concern) de la revista.', 'The journal has issued an expression of concern.'));
    else if (retraction.status === 'corrected') notes.push(L('Tiene correcciones publicadas.', 'It has published corrections.'));
    if (out.is_retraction_notice) notes.push(L(`Este DOI es un aviso de retractación de ${out.is_retraction_notice.doi}.`, `This DOI is a retraction notice for ${out.is_retraction_notice.doi}.`));
    if (notes.length) out.note = notes.join(' ');
    return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined && v !== '' && v !== null && !(Array.isArray(v) && !v.length)));
  }

  // --- Verificación de referencias ---
  function guessTitle(ref) {
    let s = ref.replace(DOI_RE, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
    const q = s.match(/[“"«]([^”"»]{12,300})[”"»]/);
    if (q) return q[1];
    const apa = s.match(/\(\s*(?:19|20)\d{2}[a-z]?(?:,[^)]*)?\)\.?\s*(.+?[.?!])(?:\s|$)/);
    if (apa && apa[1].split(' ').length >= 2) return apa[1];
    const parts = s.split(/(?<=[.?!])\s+(?=[A-Z0-9¿¡“"])/).map((p) => p.trim()).filter(Boolean);
    const authorish = (p) => /\bet al\b/i.test(p) || (p.match(/\b[A-Z]\.(?:\s?[A-Z]\.)*/g) || []).length >= 2 || /^[A-Z][\w'’-]+,? (?:[A-Z]{1,3}\b|[A-Z]\.)/.test(p) && (p.match(/,/g) || []).length >= 1 && p.length < 200 && !/\b(the|of|and|in|de|la|el)\b/i.test(p.slice(0, 40));
    const words = (p) => tokens(p).filter((w) => w.length > 2 && /[a-z]/.test(w)).length;
    const cands = parts.slice(0, 4).filter((p) => !authorish(p) && words(p) >= 2);
    if (cands.length) return cands.sort((a, b) => words(b) - words(a))[0];
    return s;
  }
  function refYear(ref) {
    const s = ref.replace(DOI_RE, ' ');
    const m = s.match(/\(\s*((?:19|20)\d{2})[a-z]?\s*[,)]/) || s.match(/\b((?:19|20)\d{2})\s*[;:]/) || s.match(/\b((?:19|20)\d{2})[a-z]?\b/);
    return m ? Number(m[1]) : null;
  }
  function titleScore(ref, guess, title) {
    const t = cleanTitle(title);
    if (!t) return 0;
    // Media de palabras en común (Jaccard) y parecido carácter a carácter (Levenshtein):
    // "Is attention all you need?" no es "Attention is all you need".
    let s = (jaccard(guess, t) + levRatio(guess, t)) / 2;
    // Citas que omiten el subtítulo.
    const main = t.split(/[:?]\s/)[0];
    if (s < 0.9 && main !== t && tokens(main).length >= 2 && levRatio(guess, main) >= 0.95) s = Math.max(s, 0.9);
    // El título adivinado puede incluir algo de más (revista, editorial…).
    if (s < 0.9 && tokens(t).length >= 4 && containment(t, ref) === 1 && containment(guess, t) >= 0.8) s = Math.max(s, 0.9);
    return s;
  }
  function authorCheck(ref, guess, rec) {
    const fam = norm(rec.first_author_family || String(rec.authors?.[0] || '').split(',')[0]);
    if (!fam) return null;
    const at = ref.indexOf(guess);
    const before = at > 0 ? ref.slice(0, at) : '';
    if (tokens(before).length === 0) return null; // la cita no trae autores
    const famTokens = fam.split(' ').filter((w) => w.length > 1);
    const beforeTokens = new Set(norm(before).split(' '));
    return famTokens.some((w) => beforeTokens.has(w));
  }
  function compare(ref, rec, guess, withTitle = true) {
    const diffs = [];
    const notes = [];
    const ts = withTitle ? titleScore(ref, guess, rec.title) : 1;
    if (withTitle && ts < 0.9) diffs.push(L(`título: el registro dice «${clip(rec.title, 160)}»`, `title: the record says "${clip(rec.title, 160)}"`));
    const y = refYear(ref);
    if (y && rec.year) {
      if (Math.abs(y - rec.year) === 1) notes.push(L(`año ${y} frente a ${rec.year} en el registro (diferencia de 1: suele ser la fecha online frente a la impresa)`, `year ${y} vs ${rec.year} in the record (1-year difference: usually online vs print date)`));
      else if (y !== rec.year) diffs.push(L(`año: la cita dice ${y}, el registro ${rec.year}`, `year: the citation says ${y}, the record ${rec.year}`));
    }
    const a = authorCheck(ref, guess, rec);
    if (a === false) diffs.push(L(`primer autor: el registro dice ${rec.first_author_family || rec.authors?.[0]}`, `first author: the record says ${rec.first_author_family || rec.authors?.[0]}`));
    return { ts, diffs, notes, yearOk: !!(y && rec.year && Math.abs(y - rec.year) <= 1), authorOk: a === true };
  }
  const canon = (r) => ({ title: r.title, authors: authorsShort(r.authors, 5), year: r.year ?? undefined, venue: r.venue || undefined, doi: r.doi || undefined });

  function finish(out, rec, cmp, extraNotes = []) {
    out.match = canon(rec);
    const notes = [...cmp.notes, ...extraNotes];
    const retracted = rec.retraction?.status === 'retracted' || rec.is_retracted;
    if (retracted) out.status = 'retracted';
    else out.status = cmp.diffs.length ? 'mismatch' : 'verified';
    if (cmp.diffs.length) out.differences = cmp.diffs;
    if (rec.retraction?.status === 'expression_of_concern') notes.push(L('tiene una expresión de preocupación', 'has an expression of concern'));
    if (rec.retraction?.status === 'corrected') notes.push(L('tiene correcciones publicadas', 'has published corrections'));
    if (rec.is_retraction_notice) notes.push(L(`este DOI es un aviso de retractación de ${rec.is_retraction_notice.doi}`, `this DOI is a retraction notice for ${rec.is_retraction_notice.doi}`));
    if (notes.length) out.notes = notes;
    return out;
  }

  async function verifyOne(input) {
    const ref = oneLine(typeof input === 'string' ? input : input?.doi || input?.title || '', 1000);
    const out = { reference: clip(ref, 300) };
    if (!ref) return { ...out, status: 'unchecked', notes: [L('referencia vacía', 'empty reference')] };
    const doi = cleanDoi(ref);
    const guess = guessTitle(ref);
    if (doi) {
      out.doi = doi;
      let rec = await crossrefWork(doi);
      if (!rec) rec = await dataciteWork(doi).catch(() => null);
      if (!rec) {
        if (await doiExists(doi)) return { ...out, status: 'unchecked', notes: [L('el DOI existe, pero su agencia no ofrece datos para comprobar la cita', 'the DOI exists, but its agency offers no metadata to check the citation')] };
        return { ...out, status: 'not_found', notes: [L('el DOI no está registrado: probablemente inventado o mal copiado', 'the DOI is not registered: probably made up or mistyped')] };
      }
      const rest = ref.replace(DOI_RE, ' ').replace(/https?:\/\/(dx\.)?doi\.org\/?/gi, ' ').replace(/\bdoi:?/gi, ' ');
      const hasText = tokens(rest).length >= 3;
      const cmp = compare(rest, rec, guessTitle(rest), hasText);
      if (hasText && cmp.ts < 0.5) cmp.diffs.splice(0, 1, L(`el DOI corresponde a otro trabajo: «${clip(rec.title, 160)}»`, `the DOI belongs to a different work: "${clip(rec.title, 160)}"`));
      return finish(out, rec, cmp, hasText ? [] : [L('solo se ha comprobado que el DOI existe', 'only the DOI\'s existence was checked')]);
    }
    if (tokens(ref).length < 3) return { ...out, status: 'unchecked', notes: [L('demasiado corta para buscarla', 'too short to look up')] };
    // Sin DOI: búsqueda bibliográfica en Crossref y, si no basta, en OpenAlex.
    const pick = (cands) => {
      let best = null;
      for (const rec of cands) {
        if (!rec?.title) continue;
        const cmp = compare(ref, rec, guess);
        const score = cmp.ts + (cmp.yearOk ? 0.05 : 0) + (cmp.authorOk ? 0.05 : 0) - (rec.is_retraction_notice ? 0.2 : 0);
        if (!best || score > best.score) best = { rec, cmp, score };
      }
      return best;
    };
    const cr = await getJson(`https://api.crossref.org/works?${qs({ 'query.bibliographic': ref.slice(0, 500), rows: 3, select: 'DOI,title,subtitle,author,issued,container-title,type,updated-by,update-to,publisher', ...crMail() })}`, { gap: queryGap() }).catch(() => null);
    let best = pick((cr?.message?.items || []).map(fromCrossref));
    if (!best || best.cmp.ts < 0.97) {
      const oa = await getJson(`https://api.openalex.org/works?${qs({ search: guess.slice(0, 300), 'per-page': 3, select: OA_SELECT, ...oaAuth() })}`).catch(() => null);
      const b2 = pick((oa?.results || []).map((w) => { const r = fromOpenAlex(w); r.first_author_family = String(r.authors[0] || '').split(' ').slice(-1)[0]; r.retraction = { status: r.is_retracted ? 'retracted' : null }; return r; }));
      if (b2 && (!best || b2.score > best.score)) best = b2;
    }
    if (!cr && !best) throw new ToolError(L('No se pudo consultar Crossref ni OpenAlex.', 'Could not query Crossref or OpenAlex.'));
    if (best && best.cmp.ts >= 0.9) {
      // La retractación de un resultado de OpenAlex se confirma con Crossref si hay DOI.
      if (best.rec.source === 'openalex' && best.rec.doi) {
        const full = await crossrefWork(best.rec.doi).catch(() => null);
        if (full?.retraction?.status) best.rec.retraction = full.retraction;
      }
      return finish(out, best.rec, best.cmp);
    }
    if (best && best.cmp.ts >= 0.75 && (best.cmp.yearOk || best.cmp.authorOk)) {
      if (!best.cmp.diffs.some((d) => /^(título|title)/.test(d))) best.cmp.diffs.unshift(L(`título: el registro dice «${clip(best.rec.title, 160)}»`, `title: the record says "${clip(best.rec.title, 160)}"`));
      return finish(out, best.rec, best.cmp, [L('coincidencia aproximada: revisa que sea la misma obra', 'approximate match: check that it is the same work')]);
    }
    return { ...out, status: 'not_found', notes: [L('no aparece en Crossref ni en OpenAlex con un título parecido', 'not found in Crossref or OpenAlex with a similar title')] };
  }

  async function verifyReferences(args) {
    let refs = args?.references;
    if (typeof refs === 'string') refs = refs.split(/\n+/);
    if (!Array.isArray(refs) || !refs.length) throw new ToolError(L('Falta references: una lista de referencias (texto o DOI).', 'references is missing: a list of references (text or DOI).'));
    const list = refs.map((r) => (typeof r === 'string' ? r.trim() : r)).filter(Boolean).slice(0, MAX_REFS);
    const results = new Array(list.length);
    let next = 0;
    async function worker() {
      while (next < list.length) {
        const i = next++;
        try { results[i] = await verifyOne(list[i]); }
        catch (err) { results[i] = { reference: clip(typeof list[i] === 'string' ? list[i] : JSON.stringify(list[i]), 300), status: 'error', notes: [err.message] }; }
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    const counts = {};
    for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1;
    return {
      results,
      summary: counts,
      note: [
        refs.length > MAX_REFS ? L(`Solo se comprueban las primeras ${MAX_REFS}.`, `Only the first ${MAX_REFS} are checked.`) : '',
        L('verified = existe y coincide; mismatch = existe con datos distintos (corrígelos); not_found = no existe o no se encuentra (no la cites); retracted = retractada (no la cites como evidencia); unchecked = no se ha podido comprobar.', 'verified = exists and matches; mismatch = exists with different data (fix them); not_found = does not exist or cannot be found (do not cite it); retracted = retracted (do not cite it as evidence); unchecked = could not be checked.'),
      ].filter(Boolean).join(' '),
    };
  }

  // --- Formato de citas ---
  const STYLES = { apa: 'apa', vancouver: null, ieee: 'ieee', chicago: 'chicago-author-date', iso690: null, bibtex: null, ris: null };
  async function resolveDoi(item) {
    const raw = typeof item === 'string' ? item : item?.doi || item?.id || item?.pmid || item?.arxiv_id || '';
    const id = parseId(raw);
    if (!id) return { raw, error: L('identificador no reconocido (usa DOI, PMID o arXiv)', 'unrecognized identifier (use DOI, PMID or arXiv)') };
    if (id.type === 'doi') return { raw, doi: id.id };
    if (id.type === 'arxiv') return { raw, doi: id.doi || '10.48550/arxiv.' + id.id.replace(/v\d+$/, '').toLowerCase() };
    const q = id.type === 'pmid' ? `EXT_ID:${id.id} AND SRC:MED` : `PMCID:${id.id}`;
    const d = await getJson(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${qs({ query: q, format: 'json', resultType: 'lite', pageSize: 1 })}`);
    const doi = cleanDoi(d?.resultList?.result?.[0]?.doi || '');
    return doi ? { raw, doi } : { raw, error: L('no tiene DOI para formatearla', 'it has no DOI to format') };
  }
  async function formatCitation(args) {
    const style = String(args?.style || 'apa').toLowerCase();
    if (!(style in STYLES)) throw new ToolError(L('Estilo no válido: usa apa, vancouver, ieee, chicago, iso690, bibtex o ris.', 'Invalid style: use apa, vancouver, ieee, chicago, iso690, bibtex or ris.'));
    let ids = args?.ids ?? args?.dois ?? args?.id;
    if (!Array.isArray(ids)) ids = ids ? [ids] : [];
    ids = ids.slice(0, MAX_IDS);
    if (!ids.length) throw new ToolError(L('Falta ids: una lista de DOI (o PMID / arXiv).', 'ids is missing: a list of DOIs (or PMID / arXiv).'));
    const en = getLang() === 'en';
    const citations = [];
    for (const item of ids) {
      const r = await resolveDoi(item).catch((e) => ({ raw: String(item), error: e.message }));
      if (r.error) { citations.push({ id: oneLine(r.raw, 120), error: r.error }); continue; }
      try {
        const url = `https://doi.org/${encodeURIComponent(r.doi).replace(/%2F/g, '/')}`;
        let text;
        if (style === 'ris' || style === 'vancouver') {
          // Vancouver: el servicio de Crossref no lo tiene; se genera aquí desde CSL-JSON.
          const csl = await getText(url, { accept: 'application/vnd.citationstyles.csl+json' });
          text = csl ? (style === 'ris' ? cslToRis : cslToVancouver)(JSON.parse(csl)) : null;
        } else if (style === 'bibtex') {
          text = await getText(url, { accept: 'application/x-bibtex' });
        } else {
          const cs = STYLES[style] || (en ? 'iso690-author-date-en' : 'iso690-author-date-es');
          text = await getText(url, { accept: `text/x-bibliography; style=${cs}; locale=${en ? 'en-US' : 'es-ES'}` });
        }
        if (!text || /^\s*<(!doctype|html)/i.test(text)) { citations.push({ id: r.doi, error: L('no se ha encontrado ese DOI', 'that DOI was not found') }); continue; }
        if (style !== 'bibtex' && style !== 'ris') text = cleanBib(text);
        citations.push({ id: r.doi, text: String(text).trim().slice(0, 4000) });
      } catch (err) {
        citations.push({ id: r.doi, error: err instanceof SyntaxError ? L('respuesta no válida', 'invalid response') : err.message });
      }
    }
    return { style, citations, note: L('Generadas a partir de los metadatos oficiales del DOI (Crossref/DataCite). Revisa mayúsculas y cursivas antes de entregar.', 'Generated from the official DOI metadata (Crossref/DataCite). Check capitalization and italics before submitting.') };
  }

  // --- Revistas ---
  async function checkJournal(args) {
    const raw = String(args?.issn || '').trim().toUpperCase().replace(/[^0-9X]/g, '');
    if (!/^\d{7}[\dX]$/.test(raw)) throw new ToolError(L('ISSN no válido (formato 1234-567X).', 'Invalid ISSN (format 1234-567X).'));
    const issn = raw.slice(0, 4) + '-' + raw.slice(4);
    const [doaj, src] = await Promise.all([
      getJson(`https://doaj.org/api/search/journals/${encodeURIComponent('issn:' + issn)}`).catch((e) => ({ error: e.message })),
      getJson(`https://api.openalex.org/sources/${encodeURIComponent('issn:' + issn)}?${qs({ select: 'display_name,is_oa,is_in_doaj,host_organization_name,works_count,issn_l,type,homepage_url', ...oaAuth() })}`).catch(() => null),
    ]);
    const j = doaj?.results?.[0];
    const b = j?.bibjson;
    const out = { issn, in_doaj: doaj?.error ? undefined : !!j };
    if (doaj?.error) out.doaj_error = doaj.error;
    if (b) {
      out.doaj = {
        title: b.title,
        publisher: b.publisher?.name,
        country: b.publisher?.country,
        apc: b.apc ? { has_apc: !!b.apc.has_apc, max: (b.apc.max || []).map((m) => `${m.price} ${m.currency}`).join(', ') || undefined } : undefined,
        license: (b.license || []).map((l) => l.type).join(', ') || undefined,
        seal: !!j.admin?.seal,
        review_process: (b.editorial?.review_process || []).join(', ') || undefined,
        oa_start: b.oa_start,
        url: b.ref?.journal,
        doaj_url: j.id ? `https://doaj.org/toc/${issn}` : undefined,
      };
    }
    if (src) out.openalex = { title: src.display_name, type: src.type, is_oa: src.is_oa, is_in_doaj: src.is_in_doaj, publisher: src.host_organization_name, works_count: src.works_count };
    out.note = out.in_doaj
      ? L('Estar en DOAJ es una señal positiva (revista de acceso abierto que cumple criterios básicos), no un veredicto de calidad.', 'Being in DOAJ is a positive signal (an open-access journal that meets basic criteria), not a verdict on quality.')
      : L('No estar en DOAJ no significa que sea mala: DOAJ solo incluye revistas de acceso abierto y muchas buenas revistas de suscripción no están. Es solo una señal, no un veredicto; contrasta con el editor, la indexación (Scopus/WoS) y la política de revisión.', 'Not being in DOAJ does not mean it is bad: DOAJ only lists open-access journals and many good subscription journals are not in it. It is only a signal, not a verdict; check the publisher, indexing (Scopus/WoS) and review policy.');
    return out;
  }

  // --- Explorar citas (OpenAlex) ---
  async function citationGraph(args) {
    const dir = args?.direction === 'references' ? 'references' : 'cited_by';
    const limit = Math.max(1, Math.min(Number(args?.limit) || 10, 25));
    const raw = String(args?.doi ?? args?.id ?? '').trim();
    const id = parseId(raw);
    const wid = /^W\d{3,}$/i.test(raw) ? raw.toUpperCase() : null;
    if (!id && !wid) throw new ToolError(L(`No reconozco el identificador "${oneLine(raw, 80)}". Usa un DOI (10.xxxx/...), un PMID, un ID de arXiv o un ID de OpenAlex (W...).`, `Unrecognized identifier "${oneLine(raw, 80)}". Use a DOI (10.xxxx/...), a PMID, an arXiv ID or an OpenAlex ID (W...).`));
    const key = wid || (id.type === 'doi' ? 'doi:' + id.id : id.type === 'pmid' ? 'pmid:' + id.id : id.type === 'arxiv' ? 'doi:' + (id.doi || '10.48550/arxiv.' + id.id.replace(/v\d+$/, '').toLowerCase()) : null);
    if (!key) throw new ToolError(L('Para explorar citas usa un DOI, PMID, ID de arXiv o ID de OpenAlex.', 'To explore citations use a DOI, PMID, arXiv ID or OpenAlex ID.'));
    const seed = await getJson(`https://api.openalex.org/works/${encodeURIComponent(key).replace(/%3A/g, ':')}?${qs({ select: 'id,doi,display_name,publication_year,cited_by_count,referenced_works_count,referenced_works', ...oaAuth() })}`);
    if (!seed) throw new ToolError(L(`OpenAlex no tiene ese trabajo (${oneLine(raw, 80)}).`, `OpenAlex does not have that work (${oneLine(raw, 80)}).`));
    const short = String(seed.id).replace('https://openalex.org/', '');
    let works = [];
    if (dir === 'cited_by') {
      const d = await getJson(`https://api.openalex.org/works?${qs({ filter: 'cites:' + short, sort: 'cited_by_count:desc', 'per-page': limit, select: OA_SELECT, ...oaAuth() })}`);
      works = d?.results || [];
    } else {
      const refs = (seed.referenced_works || []).map((u) => String(u).replace('https://openalex.org/', '')).filter((x) => /^W\d+$/.test(x));
      // OpenAlex limita el filtro "|" a 100 identificadores.
      if (refs.length) {
        const d = await getJson(`https://api.openalex.org/works?${qs({ filter: 'openalex_id:' + refs.slice(0, 100).join('|'), sort: 'cited_by_count:desc', 'per-page': limit, select: OA_SELECT, ...oaAuth() })}`);
        works = d?.results || [];
      }
    }
    const total = dir === 'cited_by' ? seed.cited_by_count : seed.referenced_works_count;
    return {
      seed: { title: stripTags(seed.display_name || ''), year: seed.publication_year || undefined, doi: seed.doi ? cleanDoi(seed.doi) || undefined : undefined, openalex_id: short, cited_by_count: seed.cited_by_count, references_count: seed.referenced_works_count },
      direction: dir,
      total,
      count: works.length,
      results: works.map((w) => compact(fromOpenAlex(w))),
      note: L(
        dir === 'cited_by' ? 'Trabajos que citan al de partida, ordenados por número de citas. Datos de OpenAlex.' : 'Trabajos que el de partida cita en su bibliografía, ordenados por número de citas. Datos de OpenAlex.',
        dir === 'cited_by' ? 'Works that cite the starting paper, sorted by citation count. Data from OpenAlex.' : 'Works the starting paper cites in its bibliography, sorted by citation count. Data from OpenAlex.'),
    };
  }

  // --- Biblioteca local ---
  const library = createLibrary({ dataDir, cslToRis });

  async function paperForLibrary(args) {
    const tags = cleanTags(args?.tags ?? args?.tag);
    const given = args?.paper && typeof args.paper === 'object' ? args.paper : args?.title ? args : null;
    const doi = cleanDoi(args?.doi || given?.doi || '');
    let rec = null, warn;
    if (doi && !args?.offline && given?.source !== 'zotero') {
      try { rec = await getPaper({ id: doi }, { full: true }); }
      catch (e) { if (!given?.title) throw e; warn = e.message; }
    }
    const merged = rec ? { ...(given || {}), ...rec } : given;
    if (!merged?.title) throw new ToolError(L('Falta doi o paper (con al menos el título).', 'doi or paper (with at least the title) is missing.'));
    return { paper: merged, tags, warn };
  }
  const libView = (it) => ({ ...it, abstract: it.abstract ? clip(it.abstract, 600) : undefined });

  async function addToLibrary(args) {
    const list = Array.isArray(args?.papers) && args.papers.length ? args.papers : [args];
    const papers = [];
    const warnings = [];
    for (const a of list.slice(0, 50)) {
      const src = a?.paper || a?.doi || a?.title === undefined ? a : { paper: a };
      try {
        const r = await paperForLibrary({ ...src, offline: args?.offline, tags: src?.tags ?? args?.tags });
        papers.push(r.paper);
        if (r.warn) warnings.push(r.warn);
      } catch (e) { if (list.length === 1) throw e; warnings.push(e.message); }
    }
    const tags = cleanTags(args?.tags ?? args?.tag);
    const { added, existing } = library.add(papers, tags);
    return { added: added.map(libView), already_in_library: existing.map(libView), total_in_library: library.count, warnings: warnings.length ? warnings : undefined, note: L('Guardado en tu biblioteca local (data/library.json).', 'Saved to your local library (data/library.json).') };
  }

  async function searchLibrary(args) {
    const limit = Math.max(1, Math.min(Number(args?.limit) || 10, 50));
    const r = library.list({ q: oneLine(args?.query, 300), tag: args?.tag ? String(args.tag) : undefined, limit });
    return {
      count: r.items.length, total_matches: r.total, library_size: library.count,
      results: r.items.map((it) => ({ title: it.title, authors: authorsShort(it.authors), year: it.year ?? undefined, venue: it.venue || undefined, doi: it.doi || undefined, tags: it.tags?.length ? it.tags : undefined, notes: it.notes ? clip(it.notes, 400) : undefined, abstract: it.abstract ? clip(it.abstract, 500) : undefined, oa_pdf: it.oa_pdf || undefined, url: it.url || undefined, source: 'library' })),
      note: r.total ? L('Son referencias guardadas por el usuario en su biblioteca: úsalas primero y cita solo lo que aparezca aquí o en otras herramientas.', 'These are references the user saved in their library: use them first and cite only what appears here or in other tools.') : L('No hay coincidencias en la biblioteca; prueba search_papers.', 'No matches in the library; try search_papers.'),
    };
  }

  async function citeLibrary(body) {
    const ids = Array.isArray(body?.ids) ? body.ids.map(String) : [];
    const style = String(body?.style || 'apa').toLowerCase();
    const sel = library.byIds(ids);
    if (!ids.length || !sel.length) throw new ToolError(L('Elige al menos una referencia.', 'Choose at least one reference.'));
    if (style === 'bibtex' || style === 'ris') return { style, citations: [{ id: 'all', text: library.exportText(style, sel.map((x) => x.id)).text }] };
    const out = [];
    for (const it of sel.slice(0, MAX_IDS)) {
      let text = '';
      if (it.doi) {
        const r = await formatCitation({ ids: [it.doi], style }).catch(() => null);
        text = r?.citations?.[0]?.text || '';
      }
      out.push({ id: it.id, text: text || library.plainCitation(it) });
    }
    return { style, citations: out };
  }

  // --- Zotero (solo lectura, API local de Zotero 7) ---
  // Dirección FIJA: nunca se acepta otra del modelo ni del usuario.
  const ZOTERO_BASE = 'http://127.0.0.1:23119/api/users/0/items';
  const zoteroHelp = () => L(
    'No se pudo leer Zotero. Abre Zotero 7 (o superior) y activa Ajustes > Avanzado > «Permitir que otras aplicaciones de este equipo se comuniquen con Zotero». BridgeAI solo lee en http://127.0.0.1:23119.',
    'Could not read Zotero. Open Zotero 7 (or later) and enable Settings > Advanced > "Allow other applications on this computer to communicate with Zotero". BridgeAI only reads from http://127.0.0.1:23119.');
  function fromZotero(d) {
    const x = d?.data;
    if (!x || /^(attachment|note|annotation)$/.test(x.itemType || '') || !x.title) return null;
    const date = String(x.date || '');
    return {
      title: stripTags(x.title),
      authors: (x.creators || []).filter((c) => !c.creatorType || c.creatorType === 'author').map((c) => (c.lastName ? c.lastName + (c.firstName ? ', ' + c.firstName : '') : c.name)).filter(Boolean),
      year: Number(date.match(/\b(1[5-9]|20)\d{2}\b/)?.[0]) || null,
      venue: x.publicationTitle || x.proceedingsTitle || x.bookTitle || x.websiteTitle || x.repository || '',
      volume: x.volume, issue: x.issue, pages: x.pages, publisher: x.publisher,
      doi: cleanDoi(x.DOI || x.extra?.match?.(/DOI:\s*(\S+)/i)?.[1] || '') || undefined,
      type: x.itemType,
      abstract: x.abstractNote ? clip(x.abstractNote, 2500) : undefined,
      url: /^https:\/\//i.test(x.url || '') ? x.url : undefined,
      tags: (x.tags || []).map((t) => t.tag).filter(Boolean).slice(0, 10),
      source: 'zotero',
    };
  }
  async function searchZotero(args) {
    const q = oneLine(args?.query ?? args?.q, 300);
    const limit = Math.max(1, Math.min(Number(args?.limit) || 10, 50));
    const url = `${ZOTERO_BASE}?${qs({ q: q || undefined, limit: Math.min(limit * 2, 100), format: 'json', sort: 'dateModified', direction: 'desc' })}`;
    let res, text;
    try {
      res = await fetch(url, { redirect: 'error', headers: { 'User-Agent': UA, Accept: 'application/json', 'Zotero-API-Version': '3' }, signal: AbortSignal.timeout(8000) });
      text = await res.text();
    } catch { throw new ToolError(zoteroHelp()); }
    if (res.status === 403 || res.status === 404 || res.status === 501) throw new ToolError(zoteroHelp());
    if (res.status !== 200) throw new ToolError(L(`Zotero respondió con un error ${res.status}.`, `Zotero responded with error ${res.status}.`));
    let arr;
    try { arr = JSON.parse(text.slice(0, MAX_BYTES)); } catch { throw new ToolError(zoteroHelp()); }
    const results = (Array.isArray(arr) ? arr : []).map(fromZotero).filter(Boolean).slice(0, limit);
    return {
      query: q, count: results.length, results: results.map((r) => ({ ...compact(r), tags: r.tags?.length ? r.tags : undefined, venue: r.venue || undefined, volume: r.volume || undefined, issue: r.issue || undefined, pages: r.pages || undefined, publisher: r.publisher || undefined, authors: r.authors })),
      note: L('Referencias de la biblioteca local de Zotero (solo lectura). Para guardarlas en BridgeAI usa add_to_library con el campo paper.', 'References from the local Zotero library (read-only). To save them in BridgeAI use add_to_library with the paper field.'),
    };
  }

  const tools = {
    search_papers: { mutating: false, run: (_s, a) => searchPapers(a || {}) },
    get_paper: { mutating: false, run: (_s, a) => getPaper(a || {}) },
    verify_references: { mutating: false, run: (_s, a) => verifyReferences(a || {}) },
    format_citation: { mutating: false, run: (_s, a) => formatCitation(a || {}) },
    check_journal: { mutating: false, run: (_s, a) => checkJournal(a || {}) },
    citation_graph: { mutating: false, run: (_s, a) => citationGraph(a || {}) },
    search_library: { mutating: false, run: (_s, a) => searchLibrary(a || {}) },
    add_to_library: { mutating: false, run: (_s, a) => addToLibrary(a || {}) },
    search_zotero: { mutating: false, run: (_s, a) => searchZotero(a || {}) },
  };

  // Rutas /bridge/academic, /bridge/library* y /bridge/zotero. Devuelve undefined si no son suyas.
  async function handle(req, readBody, send) {
    const u = new URL(req.url, 'http://x');
    const url = u.pathname;
    if (url === '/bridge/academic') {
      if (req.method === 'GET') return send(200, view());
      if (req.method === 'PUT') return send(200, update(await readBody(req, 64 * 1024)));
      return undefined;
    }
    if (url === '/bridge/library') {
      if (req.method === 'GET') {
        const r = library.list({ q: u.searchParams.get('q') || '', tag: u.searchParams.get('tag') || undefined });
        return send(200, { total: library.count, matches: r.total, items: r.items, tags: library.tagList() });
      }
      if (req.method === 'POST') {
        const body = await readBody(req, 2 * 1024 * 1024);
        return send(200, await addToLibrary(body));
      }
      if (req.method === 'PUT') {
        const body = await readBody(req, 256 * 1024);
        const ids = Array.isArray(body.ids) ? body.ids.map(String) : [String(body.id || '')];
        // Etiquetas sobre varias referencias: add_tags / remove_tags.
        if (body.add_tags !== undefined || body.remove_tags !== undefined) {
          const add = cleanTags(body.add_tags), rm = new Set(cleanTags(body.remove_tags).map((t) => t.toLowerCase()));
          for (const it of library.byIds(ids)) library.update(it.id, { tags: [...(it.tags || []).filter((t) => !rm.has(t.toLowerCase())), ...add] });
          return send(200, { ok: true });
        }
        return send(200, { item: library.update(ids[0], body) });
      }
      if (req.method === 'DELETE') {
        const ids = (u.searchParams.get('id') || '').split(',').filter(Boolean);
        return send(200, { removed: library.remove(ids), total: library.count });
      }
      return undefined;
    }
    if (url === '/bridge/library/export' && req.method === 'GET') {
      const ids = (u.searchParams.get('ids') || '').split(',').filter(Boolean);
      return send(200, library.exportText(u.searchParams.get('format') === 'ris' ? 'ris' : 'bibtex', ids));
    }
    if (url === '/bridge/library/cite' && req.method === 'POST') return send(200, await citeLibrary(await readBody(req, 64 * 1024)));
    if (url === '/bridge/zotero' && req.method === 'GET') return send(200, await searchZotero({ query: u.searchParams.get('q') || '', limit: Number(u.searchParams.get('limit')) || 25 }));
    return undefined;
  }

  return { tools, handle, settings: view, library, pdfLocations, _internal: { verifyOne, guessTitle, refYear, parseId, get } };
}

// Texto de bibliografía: cursivas en markdown, sin HTML ni numeración ("1." o "[1]").
function cleanBib(s) {
  return decodeXml(String(s || '').replace(/<\/?(i|em)>/gi, '*').replace(/<[^>]+>/g, ''))
    .replace(/^\s*(\[\d+\]|\d+\.)\s*/, '').replace(/\s+/g, ' ').trim();
}

// ---------- Vancouver (ICMJE / NLM) ----------
function vancouverPages(p) {
  const [a, b] = String(p || '').split(/[-–]/).map((x) => x.trim());
  if (!b || !/^\d+$/.test(a) || !/^\d+$/.test(b) || b.length !== a.length) return [a, b].filter(Boolean).join('-');
  let i = 0;
  while (i < a.length - 1 && a[i] === b[i]) i++;
  return a + '-' + b.slice(i);
}
export function cslToVancouver(c) {
  const first = (x) => (Array.isArray(x) ? x[0] : x) || '';
  const authors = (c.author || []).map((a) => {
    if (!a.family) return a.literal || a.name || '';
    const ini = String(a.given || '').split(/[\s.-]+/).filter(Boolean).map((g) => g[0].toUpperCase()).join('');
    return a.family + (ini ? ' ' + ini : '');
  }).filter(Boolean);
  const au = authors.length > 6 ? authors.slice(0, 6).join(', ') + ', et al.' : authors.join(', ');
  const title = String(first(c.title)).replace(/\s+/g, ' ').trim().replace(/[.]$/, '');
  const year = (c.issued || c.published || {})['date-parts']?.[0]?.[0];
  const journal = first(c['container-title-short']) || first(c['container-title']);
  const doi = c.DOI ? ' doi:' + c.DOI : '';
  const end = (s) => (/[.?!]$/.test(s) ? s : s + '.');
  if (journal && /article|journal|paper-conference/.test(c.type || 'article-journal')) {
    let src = `${journal}. ${year || ''}`;
    if (c.volume) src += `;${c.volume}`;
    if (c.issue) src += `(${c.issue})`;
    if (c.page) src += `:${vancouverPages(c.page)}`;
    return [au && end(au), end(title), end(src.trim())].filter(Boolean).join(' ') + doi;
  }
  const pub = [c.publisher, year].filter(Boolean).join('; ');
  return [au && end(au), end(title + (c.URL ? ' [Internet]' : '')), pub && end(pub)].filter(Boolean).join(' ') + doi;
}

// ---------- RIS ----------
const RIS_TYPES = { 'article-journal': 'JOUR', 'journal-article': 'JOUR', article: 'JOUR', book: 'BOOK', chapter: 'CHAP', 'book-chapter': 'CHAP', 'paper-conference': 'CPAPER', 'proceedings-article': 'CPAPER', dataset: 'DATA', report: 'RPRT', thesis: 'THES', dissertation: 'THES', 'posted-content': 'JOUR', webpage: 'ELEC', software: 'COMP' };
export function cslToRis(c) {
  const lines = [];
  const add = (k, v) => { if (v !== undefined && v !== null && String(v).trim()) lines.push(`${k}  - ${String(v).replace(/\s+/g, ' ').trim()}`); };
  add('TY', RIS_TYPES[c.type] || 'GEN');
  for (const a of c.author || []) add('AU', a.family ? a.family + (a.given ? ', ' + a.given : '') : a.literal || a.name);
  add('TI', Array.isArray(c.title) ? c.title[0] : c.title);
  const ct = Array.isArray(c['container-title']) ? c['container-title'][0] : c['container-title'];
  add(c.type === 'chapter' || c.type === 'paper-conference' ? 'T2' : 'JO', ct);
  const y = (c.issued || c.published || c['published-print'] || {})['date-parts']?.[0];
  if (y?.[0]) { add('PY', y[0]); add('DA', y.filter(Boolean).map((n) => String(n).padStart(2, '0')).join('/')); }
  add('VL', c.volume);
  add('IS', c.issue);
  const pages = String(c.page || '').split(/[-–]/);
  add('SP', pages[0]);
  add('EP', pages[1]);
  add('PB', c.publisher);
  add('SN', Array.isArray(c.ISSN) ? c.ISSN[0] : c.ISSN);
  add('DO', c.DOI);
  add('UR', c.URL || (c.DOI ? 'https://doi.org/' + c.DOI : undefined));
  add('LA', c.language);
  lines.push('ER  - ');
  return lines.join('\n');
}
