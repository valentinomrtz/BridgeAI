// Prueba de interfaz con Playwright. NO forma parte de `npm test` (hace falta Playwright y un
// navegador): `npm run test:ui`. Arranca el FreeLLMAPI simulado y el servidor con las fuentes
// académicas grabadas, escribe una pregunta y comprueba que no hay errores de página y que
// aparece el resumen de referencias comprobadas.
//   PLAYWRIGHT_MODULE=<ruta a playwright>  si no se encuentra con `import('playwright')`
//   UI_SHOTS=<carpeta>                     guarda capturas
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.UI_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

async function loadPlaywright() {
  if (process.env.PLAYWRIGHT_MODULE) return createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE);
  try { return await import('playwright'); } catch { /* probar el global */ }
  try {
    const g = execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['root', '-g'], { encoding: 'utf8', shell: process.platform === 'win32' }).trim();
    return createRequire(import.meta.url)(join(g, 'playwright'));
  } catch {
    throw new Error('Playwright no está instalado: npm i -g playwright && npx playwright install chromium');
  }
}

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  s.on('error', reject);
});

async function waitFor(url, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* aún no */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('no responde: ' + url);
}

const children = [];
const spawnNode = (args, env) => {
  const c = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'inherit', 'inherit'] });
  children.push(c);
  return c;
};

let failed = false;
const fail = (msg) => { failed = true; console.error('FALLO: ' + msg); };

try {
  const { chromium } = await loadPlaywright();
  const fakePort = await freePort();
  const appPort = await freePort();
  spawnNode(['test/fixtures/fake-freellmapi.mjs'], { FAKE_LLM_PORT: String(fakePort) });
  spawnNode(['--import', './test/fixtures/stub-academic-fetch.mjs', 'server.mjs'], { FREECHAT_PORT: String(appPort), FREELLMAPI_URL: 'http://127.0.0.1:' + fakePort });
  const base = 'http://127.0.0.1:' + appPort;
  await waitFor(base + '/freechat-health');
  await waitFor('http://127.0.0.1:' + fakePort + '/api/auth/status');

  const browser = await chromium.launch();
  const errors = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    await ctx.addInitScript(() => {
      localStorage.setItem('bridgeai.token', 'demo');
      localStorage.setItem('bridgeai.theme', 'melocoton');
      localStorage.setItem('bridgeai.lang', 'es');
      localStorage.setItem('bridgeai.updateCheckedAt', String(Date.now()));
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
    await page.goto(base + '/');
    await page.waitForSelector('#input');

    await page.fill('#input', 'Busca una revisión sobre deep learning en visión artificial y resume la evidencia.');
    await page.click('#send');
    await page.waitForFunction(() => document.body.innerText.includes('Referencias'), null, { timeout: 30000 });
    // Comprobación automática de las referencias (contra las respuestas grabadas).
    try {
      await page.waitForFunction(() => document.body.innerText.includes('Referencias comprobadas'), null, { timeout: 45000 });
    } catch {
      fail('no apareció el resumen «Referencias comprobadas»');
    }
    if (SHOTS) await page.screenshot({ path: join(SHOTS, '01-chat.png') });

    const katex = await page.locator('.katex').count();
    if (!katex) fail('no se renderizó ninguna fórmula KaTeX');

    await page.click('#open-settings');
    await page.waitForSelector('#report-btn', { timeout: 5000 }).catch(() => fail('falta el botón «Avisar de un fallo»'));
    if (SHOTS) await page.screenshot({ path: join(SHOTS, '02-ajustes.png') });
  } finally {
    await browser.close();
  }
  if (errors.length) fail('errores en la página:\n  ' + errors.join('\n  '));
} catch (err) {
  fail(err.stack || String(err));
} finally {
  for (const c of children) c.kill();
}
console.log(failed ? 'UI: FALLO' : 'UI: OK');
process.exit(failed ? 1 : 0);
