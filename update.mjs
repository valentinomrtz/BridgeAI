// Actualizaciones desde GitHub: comprobar si hay una versión nueva, instalarla y reiniciar.
//
// Dos modos, según cómo se instaló BridgeAI:
//   git  (hay carpeta .git): git fetch + git merge --ff-only de la rama actual.
//   zip  (descarga sin git): baja el ZIP del commit nuevo desde GitHub y sustituye los
//        archivos del programa. Nunca toca data/, logs/, node_modules/ ni .git/.
//
// Rutas (las sirve server.mjs dentro de /bridge, con la misma autorización):
//   GET  /bridge/update         estado y si hay versión nueva
//   POST /bridge/update         instala la versión nueva y reinicia el servidor
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, openSync, mkdirSync } from 'node:fs';
import { readFile, writeFile, rm, mkdir, readdir, copyFile, lstat, unlink } from 'node:fs/promises';
import { join, dirname, relative, resolve, sep } from 'node:path';
import { L } from './lang.mjs';

const REPO = process.env.BRIDGEAI_REPO || 'valentinomrtz/BridgeAI';
const ZIP_BRANCH = process.env.BRIDGEAI_BRANCH || 'main';
const SKIP = new Set(['data', 'logs', 'node_modules', '.git']);
const UA = 'BridgeAI-updater';

class UpdateError extends Error {}

function run(cmd, args, cwd, timeout = 120_000) {
  return new Promise((ok, fail) => {
    execFile(cmd, args, { cwd, timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024, shell: process.platform === 'win32' && /\.cmd$/i.test(cmd) },
      (err, stdout, stderr) => (err ? fail(Object.assign(err, { stderr: String(stderr || '') })) : ok(String(stdout).trim())));
  });
}

async function gh(path) {
  const res = await fetch('https://api.github.com/repos/' + REPO + path, {
    headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 403 || res.status === 429) throw new UpdateError(L('GitHub limita las consultas sin cuenta. Prueba dentro de un rato.', 'GitHub is rate-limiting anonymous requests. Try again later.'));
  if (!res.ok) { const e = new UpdateError('GitHub ' + res.status); e.status = res.status; throw e; }
  return res.json();
}

const firstLine = (s) => String(s || '').split('\n')[0].trim();
const hashFile = async (f) => { try { return createHash('sha256').update(await readFile(f)).digest('hex'); } catch { return ''; } };

export function createUpdater({ root, dataDir, logDir }) {
  const versionFile = join(dataDir, 'version.json');
  let busy = false;
  let gitOk = null;

  async function mode() {
    if (!existsSync(join(root, '.git'))) return 'zip';
    if (gitOk === null) gitOk = await run('git', ['--version'], root).then(() => true, () => false);
    return gitOk ? 'git' : 'zip';
  }

  async function readVersion() {
    try { return JSON.parse((await readFile(versionFile, 'utf8')).replace(/^\uFEFF/, '')); } catch { return null; }
  }

  // ---------- Comprobar ----------
  async function checkGit() {
    const git = (...a) => run('git', a, root);
    const branch = await git('rev-parse', '--abbrev-ref', 'HEAD');
    if (branch === 'HEAD') throw new UpdateError(L('El repositorio no está en ninguna rama (HEAD separado).', 'The repository is not on a branch (detached HEAD).'));
    const local = await git('rev-parse', 'HEAD');
    const localDate = await git('log', '-1', '--format=%cI');
    try {
      await run('git', ['fetch', '--quiet', 'origin', branch], root, 60_000);
    } catch (err) {
      throw new UpdateError(L('No se pudo consultar GitHub con git: ', 'Could not reach GitHub with git: ') + firstLine(err.stderr || err.message));
    }
    const remote = await git('rev-parse', 'FETCH_HEAD');
    const behind = Number(await git('rev-list', '--count', 'HEAD..FETCH_HEAD'));
    const ahead = Number(await git('rev-list', '--count', 'FETCH_HEAD..HEAD'));
    const log = behind ? await git('log', '--format=%h%x09%cI%x09%s', '-n', '30', 'HEAD..FETCH_HEAD') : '';
    const changes = log ? log.split('\n').map((l) => { const [sha, date, ...m] = l.split('\t'); return { sha, date, message: m.join('\t') }; }) : [];
    // Archivos que cambian solos (npm reescribe package-lock.json; en Windows, los saltos de línea)
    // no cuentan como cambios del usuario: se restauran antes de actualizar.
    const dirty = await userChanges(git);
    let blocked = null;
    let canForce = false;
    if (behind && ahead) blocked = L('Tienes commits locales que no están en GitHub; actualiza a mano con git.', 'You have local commits that are not on GitHub; update manually with git.');
    else if (behind && dirty.length) {
      blocked = L('Hay archivos del programa modificados a mano: ', 'Some program files were edited by hand: ') + dirty.slice(0, 5).join(', ') + (dirty.length > 5 ? '…' : '');
      canForce = true;
    }
    return { mode: 'git', branch, current: { sha: local, date: localDate }, latest: { sha: remote }, available: behind > 0, behind, changes, blocked, canForce, dirty };
  }

  async function checkZip() {
    const head = await gh('/commits/' + encodeURIComponent(ZIP_BRANCH));
    const latest = { sha: head.sha, date: head.commit?.committer?.date, message: firstLine(head.commit?.message) };
    const ver = await readVersion();
    const current = ver?.sha ? { sha: ver.sha, date: ver.date } : null;
    if (current?.sha === latest.sha) return { mode: 'zip', branch: ZIP_BRANCH, current, latest, available: false, behind: 0, changes: [] };
    let changes = [{ sha: latest.sha.slice(0, 7), date: latest.date, message: latest.message }];
    let behind = null;
    if (current) {
      try {
        const cmp = await gh('/compare/' + current.sha + '...' + latest.sha);
        if (cmp.status === 'behind' || cmp.status === 'identical') return { mode: 'zip', branch: ZIP_BRANCH, current, latest, available: false, behind: 0, changes: [] };
        behind = cmp.ahead_by;
        changes = (cmp.commits || []).slice(-30).reverse().map((c) => ({ sha: c.sha.slice(0, 7), date: c.commit?.committer?.date, message: firstLine(c.commit?.message) }));
      } catch { /* el commit local ya no existe en GitHub: se ofrece la última versión */ }
    }
    return { mode: 'zip', branch: ZIP_BRANCH, current, latest, available: true, behind, changes, blocked: null };
  }

  async function check() {
    try {
      return (await mode()) === 'git' ? await checkGit() : await checkZip();
    } catch (err) {
      if (err instanceof UpdateError) throw err;
      throw new UpdateError(L('No se pudo comprobar si hay actualizaciones: ', 'Could not check for updates: ') + (err.message || String(err)));
    }
  }

  // ---------- Instalar ----------
  async function walk(dir, base = dir, out = []) {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) await walk(p, base, out);
      else if (e.isFile()) out.push(relative(base, p));
    }
    return out;
  }

  async function applyZip(info) {
    const sha = info.latest.sha;
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new UpdateError('sha');
    const work = join(dataDir, 'update');
    await rm(work, { recursive: true, force: true });
    await mkdir(join(work, 'x'), { recursive: true });
    const zipPath = join(work, 'bridgeai.zip');

    const res = await fetch('https://codeload.github.com/' + REPO + '/zip/' + sha, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new UpdateError(L('No se pudo descargar la actualización (', 'Could not download the update (') + res.status + ')');
    await writeFile(zipPath, Buffer.from(await res.arrayBuffer()));

    // Windows 10+ trae tar (bsdtar), que abre ZIP; en otros sistemas, unzip.
    try {
      if (process.platform === 'win32') await run('tar', ['-xf', zipPath, '-C', join(work, 'x')], work);
      else await run('unzip', ['-q', zipPath, '-d', join(work, 'x')], work);
    } catch (err) {
      throw new UpdateError(L('No se pudo descomprimir la actualización: ', 'Could not unpack the update: ') + firstLine(err.stderr || err.message));
    }
    const tops = await readdir(join(work, 'x'));
    if (tops.length !== 1) throw new UpdateError(L('El ZIP descargado no tiene el formato esperado.', 'The downloaded ZIP has an unexpected layout.'));
    const src = join(work, 'x', tops[0]);
    if (!existsSync(join(src, 'server.mjs'))) throw new UpdateError(L('El ZIP descargado no parece BridgeAI.', 'The downloaded ZIP does not look like BridgeAI.'));

    const files = (await walk(src)).filter((f) => !SKIP.has(f.split(sep)[0]));
    const rootAbs = resolve(root);
    for (const f of files) {
      const dest = resolve(rootAbs, f);
      if (!dest.startsWith(rootAbs + sep)) continue; // nunca fuera de la carpeta del programa
      await mkdir(dirname(dest), { recursive: true });
      await copyFile(join(src, f), dest);
    }
    // Archivos que la versión anterior instaló y la nueva ya no trae.
    const prev = (await readVersion())?.files || [];
    const keep = new Set(files.map((f) => f.split(sep).join('/')));
    for (const f of prev) {
      if (keep.has(f) || SKIP.has(f.split('/')[0])) continue;
      const p = resolve(rootAbs, f);
      if (p.startsWith(rootAbs + sep)) await unlink(p).catch(() => {});
    }
    await writeFile(versionFile, JSON.stringify({ sha, date: info.latest.date, files: [...keep] }, null, 2));
    await rm(work, { recursive: true, force: true });
  }

  const GENERATED = new Set(['package-lock.json']);
  async function changedFiles(git) {
    return (await git('-c', 'core.quotepath=false', 'diff', '--name-only', 'HEAD')).split('\n').map((l) => l.trim()).filter(Boolean);
  }
  // Cambios reales del usuario: ni archivos generados ni diferencias solo de saltos de línea o espacios.
  async function userChanges(git) {
    const out = [];
    for (const f of await changedFiles(git)) {
      if (GENERATED.has(f)) continue;
      const diff = await git('diff', '--ignore-all-space', '--ignore-cr-at-eol', '--numstat', '--', f).catch(() => 'x');
      if (diff.trim()) out.push(f);
    }
    return out;
  }

  async function applyGit(force) {
    const git = (...a) => run('git', a, root);
    try {
      const all = await changedFiles(git);
      const mine = await userChanges(git);
      if (mine.length) {
        if (!force) throw new UpdateError(L('Hay archivos del programa modificados a mano: ', 'Some program files were edited by hand: ') + mine.slice(0, 5).join(', '));
        // Se guardan aparte (recuperables con «git stash pop»), nunca se borran.
        await git('stash', 'push', '-m', 'BridgeAI: cambios guardados antes de actualizar ' + new Date().toISOString(), '--', ...mine);
      }
      const auto = all.filter((f) => !mine.includes(f));
      if (auto.length) await git('checkout', '--', ...auto);
    } catch (err) {
      if (err instanceof UpdateError) throw err;
      throw new UpdateError(L('git no pudo preparar la actualización: ', 'git could not prepare the update: ') + firstLine(err.stderr || err.message));
    }
    try {
      await run('git', ['merge', '--ff-only', '--quiet', 'FETCH_HEAD'], root);
    } catch (err) {
      throw new UpdateError(L('git no pudo actualizar: ', 'git could not update: ') + firstLine(err.stderr || err.message));
    }
  }

  async function npmInstall() {
    const npm = join(dirname(process.execPath), process.platform === 'win32' ? 'npm.cmd' : 'npm');
    try {
      await run(existsSync(npm) ? npm : 'npm', ['install', '--omit=dev', '--no-fund', '--no-audit'], root, 300_000);
    } catch (err) {
      throw new UpdateError(L('Se actualizó, pero falló la instalación de dependencias: ', 'Updated, but installing dependencies failed: ') + firstLine(err.stderr || err.message));
    }
  }

  async function apply(force = false) {
    if (busy) throw new UpdateError(L('Ya se está actualizando.', 'An update is already running.'));
    busy = true;
    try {
      const info = await check();
      if (!info.available) return { updated: false, info };
      if (info.blocked && !(force && info.canForce)) throw new UpdateError(info.blocked);
      const before = await hashFile(join(root, 'package-lock.json')) + await hashFile(join(root, 'package.json'));
      if (info.mode === 'git') await applyGit(force); else await applyZip(info);
      const after = await hashFile(join(root, 'package-lock.json')) + await hashFile(join(root, 'package.json'));
      if (before !== after) await npmInstall();
      return { updated: true, restarting: true, info };
    } finally {
      busy = false;
    }
  }

  // Arranca un servidor nuevo con el código actualizado y cierra este.
  function restart(server) {
    mkdirSync(logDir, { recursive: true });
    const out = openSync(join(logDir, 'bridgeai.log'), 'a');
    const err = openSync(join(logDir, 'bridgeai.err.log'), 'a');
    const child = spawn(process.execPath, [join(root, 'server.mjs')], {
      cwd: root, detached: true, windowsHide: true, stdio: ['ignore', out, err], env: process.env,
    });
    child.unref();
    server.close();
    server.closeAllConnections?.();
    setTimeout(() => process.exit(0), 300).unref();
  }

  // Devuelve true si ha atendido la petición.
  async function handle(req, send, server) {
    const path = req.url.split('?')[0];
    if (path !== '/bridge/update') return false;
    try {
      if (req.method === 'GET') return send(200, await check());
      if (req.method === 'POST') {
        const result = await apply(/[?&]force=1\b/.test(req.url));
        send(200, result);
        if (result.restarting) setTimeout(() => restart(server), 200);
        return true;
      }
      return send(405, { error: 'Method not allowed' });
    } catch (err) {
      return send(400, { error: err instanceof UpdateError ? err.message : 'Error: ' + (err.message || String(err)) });
    }
  }

  return { check, apply, handle };
}
