// Pruebas de academic.mjs SIN red: fetch se sustituye por respuestas grabadas (fixtures).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanDoi, cslToVancouver, cslToRis, createAcademic, requestLog } from '../academic.mjs';
import { withLang } from '../lang.mjs';
import { fakeFetch, calls } from './fixtures/academic-fixtures.mjs';

let dir, academic, realFetch;
before(() => {
  realFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch;
  dir = mkdtempSync(join(tmpdir(), 'bridgeai-acad-'));
  academic = createAcademic({ dataDir: dir });
});
after(() => {
  globalThis.fetch = realFetch;
  rmSync(dir, { recursive: true, force: true });
});

const I = () => academic._internal;
const verify = (ref) => withLang('es', () => I().verifyOne(ref));

// ---------- DOI ----------
test('cleanDoi strips prefixes, trailing punctuation and lowercases', () => {
  assert.equal(cleanDoi('https://doi.org/10.1038/NATURE14539.'), '10.1038/nature14539');
  assert.equal(cleanDoi('doi: 10.1038/nature14539,'), '10.1038/nature14539');
  assert.equal(cleanDoi('dx.doi.org/10.1000/xyz123'), '10.1000/xyz123');
  assert.equal(cleanDoi('(doi:10.1000/abc)'), '10.1000/abc');
});
test('cleanDoi keeps balanced parentheses (Lancet style)', () => {
  assert.equal(cleanDoi('10.1016/S0140-6736(97)11096-0'), '10.1016/s0140-6736(97)11096-0');
  assert.equal(cleanDoi('10.1016/S0140-6736(97)11096-0).'), '10.1016/s0140-6736(97)11096-0');
});
test('cleanDoi returns null when there is no DOI', () => {
  assert.equal(cleanDoi('no doi here'), null);
  assert.equal(cleanDoi(''), null);
  assert.equal(cleanDoi(null), null);
});

test('parseId recognises DOI, arXiv, PMID and PMCID', () => {
  const p = I().parseId;
  assert.deepEqual(p('10.1038/nature14539'), { type: 'doi', id: '10.1038/nature14539' });
  assert.equal(p('https://arxiv.org/abs/1706.03762v5').type, 'arxiv');
  assert.equal(p('arXiv:1706.03762').id, '1706.03762');
  assert.deepEqual(p('PMID: 12345678'), { type: 'pmid', id: '12345678' });
  assert.deepEqual(p('pmc1234567'), { type: 'pmcid', id: 'PMC1234567' });
  assert.equal(p('hello world'), null);
});

// ---------- Parseo de referencias ----------
test('guessTitle: APA, Vancouver and quoted forms', () => {
  const g = I().guessTitle;
  assert.equal(g('LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature, 521, 436-444.'), 'Deep learning.');
  assert.match(g('LeCun Y, Bengio Y, Hinton G. Deep learning in vision systems. Nature. 2015;521:436-444.'), /^Deep learning in vision systems/);
  assert.equal(g('Vaswani et al. "Attention is all you need" NeurIPS 2017'), 'Attention is all you need');
});
test('refYear picks the publication year', () => {
  const y = I().refYear;
  assert.equal(y('LeCun Y. Deep learning. Nature. 2015;521:436-444.'), 2015);
  assert.equal(y('Smith J. (2019). A study of things. Journal, 3, 1-9.'), 2019);
  assert.equal(y('No year here'), null);
  assert.equal(y('Ref doi:10.1000/2020123 (1999).'), 1999);
});

// ---------- Verificación (con fetch grabado) ----------
test('verifyOne: matching reference with DOI is verified', async () => {
  const r = await verify('LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015;521:436-444. doi:10.1038/nature14539');
  assert.equal(r.status, 'verified');
  assert.equal(r.match?.doi ?? r.doi, '10.1038/nature14539');
});
test('verifyOne: DOI that belongs to another work is flagged', async () => {
  const r = await verify('Smith J. Quantum gravity in kitchens and other places. Phys Rev. 2015;1:1-9. doi:10.1038/nature14539');
  assert.notEqual(r.status, 'verified');
  assert.ok(JSON.stringify(r).includes('Deep learning'));
});
test('verifyOne: retracted paper is reported as retracted', async () => {
  const r = await verify('Wakefield AJ. Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children. Lancet. 1998;351:637-641. doi:10.1016/S0140-6736(97)11096-0');
  assert.equal(r.status, 'retracted');
});
test('verifyOne: unregistered DOI is not_found', async () => {
  const r = await verify('Garcia L. Coffee and memory consolidation. J Cogn Neurosci. 2021;33:112-130. doi:10.5555/jcn.2021.99871');
  assert.equal(r.status, 'not_found');
});
test('verifyOne: no DOI, title search finds the work (fuzzy match)', async () => {
  const r = await verify('Vaswani A, Shazeer N. Attention is all you need. 2017.');
  assert.ok(['verified', 'mismatch'].includes(r.status), r.status);
});
test('verifyOne: no DOI and no similar title is not_found', async () => {
  const r = await verify('Nobody N. A completely invented paper about purple elephants in orbit. Journal of Nothing. 2020;1:1-2.');
  assert.equal(r.status, 'not_found');
});
test('verifyOne: empty or tiny input is unchecked', async () => {
  assert.equal((await verify('')).status, 'unchecked');
  assert.equal((await verify('Hi there')).status, 'unchecked');
});

test('verify_references tool summarises counts', async () => {
  const out = await withLang('es', () => academic.tools.verify_references.run(null, {
    references: ['LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015;521:436-444. doi:10.1038/nature14539', 'Garcia L. Coffee and memory. 2021. doi:10.5555/jcn.2021.99871'],
  }));
  assert.equal(out.results.length, 2);
  assert.equal(out.summary.verified, 1);
  assert.equal(out.summary.not_found, 1);
});

// ---------- Seguridad de red ----------
test('only allow-listed https hosts can be contacted', async () => {
  await assert.rejects(() => I().get('https://evil.example.com/x'), /no permitido|not allowed/i);
  await assert.rejects(() => I().get('http://api.crossref.org/works'), /no permitido|not allowed/i);
  await assert.rejects(() => I().get('https://user:pw@api.crossref.org/works'), /no permitido|not allowed/i);
  assert.ok(!calls.some((u) => u.includes('evil.example.com')));
  assert.ok(requestLog.every((h) => !h.includes('evil')));
});

// ---------- Formato de citas ----------
test('format_citation vancouver uses CSL-JSON from the fixture', async () => {
  const out = await withLang('es', () => academic.tools.format_citation.run(null, { ids: ['10.1038/nature14539'], style: 'vancouver' }));
  assert.equal(out.citations.length, 1);
  assert.match(out.citations[0].text, /^LeCun Y, Bengio Y, Hinton G\. Deep learning\. Nature\. 2015;521\(7553\):436-44\. doi:10\.1038\/nature14539$/);
});
test('format_citation rejects an unknown style', async () => {
  await assert.rejects(() => withLang('en', () => academic.tools.format_citation.run(null, { ids: ['10.1/x'], style: 'nope' })), /Invalid style/);
});

test('cslToVancouver: >6 authors become "et al." and page ranges are abbreviated', () => {
  const authors = 'ABCDEFGH'.split('').map((c) => ({ family: c + 'son', given: 'John Paul' }));
  const out = cslToVancouver({ type: 'article-journal', author: authors, title: 'A title.', 'container-title': 'J Test', issued: { 'date-parts': [[2020]] }, volume: '12', issue: '3', page: '1234-1239', DOI: '10.1/x' });
  assert.match(out, /^Ason JP, Bson JP, Cson JP, Dson JP, Eson JP, Fson JP, et al\. A title\. J Test\. 2020;12\(3\):1234-9\. doi:10\.1\/x$/);
});
test('cslToRis writes the expected tags', () => {
  const ris = cslToRis({ type: 'article-journal', author: [{ family: 'LeCun', given: 'Yann' }], title: 'Deep learning', 'container-title': 'Nature', issued: { 'date-parts': [[2015, 5]] }, volume: '521', page: '436-444', DOI: '10.1038/nature14539' });
  assert.match(ris, /^TY {2}- JOUR$/m);
  assert.match(ris, /^AU {2}- LeCun, Yann$/m);
  assert.match(ris, /^PY {2}- 2015$/m);
  assert.match(ris, /^SP {2}- 436$/m);
  assert.match(ris, /^EP {2}- 444$/m);
  assert.match(ris, /^DO {2}- 10\.1038\/nature14539$/m);
  assert.match(ris, /^ER {2}- $/m);
});
