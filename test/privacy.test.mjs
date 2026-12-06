import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

// privacy.js exporta el detector (sin DOM) con module.exports cuando existe `module`.
const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'privacy.js');
const sb = { module: { exports: {} } };
vm.runInNewContext(readFileSync(file, 'utf8'), sb, { filename: 'privacy.js' });
const P = sb.module.exports;
const found = (s) => [...P.scan(s)].map((f) => f.type + ':' + f.value);

const POSITIVE = [
  ['dni', 'Mi DNI es 12345678Z.', ['dni:12345678Z']],
  ['dni with dots', 'DNI 12.345.678-Z', ['dni:12.345.678-Z']],
  ['dni bad letter', 'DNI 12345678A', []],
  ['nie', 'NIE X1234567L y Y-1234567-X', ['nie:X1234567L', 'nie:Y-1234567-X']],
  ['email', 'Escribe a ana.lopez+x@hospital.es ya', ['email:ana.lopez+x@hospital.es']],
  ['phone es', 'Llámame al 612 345 678 o al +34 912345678', ['phone:612 345 678', 'phone:+34 912345678']],
  ['phone es landline', 'tel. 91 234 56 78', ['phone:91 234 56 78']],
  ['phone es landline 3-2-2-2', 'tel 912 34 56 78', ['phone:912 34 56 78']],
  ['phone bare mobile', 'whatsapp 612345678', ['phone:612345678']],
  ['phone international', 'Call +44 20 7946 0958 or +1 (415) 555-2671', ['phone:+44 20 7946 0958', 'phone:+1 (415) 555-2671']],
  ['iban', 'IBAN ES91 2100 0418 4502 0005 1332 gracias', ['iban:ES91 2100 0418 4502 0005 1332']],
  ['iban compact', 'cuenta ES9121000418450200051332.', ['iban:ES9121000418450200051332']],
  ['iban bad checksum', 'ES91 2100 0418 4502 0005 1333', []],
  ['iban de', 'DE89 3704 0044 0532 0130 00 ok', ['iban:DE89 3704 0044 0532 0130 00']],
  ['nhc', 'Paciente con NHC: 1234567 ingresa', ['nhc:1234567']],
  ['nhc long form', 'Nº historia clínica 00123456', ['nhc:00123456']],
  ['mrn', 'MRN #A123456', ['nhc:A123456']],
  ['person with title', 'La Sra. María García acudió; el paciente Juan Pérez Gómez también.', ['person:María García', 'person:Juan Pérez Gómez']],
  ['person with label', 'Nombre: Ana López\nEdad: 45', ['person:Ana López']],
];
for (const [name, text, want] of POSITIVE) {
  test('detects: ' + name, () => assert.deepEqual(found(text), want));
}

const NEGATIVE = [
  'El estudio incluyó 1234 pacientes entre 2015 y 2020, con una mediana de 45 años (IQR 30-60).',
  'La población de España es de 48 000 000 habitantes y el PIB de 1.400.000 millones.',
  'Se recaudaron 612 345 678 euros en 2023.',
  'El valor p fue 0.000123456 y el IC95% 1.2-3.4; n = 912345.',
  'Gene IDs ENSG00000141510 and rs1234567; DOI 10.1038/s41586-020-2649-2.',
  'See Smith et al. (2020), pp. 612-678, vol. 345.',
  'The patient was discharged after 3 days. Patient Reported Outcomes improved.',
  'Ecuación: y = 3x + 600 + 12345678',
  'ISBN 978-3-16-148410-0 y ISSN 1932-6203.',
  'El año 2024 tuvo 366 días; la temperatura fue de 37,5 ºC.',
  'Order number 700000000 shipped; timestamp 1700000000.',
  'arXiv:2101.00001 and PMID 12345678',
  'Cálculo: 612.345.678 / 3 = 204115226',
  'Fecha 2024-06-12 14:30:00, coords 40.4168, -3.7038; versión 1.2.3; puerto 3996.',
  'Código postal 28013 Madrid; referencia catastral 9872023VH5797S0001WX.',
  'In Table 2, rows 600 to 699 show 123 456 789 values.',
];
for (const text of NEGATIVE) {
  test('no false positive: ' + text.slice(0, 50), () => assert.deepEqual(found(text), []));
}

test('pseudonymize is consistent across repeats and messages', () => {
  const text = 'Ana: ana@x.com, otra vez ANA@X.COM y 612 345 678 / +34 612345678';
  const r = P.pseudonymize(text, P.scan(text), null, 'es');
  assert.equal(r.text, 'Ana: [EMAIL_1], otra vez [EMAIL_1] y [TELEFONO_1] / [TELEFONO_1]');
  const t2 = 'y b@x.com y ana@x.com';
  const r2 = P.pseudonymize(t2, P.scan(t2), r.map, 'es');
  assert.equal(r2.text, 'y [EMAIL_2] y [EMAIL_1]');
});

const filler = ' Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor.'.repeat(25);
const MANUSCRIPT = [
  ['short question', '¿Cómo respondo a los revisores de mi manuscrito que está en revisión?', false],
  ['scholarone', 'Manuscript ID JAMA-2026-1234. ScholarOne Manuscripts. Confidential: for review only.' + filler, true],
  ['editorial manager', 'Editorial Manager invitation. Reviewer #2. Abstract Background ... Introduction ... Methods ...' + filler, true],
  ['generic long text', 'Abstract. We study X. Introduction. Methods. Results.' + filler, false],
  ['weak signals but long', 'CONFIDENTIAL - DO NOT DISTRIBUTE. Manuscript under review. Reviewers please see lines 120-140.' + filler, true],
  ['policy text', 'The government policy under review was announced by the minister.' + filler, false],
  ['own paper draft', 'Here is my manuscript draft, please improve the introduction. Abstract: ... Introduction ... Methods ...' + filler, false],
];
for (const [name, text, want] of MANUSCRIPT) {
  test('looksLikeManuscript: ' + name, () => assert.equal(P.looksLikeManuscript(text).hit, want));
}

test('scan of ~100 kB stays fast', () => {
  const big = ('Texto normal con números 2024, 3.5 y 1.234.567 sin datos personales. ' + filler).repeat(200);
  const t0 = Date.now();
  P.scan(big);
  P.looksLikeManuscript(big);
  assert.ok(Date.now() - t0 < 3000, 'took ' + (Date.now() - t0) + ' ms');
});
