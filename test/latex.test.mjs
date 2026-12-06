import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { validName, validateFiles, unsafeInclude, parseLog, logExcerpt, ASSETS, LIMITS } from '../latex.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function loadClient() {
  const sb = { console };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(readFileSync(join(ROOT, 'public', 'latex.js'), 'utf8'), sb, { filename: 'latex.js' });
  return sb.BridgeLatex._core;
}
const core = loadClient();

test('file names: only plain names with allowed extensions', () => {
  for (const ok of ['main.tex', 'refs.bib', 'cap_1.tex', 'my-style.sty', 'data2.csv']) assert.ok(validName(ok), ok);
  for (const bad of ['../main.tex', 'a/b.tex', 'a\\b.tex', '.hidden.tex', 'main.TEX', 'main.exe', 'main', 'con.tex', 'NUL.bib', 'C:main.tex', '', 'x'.repeat(70) + '.tex', 'ma in.tex']) assert.ok(!validName(bad), bad);
});

test('validateFiles: main file, limits and errors', () => {
  const v = validateFiles({ 'main.tex': 'x', 'refs.bib': '' });
  assert.equal(v.main, 'main.tex');
  assert.equal(validateFiles({ 'doc.tex': 'x' }).main, 'doc.tex');
  assert.throws(() => validateFiles({ 'refs.bib': '' }), /\.tex/);
  assert.throws(() => validateFiles({ 'main.tex': 'x' }, 'other.tex'), /\.tex/);
  assert.throws(() => validateFiles({ '../x.tex': 'x' }), /no permitido|not allowed/);
  assert.throws(() => validateFiles({ 'main.tex': 5 }));
  assert.throws(() => validateFiles([]));
  assert.throws(() => validateFiles(null));
  const many = Object.fromEntries(Array.from({ length: LIMITS.files + 1 }, (_, i) => ['f' + i + '.tex', '']));
  assert.throws(() => validateFiles(many), /Demasiados|Too many/);
  assert.throws(() => validateFiles({ 'main.tex': 'x'.repeat(LIMITS.fileBytes + 1) }), /1 MB/);
  assert.throws(() => validateFiles({ 'main.tex': 'a', 'MAIN.tex': 'b' }), /repetido|Duplicate/);
});

test('unsafeInclude: absolute and parent paths are rejected', () => {
  assert.equal(unsafeInclude('\\input{chapter1}\\include{sec/a}\\usepackage[utf8]{inputenc}'), '');
  assert.equal(unsafeInclude('% \\input{/etc/passwd}\nhola'), '');
  assert.equal(unsafeInclude('\\input{/etc/passwd}'), '/etc/passwd');
  assert.equal(unsafeInclude('\\input{C:/Users/x/secret.txt}'), 'C:/Users/x/secret.txt');
  assert.equal(unsafeInclude('\\includegraphics[width=3cm]{../../img.png}'), '../../img.png');
  assert.equal(unsafeInclude('\\lstinputlisting{~/.ssh/id_rsa}'), '~/.ssh/id_rsa');
  assert.equal(unsafeInclude('\\bibliography{refs,/tmp/x}'), '/tmp/x');
  assert.equal(unsafeInclude('\\openin5=foo'), '\\openin');
  assert.throws(() => validateFiles({ 'main.tex': '\\input{/etc/hostname}' }), /fuera del documento|outside the document/);
});

test('parseLog: TeX errors with line numbers', () => {
  const log = [
    '(main.tex', 'LaTeX2e <2021-11-15>',
    '! Undefined control sequence.', 'l.4 \\foo', '        {bar}',
    '! LaTeX Error: File `nopkg.sty\' not found.', '', 'Type X to quit or <RETURN> to proceed,', 'l.3 \\usepackage', '',
    'LaTeX Warning: Reference `fig:1\' on page 1 undefined on input line 9.',
    'Package inputenc Warning: inputenc package ignored with utf8 based engines.',
  ].join('\n');
  const stderr = 'note: Running TeX ...\nerror: main.tex:4: Undefined control sequence\nerror: halted on potentially-recoverable error as specified\n';
  const { errors, warnings } = parseLog(log, stderr);
  assert.deepEqual(errors[0], { file: 'main.tex', line: 4, message: 'Undefined control sequence.' });
  assert.equal(errors.length, 2);
  assert.equal(errors[1].line, 3);
  assert.match(errors[1].message, /nopkg\.sty' not found/);
  assert.deepEqual(warnings, ["Reference `fig:1' on page 1 undefined on input line 9."]);
});

test('parseLog: falls back to a generic message', () => {
  const { errors } = parseLog('', 'error: failed to open bundle: network unreachable\n');
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /network unreachable/);
  assert.equal(errors[0].line, null);
  assert.deepEqual(parseLog('all fine', '').errors, []);
});

test('logExcerpt: around the first error', () => {
  const lines = Array.from({ length: 100 }, (_, i) => 'line ' + i);
  lines[50] = '! Boom.';
  const ex = logExcerpt(lines.join('\n'));
  assert.match(ex, /! Boom\./);
  assert.match(ex, /line 42/);
  assert.doesNotMatch(ex, /line 10\b/);
});

test('pinned assets: one per platform with a SHA-256', () => {
  assert.ok(ASSETS['win32-x64'].file.endsWith('x86_64-pc-windows-msvc.zip'));
  assert.ok(ASSETS['linux-x64'].file.endsWith('x86_64-unknown-linux-musl.tar.gz'));
  for (const a of Object.values(ASSETS)) { assert.match(a.sha256, /^[0-9a-f]{64}$/); assert.ok(a.size > 1e6); }
});

test('client: which code blocks are LaTeX documents', () => {
  assert.ok(core.isLatexBlock('latex', 'E = mc^2'));
  assert.ok(core.isLatexBlock('TeX', '\\section{A}'));
  assert.ok(core.isLatexBlock('', '\\documentclass{article}\n\\begin{document}\nx\n\\end{document}'));
  assert.ok(!core.isLatexBlock('', '\\frac{a}{b}'));
  assert.ok(!core.isLatexBlock('python', '\\documentclass{article}\\begin{document}'));
  assert.ok(!core.isLatexBlock('bibtex', '@article{x,}'));
});

test('client: fragments are wrapped in a minimal preamble', () => {
  const es = core.wrapFragment('\\section{Agua}\nLa fórmula es \\ce{H2O} y $E=mc^2$.', 'es');
  assert.match(es, /^\\documentclass\[11pt,a4paper\]\{article\}/);
  for (const p of ['amsmath,amssymb', '\\[version=4\\]\\{mhchem\\}', 'graphicx', 'booktabs', 'hyperref', 'spanish']) assert.match(es, new RegExp(p));
  assert.match(es, /\\begin\{document\}\n\\section\{Agua\}[\s\S]*\\end\{document\}\n$/);
  assert.match(core.wrapFragment('x', 'en'), /\[english\]\{babel\}/);
  // Fórmula suelta -> modo matemático de bloque
  assert.match(core.wrapFragment('\\int_0^1 x^2\\,dx = \\frac{1}{3}', 'es'), /\\\[\n\\int_0\^1[\s\S]*\n\\\]/);
  // Un documento completo no se toca
  const doc = '\\documentclass{report}\n\\begin{document}\nHi\n\\end{document}\n';
  assert.equal(core.wrapFragment(doc, 'es'), doc);
  // \usepackage del fragmento sube al preámbulo, sin duplicar los que ya carga
  const w = core.wrapFragment('\\usepackage{siunitx}\n\\usepackage{amsmath}\n\\SI{3}{\\metre}', 'es');
  assert.match(w, /\\usepackage\{siunitx\}[\s\S]*\\begin\{document\}\n\\SI/);
  assert.equal((w.match(/amsmath/g) || []).length, 1);
});

test('client: title and hash', () => {
  assert.equal(core.guessTitle('\\title{Informe de \\textbf{química}}\\begin{document}'), 'Informe de química');
  assert.equal(core.guessTitle('\\section*{Resultados}'), 'Resultados');
  assert.equal(core.guessTitle('x'), '');
  assert.equal(core.hashOf('abc'), core.hashOf('abc'));
  assert.notEqual(core.hashOf('abc'), core.hashOf('abd'));
});
