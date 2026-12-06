// Icono de la aplicación que sigue al tema de color: construye un .ico multitamaño
// a partir de PNG rasterizados por el cliente y actualiza los accesos directos de Windows.
//
//   POST /bridge/icon  { theme, pngs: { "256": base64, "48": base64, "32": base64, "16": base64 } }
//                      { theme, restore: true }  -> vuelve al bridgeai.ico original
//                      -> { updated, reason?, file, shortcuts }
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { ToolError } from './tools.mjs';
import { L } from './lang.mjs';

export const THEME_IDS = ['arandano', 'matcha', 'melocoton', 'moras', 'regaliz', 'lima', 'higos'];
export const ICON_SIZES = [256, 48, 32, 16];
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PNG = 256 * 1024;

export const isTheme = (id) => typeof id === 'string' && THEME_IDS.includes(id);

// Comprueba que es un PNG y devuelve su tamaño (cuadrado).
export function pngSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33 || buf.length > MAX_PNG || !buf.subarray(0, 8).equals(PNG_SIG)) return null;
  if (buf.toString('latin1', 12, 16) !== 'IHDR') return null;
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  return w === h && w > 0 && w <= 256 ? w : null;
}

// ICO con entradas PNG: cabecera (6) + directorio (16 por imagen) + datos.
export function buildIco(pngs) {
  const list = pngs.map((p) => ({ buf: p, size: pngSize(p) }));
  if (!list.length || list.some((e) => !e.size)) throw new ToolError(L('PNG no válido', 'Invalid PNG'));
  list.sort((a, b) => b.size - a.size);
  const head = Buffer.alloc(6 + 16 * list.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(list.length, 4);
  let offset = head.length;
  list.forEach((e, i) => {
    const o = 6 + 16 * i;
    head[o] = e.size === 256 ? 0 : e.size;
    head[o + 1] = e.size === 256 ? 0 : e.size;
    head[o + 2] = 0; head[o + 3] = 0;
    head.writeUInt16LE(1, o + 4);   // planos
    head.writeUInt16LE(32, o + 6);  // bits por píxel
    head.writeUInt32LE(e.buf.length, o + 8);
    head.writeUInt32LE(offset, o + 12);
    offset += e.buf.length;
  });
  return Buffer.concat([head, ...list.map((e) => e.buf)]);
}

// Las rutas viajan por variables de entorno: nada se interpola en el script.
const PS_SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "$sh=New-Object -ComObject WScript.Shell",
  "foreach($d in 'Desktop','Programs'){",
  "$p=Join-Path ([Environment]::GetFolderPath($d)) 'BridgeAI.lnk'",
  "if(Test-Path -LiteralPath $p){$s=$sh.CreateShortcut($p);$s.IconLocation=$env:BRIDGEAI_ICON+',0';$s.Save();Write-Output $d}}",
  "try{& ie4uinit.exe -show}catch{}",
].join(';');

function runPowerShell(icon) {
  return new Promise((resolve) => {
    let out = '', done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    let child;
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS_SCRIPT],
        { env: { ...process.env, BRIDGEAI_ICON: icon }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { return finish({ ok: false, error: e.message }); }
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', (e) => finish({ ok: false, error: e.message }));
    child.on('close', (code) => finish(code === 0
      ? { ok: true, shortcuts: out.split(/\r?\n/).map((s) => s.trim()).filter((s) => s === 'Desktop' || s === 'Programs') }
      : { ok: false, error: out.trim().slice(0, 300) }));
    setTimeout(() => { try { child.kill(); } catch {} finish({ ok: false, error: 'timeout' }); }, 20000);
  });
}

export function createIcon({ root, dataDir, platform = process.platform, applyShortcuts = runPowerShell }) {
  const iconsDir = join(dataDir, 'icons');

  async function set(body) {
    if (!isTheme(body?.theme)) throw new ToolError(L('Tema no válido', 'Invalid theme'));
    let file;
    if (body.restore) {
      file = join(root, 'bridgeai.ico');
    } else {
      const pngs = ICON_SIZES.map((s) => {
        const b64 = body.pngs?.[s];
        if (typeof b64 !== 'string' || b64.length > MAX_PNG * 2) throw new ToolError(L('Falta el PNG de ' + s + ' px', 'Missing the ' + s + ' px PNG'));
        const buf = Buffer.from(b64.replace(/^data:image\/png;base64,/, ''), 'base64');
        if (pngSize(buf) !== s) throw new ToolError(L('El PNG de ' + s + ' px no es válido', 'The ' + s + ' px PNG is not valid'));
        return buf;
      });
      await mkdir(iconsDir, { recursive: true });
      file = join(iconsDir, `bridgeai-${body.theme}.ico`);
      await writeFile(file, buildIco(pngs));
    }
    if (platform !== 'win32') return { updated: false, reason: L('Los accesos directos solo se actualizan en Windows.', 'Shortcuts are only updated on Windows.'), file };
    const r = await applyShortcuts(file);
    if (!r.ok) return { updated: false, reason: r.error || 'powershell', file };
    return { updated: r.shortcuts.length > 0, reason: r.shortcuts.length ? undefined : L('No hay accesos directos de BridgeAI.', 'No BridgeAI shortcuts found.'), file, shortcuts: r.shortcuts };
  }

  async function handle(req, readBody, send) {
    if (req.url === '/bridge/icon' && req.method === 'POST') {
      send(200, await set(await readBody(req, 1024 * 1024)));
      return true;
    }
    return undefined;
  }
  return { handle, set };
}
