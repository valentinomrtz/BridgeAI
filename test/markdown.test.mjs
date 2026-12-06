import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const PUB = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const read = (f) => readFileSync(join(PUB, f), 'utf8');

function load({ withKatex = true } = {}) {
  const sb = { console, setTimeout, clearTimeout };
  sb.window = sb;
  sb.self = sb;
  vm.createContext(sb);
  if (withKatex) {
    vm.runInContext(read('vendor/katex/katex.min.js'), sb, { filename: 'katex.min.js' });
    vm.runInContext(read('vendor/katex/contrib/mhchem.min.js'), sb, { filename: 'mhchem.min.js' });
  }
  vm.runInContext(read('markdown.js'), sb, { filename: 'markdown.js' });
  return sb.renderMarkdown;
}

const md = load();

test('inline math $x_1$ is rendered with KaTeX', () => {
  const html = md('Sea $x_1$ un valor.');
  assert.match(html, /class="katex"/);
  assert.doesNotMatch(html, /\$x_1\$/);
  assert.doesNotMatch(html, /<em>/);
});

test('display math $$\\frac{a}{b}$$ uses displayMode', () => {
  const html = md('$$\\frac{a}{b}$$');
  assert.match(html, /katex-display/);
  assert.match(html, /mfrac/);
});

test('mhchem \\ce{H2O} renders', () => {
  const html = md('Agua: $\\ce{H2O}$');
  assert.match(html, /class="katex"/);
  assert.doesNotMatch(html, /katex-error/);
});

test('bare \\ce{H2O} (no dollar signs) renders', () => {
  const html = md('Formula \\ce{H2O} aqui');
  assert.match(html, /class="katex"/);
  assert.doesNotMatch(html, /katex-error/);
});

test('currency "cost $5 and $10" stays plain text', () => {
  const html = md('The cost is $5 and $10 in total.');
  assert.doesNotMatch(html, /katex/);
  assert.match(html, /\$5 and \$10/);
});

test('underscores outside math do not italicise snake_case words', () => {
  const html = md('use my_var_name and other_var_here');
  assert.doesNotMatch(html, /<em>/);
  assert.match(html, /my_var_name/);
});

test('model HTML is escaped, never executed', () => {
  const html = md('<script>alert(1)</script> <img src=x onerror=alert(1)>');
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<img/i);
});

test('javascript: links are not linkified', () => {
  const html = md('[x](javascript:alert(1))');
  assert.doesNotMatch(html, /href="javascript/i);
});

test('without KaTeX the formula falls back to <code>', () => {
  const html = load({ withKatex: false })('Sea $x_1$.');
  assert.match(html, /<code>x_1<\/code>/);
});
