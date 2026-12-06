import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

// public/academic.js es un script de navegador: se carga con un DOM mínimo y se usa
// BridgeAcademic.extractRefs, que no toca el DOM.
const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'academic.js');
const noop = () => {};
const el = new Proxy(function () {}, { get: (_, k) => (k === 'style' || k === 'dataset' || k === 'classList' ? el : el), apply: () => el });
const sb = {
  console, setTimeout, clearTimeout, URL, fetch: noop,
  document: { getElementById: () => null, createElement: () => el, addEventListener: noop, querySelectorAll: () => [], documentElement: { lang: 'es' } },
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  BridgeI18n: { DICT: { es: {}, en: {} }, lang: 'es', locale: 'es', t: (k) => k, has: () => false },
  BridgeTools: undefined,
};
sb.window = sb;
vm.createContext(sb);
vm.runInContext(readFileSync(file, 'utf8'), sb, { filename: 'academic.js' });
const extract = (t) => [...sb.BridgeAcademic.extractRefs(t)].map((r) => ({ ref: r.ref, doi: r.doi }));

test('in-text citations such as (LeCun et al., 2015) are not references', () => {
  const text = 'El aprendizaje profundo ha mejorado el reconocimiento de imágenes (LeCun et al., 2015). Otros autores lo discuten (Smith & Jones, 2019; Brown et al., 2020).';
  assert.deepEqual(extract(text), []);
});

test('a numbered reference list is extracted', () => {
  const text = [
    '**Referencias**',
    '',
    '1. LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015;521:436-444. doi:10.1038/nature14539',
    '2. García L, Smith J. Coffee intake and long-term memory consolidation. J Cogn Neurosci. 2021;33:112-130.',
  ].join('\n');
  const refs = extract(text);
  assert.equal(refs.length, 2);
  assert.equal(refs[0].doi, '10.1038/nature14539');
  assert.match(refs[0].ref, /^LeCun Y/);
  assert.equal(refs[1].doi, undefined);
});

test('a bare DOI line is extracted and deduplicated', () => {
  const refs = extract('10.1038/nature14539\nhttps://doi.org/10.1038/nature14539\n');
  assert.equal(refs.length, 1);
  assert.equal(refs[0].doi, '10.1038/nature14539');
});

test('code blocks are ignored', () => {
  const text = '```\nLeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015;521:436-444. doi:10.1038/nature14539\n```';
  assert.deepEqual(extract(text), []);
});

test('empty input returns an empty list', () => {
  assert.deepEqual(extract(''), []);
  assert.deepEqual(extract(null), []);
});
