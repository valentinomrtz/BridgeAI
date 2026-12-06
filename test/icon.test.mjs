import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import zlib from 'node:zlib';
import { buildIco, pngSize, isTheme, THEME_IDS, createIcon } from '../icon.mjs';

function crc(buf) { let c, crcv = 0xffffffff; for (const b of buf) { c = (crcv ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcv = (crcv >>> 8) ^ c; } return (crcv ^ 0xffffffff) >>> 0; }
const chunk = (type, data) => { const t = Buffer.from(type); const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([l, t, data, c]); };
function png(n) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((n * 4 + 1) * n);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('buildIco: cabecera, entradas y offsets', () => {
  const pngs = [16, 256, 32, 48].map(png);
  const ico = buildIco(pngs);
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 4);
  let offset = 6 + 16 * 4;
  const sizes = [];
  for (let i = 0; i < 4; i++) {
    const o = 6 + 16 * i;
    const w = ico[o] || 256;
    sizes.push(w);
    assert.equal(ico[o + 1] || 256, w);
    assert.equal(ico.readUInt16LE(o + 4), 1);
    assert.equal(ico.readUInt16LE(o + 6), 32);
    const len = ico.readUInt32LE(o + 8);
    assert.equal(ico.readUInt32LE(o + 12), offset);
    assert.equal(pngSize(ico.subarray(offset, offset + len)), w);
    offset += len;
  }
  assert.deepEqual(sizes, [256, 48, 32, 16]);
  assert.equal(offset, ico.length);
});

test('buildIco rechaza datos que no son PNG', () => {
  assert.throws(() => buildIco([Buffer.from('hola')]));
  assert.throws(() => buildIco([]));
});

test('validación de temas', () => {
  assert.equal(THEME_IDS.length, 7);
  assert.ok(isTheme('regaliz'));
  for (const bad of ['', '../x', 'arandano.ico', 'ARANDANO', null, undefined, 5, ['arandano']]) assert.equal(isTheme(bad), false);
});

test('createIcon guarda el .ico por tema y no toca accesos fuera de Windows', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bai-icon-'));
  const api = createIcon({ root: dir, dataDir: dir, platform: 'linux' });
  const pngs = Object.fromEntries([256, 48, 32, 16].map((s) => [s, png(s).toString('base64')]));
  const r = await api.set({ theme: 'lima', pngs });
  assert.equal(r.updated, false);
  assert.ok(r.reason);
  const ico = await readFile(join(dir, 'icons', 'bridgeai-lima.ico'));
  assert.equal(ico.readUInt16LE(4), 4);
  await assert.rejects(api.set({ theme: '../evil', pngs }));
  await assert.rejects(api.set({ theme: 'lima', pngs: { ...pngs, 48: png(32).toString('base64') } }));
});

test('en Windows pasa la ruta del .ico al actualizador', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bai-icon-'));
  let got;
  const api = createIcon({ root: dir, dataDir: dir, platform: 'win32', applyShortcuts: async (f) => { got = f; return { ok: true, shortcuts: ['Desktop', 'Programs'] }; } });
  const pngs = Object.fromEntries([256, 48, 32, 16].map((s) => [s, png(s).toString('base64')]));
  const r = await api.set({ theme: 'higos', pngs });
  assert.equal(r.updated, true);
  assert.equal(got, join(dir, 'icons', 'bridgeai-higos.ico'));
  await api.set({ theme: 'higos', restore: true });
  assert.equal(got, join(dir, 'bridgeai.ico'));
});
