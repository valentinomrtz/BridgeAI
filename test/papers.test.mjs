import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPapers, dayFolder, pdfFileName, pdfLinkInHtml, isPdf, SCIHUB_BASE } from '../papers.mjs';

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'bridgeai-papers-'));
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(4096, 0x20), Buffer.from('\n%%EOF')]);
const ok = (body, type = 'application/pdf', url) => ({ status: 200, type, body: Buffer.isBuffer(body) ? body : Buffer.from(body), url });

test('dayFolder: Año_Mes_Dia with zero padding', () => {
  assert.equal(dayFolder(new Date(2026, 0, 5)), '2026_01_05');
  assert.equal(dayFolder(new Date(2026, 11, 10)), '2026_12_10');
  assert.match(dayFolder(), /^\d{4}_\d{2}_\d{2}$/);
});

test('pdfFileName: readable and safe on Windows', () => {
  assert.equal(pdfFileName({ title: 'Deep learning', authors: ['Yann LeCun', 'Y. Bengio'], year: 2015 }), 'LeCun 2015 - Deep learning.pdf');
  assert.equal(pdfFileName({ title: 'A/B: "test"? <x>|*', authors: 'Ana Pérez; Luis', year: 2020 }), 'Pérez 2020 - A B test x.pdf');
  assert.equal(pdfFileName({ doi: '10.1/xyz' }), '10.1 xyz.pdf');
  assert.equal(pdfFileName({ title: 'T', authors: ['Smith, John'], year: 2020 }), 'Smith 2020 - T.pdf');
  assert.ok(pdfFileName({ title: 'x'.repeat(500) }).length <= 124);
  assert.equal(pdfFileName({ title: 'CON' }), 'articulo_CON.pdf');
  assert.ok(!/[. ]\.pdf$/.test(pdfFileName({ title: 'Ends with dots...' })));
});

test('pdfLinkInHtml and isPdf', () => {
  assert.equal(pdfLinkInHtml('<meta name="citation_pdf_url" content="/files/a.pdf?x=1&amp;y=2">', 'https://repo.org/rec/1'), 'https://repo.org/files/a.pdf?x=1&y=2');
  assert.equal(pdfLinkInHtml('<html></html>', 'https://repo.org'), null);
  assert.ok(isPdf(PDF));
  assert.ok(!isPdf(Buffer.from('<html>' + ' '.repeat(2000))));
});

test('download: saves into <base>/<today>/ and reuses it the second time', async () => {
  const base = tmp(), data = tmp();
  const seen = [];
  const academic = { pdfLocations: async (doi) => [{ url: 'https://repo.org/landing/' + doi, source: 'Repo' }] };
  const fetcher = async (url) => {
    seen.push(url);
    if (url.includes('/landing/')) return ok('<meta name="citation_pdf_url" content="https://repo.org/file.pdf">', 'text/html', url);
    if (url === 'https://repo.org/file.pdf') return ok(PDF);
    return { status: 404, type: 'text/html', body: Buffer.from('') };
  };
  const papers = createPapers({ dataDir: data, academic, baseDir: base, fetcher });
  const r = await papers.fetchPaper({ doi: 'https://doi.org/10.1234/ABC.5', title: 'My paper', authors: ['Ana Gómez'], year: 2021 });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'Repo');
  assert.equal(r.dir, path.join(base, dayFolder()));
  assert.equal(r.file, 'Gómez 2021 - My paper.pdf');
  assert.deepEqual(readFileSync(r.path), PDF);
  assert.deepEqual(seen, ['https://repo.org/landing/10.1234/abc.5', 'https://repo.org/file.pdf']);

  const again = await createPapers({ dataDir: data, academic, baseDir: base, fetcher }).fetchPaper({ doi: '10.1234/abc.5' });
  assert.equal(again.already, true);
  assert.equal(again.path, r.path);
  assert.equal(readdirSync(r.dir).length, 1);
});

test('download: not open access -> Sci-Hub link, no folder created', async () => {
  const base = tmp();
  const papers = createPapers({ academic: { pdfLocations: async () => [] }, baseDir: base, fetcher: async () => { throw new Error('no'); } });
  const r = await papers.fetchPaper({ doi: '10.1038/nature12373' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'not_oa');
  assert.equal(r.scihub, SCIHUB_BASE + '10.1038/nature12373');
  assert.ok(!existsSync(path.join(base, dayFolder())));

  const html = createPapers({ academic: { pdfLocations: async () => [{ url: 'https://pub.com/x', source: 'P' }] }, baseDir: base, fetcher: async (u) => ok('<html>paywall</html>', 'text/html', u) });
  const r2 = await html.fetchPaper({ doi: '10.1000/x' });
  assert.equal(r2.reason, 'oa_failed');
  assert.equal(r2.tried, 1);
  await assert.rejects(papers.fetchPaper({ doi: 'not a doi' }), /DOI/);
});

test('import: moves the newest recent PDF from Downloads into today folder', async () => {
  const base = tmp(), dl = tmp();
  const old = path.join(dl, 'old.pdf');
  writeFileSync(old, PDF);
  const past = new Date(Date.now() - 2 * 3600_000);
  utimesSync(old, past, past);
  const papers = createPapers({ baseDir: base, downloadsDir: dl });
  await assert.rejects(papers.importLatest({}), /30/);
  writeFileSync(path.join(dl, 'nature12373.pdf'), PDF);
  writeFileSync(path.join(dl, 'notes.txt'), 'x');
  const r = await papers.importLatest({ doi: '10.1038/nature12373', title: 'Nanometre-scale thermometry', authors: ['G. Kucsko'], year: 2013 });
  assert.equal(r.ok, true);
  assert.equal(r.file, 'Kucsko 2013 - Nanometre-scale thermometry.pdf');
  assert.equal(r.dir, path.join(base, dayFolder()));
  assert.ok(!existsSync(path.join(dl, 'nature12373.pdf')));
  assert.ok(existsSync(old));
});

test('reveal: only inside the BridgeAI folder', async () => {
  const base = tmp();
  const opened = [];
  const papers = createPapers({ baseDir: base, opener: (p, isFile) => opened.push([p, isFile]) });
  const r = await papers.reveal({});
  assert.equal(r.path, path.resolve(base));
  assert.ok(!existsSync(path.join(base, dayFolder())));
  assert.deepEqual(opened[0], [path.resolve(base), false]);
  await assert.rejects(papers.reveal({ path: path.join(base, '..', 'evil.pdf') }), /fuera|outside/);
  await assert.rejects(papers.reveal({ path: 'C:\\Windows\\System32' }), /fuera|outside/);
});

test('reveal: refuses non-PDF files and missing paths', async () => {
  const base = tmp();
  writeFileSync(path.join(base, 'evil.bat'), 'echo hi');
  writeFileSync(path.join(base, 'ok.pdf'), PDF);
  const opened = [];
  const papers = createPapers({ baseDir: base, opener: (p, isFile) => opened.push([p, isFile]) });
  await assert.rejects(papers.reveal({ path: path.join(base, 'evil.bat') }), /PDF/);
  await assert.rejects(papers.reveal({ path: path.join(base, 'nope', 'x.pdf') }), /existe|exists/);
  assert.ok(!existsSync(path.join(base, 'nope')));
  await papers.reveal({ path: path.join(base, 'ok.pdf') });
  assert.deepEqual(opened, [[path.join(base, 'ok.pdf'), true]]);
});
