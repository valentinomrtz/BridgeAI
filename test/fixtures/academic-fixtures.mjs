// Respuestas grabadas (recortadas) de Crossref, DataCite y doi.org para probar sin red.
// ---------- Fixtures grabadas (forma real de las APIs, recortadas) ----------
export const LECUN = {
  DOI: '10.1038/nature14539', type: 'journal-article', title: ['Deep learning'], 'container-title': ['Nature'],
  author: [{ given: 'Yann', family: 'LeCun' }, { given: 'Yoshua', family: 'Bengio' }, { given: 'Geoffrey', family: 'Hinton' }],
  issued: { 'date-parts': [[2015, 5]] }, volume: '521', issue: '7553', page: '436-444', publisher: 'Springer', ISSN: ['0028-0836'],
};
const ATTENTION = {
  DOI: '10.48550/arxiv.1706.03762', type: 'posted-content', title: ['Attention Is All You Need'], 'container-title': [],
  author: [{ given: 'Ashish', family: 'Vaswani' }, { given: 'Noam', family: 'Shazeer' }], issued: { 'date-parts': [[2017]] },
};
const WAKEFIELD = {
  DOI: '10.1016/s0140-6736(97)11096-0', type: 'journal-article',
  title: ['Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children'],
  'container-title': ['The Lancet'], author: [{ given: 'AJ', family: 'Wakefield' }], issued: { 'date-parts': [[1998, 2]] },
  'updated-by': [{ type: 'retraction', DOI: '10.1016/s0140-6736(10)60175-4', label: 'Retraction' }],
};
const BY_DOI = Object.fromEntries([LECUN, ATTENTION, WAKEFIELD].map((w) => [w.DOI.toLowerCase(), w]));

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
export const calls = [];
export async function fakeFetch(input, init = {}) {
  const u = new URL(String(input));
  calls.push(u.href);
  if (u.hostname === 'api.crossref.org') {
    const m = u.pathname.match(/^\/works\/(.+)$/);
    if (m) {
      const w = BY_DOI[decodeURIComponent(m[1]).toLowerCase()];
      return w ? json({ status: 'ok', message: w }) : new Response('Resource not found.', { status: 404 });
    }
    if (u.pathname === '/works') {
      const q = (u.searchParams.get('query.bibliographic') || '').toLowerCase();
      const items = [LECUN, ATTENTION, WAKEFIELD].filter((w) => q.includes(w.title[0].toLowerCase().slice(0, 12)));
      return json({ status: 'ok', message: { items } });
    }
  }
  if (u.hostname === 'api.openalex.org') return json({ results: [] });
  if (u.hostname === 'api.datacite.org') return new Response('{}', { status: 404 });
  if (u.hostname === 'doi.org') {
    if (u.pathname.startsWith('/api/handles/')) return new Response('{}', { status: 404 });
    const doi = decodeURIComponent(u.pathname.slice(1)).toLowerCase();
    const w = BY_DOI[doi];
    const accept = new Headers(init.headers).get('accept') || '';
    if (w && /csl\+json/.test(accept)) return new Response(JSON.stringify({ ...w, 'container-title': w['container-title'] }), { status: 200, headers: { 'content-type': 'application/vnd.citationstyles.csl+json' } });
    return new Response('not found', { status: 404 });
  }
  return new Response('unexpected host ' + u.hostname, { status: 500 });
}

