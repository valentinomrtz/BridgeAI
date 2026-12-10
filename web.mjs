// fetch_url: descarga una página web (o un PDF online) y la convierte en texto.
// Protección SSRF: nunca se conecta a direcciones locales o privadas (tu red,
// localhost:3001 con el panel de FreeLLMAPI, el router…). Se comprueba la IP
// real en cada conexión, también tras cada redirección.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';
import { ToolError, pdfToText } from './tools.mjs';
import { L, getLang } from './lang.mjs';

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PDF_BYTES = 25 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;
const DEFAULT_CHARS = 20_000;
const MAX_CHARS = 60_000;
const UA_BRIDGE = 'Mozilla/5.0 (compatible; BridgeAI/1.0; +https://github.com/valentinomrtz/BridgeAI)';
export const UA_BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

// ---------- Direcciones bloqueadas ----------
function ipv4Private(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !(n >= 0 && n <= 255))) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||      // CGNAT
    (a === 169 && b === 254) ||                // link-local / metadatos
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && p[2] === 0) ||
    (a === 198 && (b === 18 || b === 19));
}

export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) return ipv4Private(ip);
  if (!net.isIPv6(ip)) return true;
  const v = ip.toLowerCase().replace(/^\[|\]$/g, '');
  const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return ipv4Private(mapped[1]);
  if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(v)) return true;  // IPv4 mapeada en hex
  return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || /^ff/.test(v) || v.startsWith('64:ff9b:') || v.startsWith('2001:db8');
}

function safeLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
    if (err) return callback(err);
    const blocked = addresses.find((a) => isPrivateAddress(a.address));
    if (blocked || !addresses.length) {
      return callback(Object.assign(new Error('blocked'), { code: 'BRIDGE_BLOCKED', hostname, address: blocked?.address }));
    }
    if (options?.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

function checkUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { throw new ToolError(L('URL no válida: ', 'Invalid URL: ') + raw); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ToolError(L('Solo se pueden abrir direcciones http o https.', 'Only http or https addresses can be opened.'));
  if (u.username || u.password) throw new ToolError(L('No se admiten URLs con usuario o contraseña.', 'URLs with a username or password are not supported.'));
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan') || host.endsWith('.home.arpa')) {
    throw new ToolError(L('No se pueden abrir direcciones de la red local.', 'Local network addresses cannot be opened.'));
  }
  if (net.isIP(host) && isPrivateAddress(host)) throw new ToolError(L('No se pueden abrir direcciones de la red local o privadas.', 'Local or private network addresses cannot be opened.'));
  return u;
}

// ---------- Descarga ----------
function requestOnce(u, ua) {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, {
      method: 'GET',
      lookup: safeLookup,
      headers: {
        'User-Agent': ua,
        Accept: 'text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,application/json;q=0.8,*/*;q=0.5',
        'Accept-Language': getLang() === 'en' ? 'en-US,en;q=0.9,es;q=0.5' : 'es-ES,es;q=0.9,en;q=0.8',
        'Accept-Encoding': 'gzip, deflate, br',
      },
      timeout: TIMEOUT_MS,
    }, (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        return resolve({ redirect: res.headers.location, status });
      }
      const type = String(res.headers['content-type'] || '').toLowerCase();
      const limit = type.includes('pdf') ? MAX_PDF_BYTES : MAX_BYTES;
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      let stream = res;
      if (enc === 'gzip' || enc === 'x-gzip') stream = res.pipe(zlib.createGunzip());
      else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
      else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
      const chunks = [];
      let size = 0;
      let truncated = false;
      stream.on('data', (c) => {
        size += c.length;
        if (size > limit) { truncated = true; req.destroy(); stream.destroy(); return; }
        chunks.push(c);
      });
      const done = () => resolve({ status, headers: res.headers, type, body: Buffer.concat(chunks), truncated });
      stream.on('end', done);
      stream.on('close', () => { if (truncated) done(); });
      stream.on('error', (e) => (truncated ? done() : reject(e)));
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'BRIDGE_TIMEOUT' })));
    req.on('error', reject);
    req.end();
  });
}

export async function download(rawUrl, ua = UA_BRIDGE) {
  let u = checkUrl(rawUrl);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    let r;
    try {
      r = await requestOnce(u, ua);
    } catch (err) {
      if (err.code === 'BRIDGE_BLOCKED') throw new ToolError(L('Bloqueado por seguridad: ', 'Blocked for security: ') + L(`${err.hostname} apunta a una dirección local o privada (${err.address ?? 'sin dirección'}).`, `${err.hostname} points to a local or private address (${err.address ?? 'no address'}).`));
      if (err.code === 'ENOTFOUND') throw new ToolError(L('No existe el dominio ', 'The domain does not exist: ') + u.hostname + '.');
      if (err.code === 'BRIDGE_TIMEOUT') throw new ToolError(L('La página tardó demasiado en responder.', 'The page took too long to respond.'));
      throw new ToolError(L('No se pudo abrir la página: ', 'Could not open the page: ') + (err.message || err.code));
    }
    if (r.redirect) { u = checkUrl(new URL(r.redirect, u).href); continue; }
    return { ...r, url: u.href };
  }
  throw new ToolError(L('Demasiadas redirecciones.', 'Too many redirects.'));
}

// ---------- HTML a texto ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·', copy: '©', reg: '®', trade: '™', euro: '€', iexcl: '¡', iquest: '¿', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü', ccedil: 'ç', Ccedil: 'Ç', agrave: 'à', egrave: 'è', ograve: 'ò', deg: '°', times: '×', shy: '' };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m; } catch { return m; }
    }
    return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? m;
  });
}

// Devuelve el elemento completo que empieza en `start`, contando las
// etiquetas anidadas del mismo tipo, o null si no se cierra.
function balanced(html, start, tag) {
  const re = new RegExp('<\\/?' + tag + '\\b[^>]*>', 'gi');
  re.lastIndex = start;
  let depth = 0;
  let m;
  while ((m = re.exec(html))) {
    if (m[0][1] === '/') { if (--depth === 0) return html.slice(start, re.lastIndex); }
    else if (!m[0].endsWith('/>')) depth++;
  }
  return null;
}

// Dónde suele estar el contenido principal, por orden de preferencia.
const MAIN_CANDIDATES = [
  /<(div)\b[^>]*\bid=["']mw-content-text["'][^>]*>/gi, // Wikipedia
  /<(article)\b[^>]*>/gi,
  /<(\w+)\b[^>]*\brole=["']main["'][^>]*>/gi,
  /<(\w+)\b[^>]*\bid=["'](?:main-content|content|main|primary)["'][^>]*>/gi,
  /<(main)\b[^>]*>/gi,
];

function mainBlock(h) {
  for (const re of MAIN_CANDIDATES) {
    let best = null;
    for (const m of h.matchAll(re)) {
      const el = balanced(h, m.index, m[1]);
      if (el && (!best || el.length > best.length)) best = el;
    }
    if (best && stripTags(best).length > 600) return best;
  }
  return h;
}

// Ruido habitual: "[editar]", llamadas a notas "[1]", enlaces de accesibilidad.
const NOISE = /<(sup|span|a)\b[^>]*class=["'][^"']*\b(?:reference|mw-editsection|mw-jump-link|skip-link|visually-hidden|sr-only)\b[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi;

function stripTags(html) { return decodeEntities(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim(); }

export function htmlToText(html, baseUrl) {
  const title = stripTags((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  let h = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|object|canvas|head|select|button)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(nav|footer|aside|form)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  h = mainBlock(h).replace(NOISE, ' ');
  const links = [];
  const seen = new Set();
  h = h.replace(/<a\b[^>]*?href\s*=\s*["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, href, inner) => {
    const text = stripTags(inner);
    try {
      const abs = new URL(decodeEntities(href), baseUrl).href;
      if (/^https?:/.test(abs) && text && text.length > 2 && !seen.has(abs) && links.length < 40) { seen.add(abs); links.push({ text: text.slice(0, 100), url: abs }); }
    } catch { /* href raro */ }
    return ' ' + inner + ' ';
  });
  h = h
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (m, n, t) => `\n\n${'#'.repeat(Number(n))} ${stripTags(t)}\n\n`)
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(td|th)\b[^>]*>/gi, ' | ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div|section|tr|table|ul|ol|blockquote|pre|header|figure|figcaption|dl|dt|dd|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const text = decodeEntities(h)
    .replace(/[ \t ]+/g, ' ')
    .split('\n').map((l) => l.trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, text, links };
}

function decodeBody(buf, type) {
  let charset = (type.match(/charset=([^;]+)/) || [])[1];
  if (!charset) {
    const head = buf.subarray(0, 4096).toString('latin1');
    charset = (head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1];
  }
  try { return new TextDecoder((charset || 'utf-8').trim().toLowerCase()).decode(buf); }
  catch { return new TextDecoder('utf-8').decode(buf); }
}

// ---------- Herramienta ----------
export async function fetchUrl({ url, start_char = 0, max_chars = DEFAULT_CHARS, start_page, max_pages }) {
  if (!url) throw new ToolError(L('Falta la URL.', 'The URL is missing.'));
  let r = await download(url);
  // Hay sitios que rechazan a los bots y otros a quien finge ser navegador:
  // si nos cierran la puerta, un segundo intento como navegador.
  if (r.status === 403 || r.status === 429) {
    const again = await download(url, UA_BROWSER).catch(() => null);
    if (again && again.status < 400) r = again;
  }
  if (r.status >= 400) {
    throw new ToolError(L(`La página respondió con un error ${r.status}${r.status === 403 || r.status === 429 ? ' (puede que bloquee el acceso automático; prueba con otro resultado)' : ''}.`, `The page responded with error ${r.status}${r.status === 403 || r.status === 429 ? ' (it may block automated access; try another result)' : ''}.`));
  }
  const isPdf = r.type.includes('application/pdf') || r.body.subarray(0, 5).toString('latin1') === '%PDF-';
  if (isPdf) {
    if (r.truncated) throw new ToolError(L('El PDF es demasiado grande (más de 25 MB).', 'The PDF is too large (over 25 MB).'));
    return { url: r.url, type: 'pdf', ...(await pdfToText(new Uint8Array(r.body), start_page, max_pages)) };
  }
  const isHtml = r.type.includes('html') || /^\s*<(!doctype html|html)/i.test(r.body.subarray(0, 200).toString('latin1'));
  const isText = isHtml || /^(text\/|application\/(json|xml|rss\+xml|atom\+xml|javascript|ld\+json))/.test(r.type);
  if (!isText) throw new ToolError(L(`No sé leer este tipo de contenido (${r.type || 'desconocido'}).`, `I cannot read this type of content (${r.type || 'unknown'}).`));
  const raw = decodeBody(r.body, r.type);
  const { title, text, links } = isHtml ? htmlToText(raw, r.url) : { title: '', text: raw, links: [] };
  const start = Math.max(0, Number(start_char) || 0);
  const count = Math.max(500, Math.min(Number(max_chars) || DEFAULT_CHARS, MAX_CHARS));
  const content = text.slice(start, start + count);
  const end = start + content.length;
  const notes = [];
  if (end < text.length) notes.push(L(`Hay más texto: vuelve a llamar con start_char=${end}.`, `There is more text: call again with start_char=${end}.`));
  if (r.truncated) notes.push(L('La página era muy grande y se ha recortado.', 'The page was very large and has been truncated.'));
  if (isHtml && text.length < 300 && raw.length > 20000) notes.push(L('Apenas hay texto: puede que la página se genere con JavaScript o pida iniciar sesión.', 'There is hardly any text: the page may be generated with JavaScript or require signing in.'));
  return {
    url: r.url,
    title,
    total_chars: text.length,
    showing: L(`caracteres ${start}-${end}`, `characters ${start}-${end}`),
    content,
    links: start === 0 ? links.slice(0, 25) : undefined,
    note: notes.join(' ') || undefined,
  };
}
