// Habilidades (skills) y memoria de BridgeAI.
// - Habilidades incluidas: skills/<id>/SKILL.md (en el repositorio, solo lectura).
// - Habilidades propias: data/skills/<id>/SKILL.md (las crea el usuario).
// - Activadas/desactivadas: data/skills-state.json.
// - Memoria: data/memory.json.
import fs from 'node:fs/promises';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ToolError } from './tools.mjs';
import { L, getLang } from './lang.mjs';

const ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const MAX_NAME = 60;
const MAX_DESC = 300;
const MAX_INSTRUCTIONS = 30_000;
const MAX_MEMORY_ITEMS = 200;
const MAX_MEMORY_TEXT = 500;

// Lo que suele ser un secreto: claves de API, tokens, contraseñas…
const SECRET_RE = /\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[abpr]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,})|(contraseña|password|passwd|pwd|clave secreta|api[ _-]?key|token|pin|cvv|iban)\s*[:=]/i;

const oneLine = (s, max) => String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export function validId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

export function slugify(name) {
  return String(name || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 48).replace(/-+$/, '') || 'habilidad';
}

// Front matter sencillo: líneas "clave: valor" entre dos "---".
export function parseSkill(text) {
  const src = String(text || '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const meta = {};
  let body = src;
  const m = src.match(/^---\n([\s\S]*?)\n---\n?/);
  if (m) {
    for (const line of m[1].split('\n')) {
      const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
      if (!kv) continue;
      let v = kv[2].trim();
      if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
        try { v = JSON.parse(v); } catch { v = v.slice(1, -1); }
      } else if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1);
      meta[kv[1].toLowerCase()] = v;
    }
    body = src.slice(m[0].length);
  }
  return {
    name: oneLine(meta.name, MAX_NAME), description: oneLine(meta.description, MAX_DESC), instructions: body.trim(),
    nameEn: oneLine(meta.name_en, MAX_NAME), descriptionEn: oneLine(meta.description_en, MAX_DESC),
  };
}

function serializeSkill({ name, description, instructions }) {
  const q = (s) => JSON.stringify(s); // comillas dobles: admite ":" y "#"
  return `---\nname: ${q(name)}\ndescription: ${q(description)}\n---\n\n${instructions.trim()}\n`;
}

function writeAtomic(file, text) {
  const tmp = file + '.' + randomBytes(4).toString('hex') + '.tmp';
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}

export function createFeatures({ builtinDir, dataDir }) {
  const customDir = path.join(dataDir, 'skills');
  const stateFile = path.join(dataDir, 'skills-state.json');
  const memoryFile = path.join(dataDir, 'memory.json');
  mkdirSync(customDir, { recursive: true });

  // ---------- Habilidades ----------
  const skillState = { disabled: [], ...readJson(stateFile, {}) };
  if (!Array.isArray(skillState.disabled)) skillState.disabled = [];

  // Ruta del SKILL.md de una habilidad, comprobando que no se sale de su carpeta.
  function skillFile(base, id) {
    if (!validId(id)) throw new ToolError(L('Identificador de habilidad no válido.', 'Invalid skill identifier.'));
    const file = path.join(base, id, 'SKILL.md');
    if (path.relative(base, file) !== path.join(id, 'SKILL.md')) throw new ToolError(L('Identificador de habilidad no válido.', 'Invalid skill identifier.'));
    return file;
  }

  async function readDir(base, builtin) {
    let entries = [];
    try { entries = await fs.readdir(base, { withFileTypes: true }); } catch { return []; }
    const out = [];
    for (const e of entries) {
      if (!e.isDirectory() || !validId(e.name)) continue;
      try {
        const file = skillFile(base, e.name);
        const s = parseSkill(await fs.readFile(file, 'utf8'));
        let { name, description, instructions } = s;
        // Habilidades incluidas: nombre, descripción (name_en / description_en) e instrucciones (SKILL.en.md) en inglés.
        if (builtin && getLang() === 'en') {
          name = s.nameEn || name;
          description = s.descriptionEn || description;
          try { instructions = parseSkill(await fs.readFile(path.join(path.dirname(file), 'SKILL.en.md'), 'utf8')).instructions || instructions; } catch { /* sin versión en inglés */ }
        }
        out.push({ id: e.name, name: name || e.name, description, instructions, builtin });
      } catch { /* carpeta sin SKILL.md */ }
    }
    return out;
  }

  async function allSkills() {
    const builtin = await readDir(builtinDir, true);
    const ids = new Set(builtin.map((s) => s.id));
    const custom = (await readDir(customDir, false)).filter((s) => !ids.has(s.id));
    const list = [...builtin.sort((a, b) => a.name.localeCompare(b.name, getLang())), ...custom.sort((a, b) => a.name.localeCompare(b.name, getLang()))];
    return list.map((s) => ({ ...s, enabled: !skillState.disabled.includes(s.id) }));
  }

  async function listSkills() {
    return (await allSkills()).map(({ instructions, ...s }) => s);
  }

  async function getSkill(id) {
    if (!validId(id)) throw new ToolError(L('Identificador de habilidad no válido.', 'Invalid skill identifier.'));
    const s = (await allSkills()).find((x) => x.id === id);
    if (!s) throw new ToolError(L(`No existe la habilidad "${id}".`, `The skill "${id}" does not exist.`));
    return s;
  }

  function cleanSkill(input) {
    const name = oneLine(input?.name, MAX_NAME);
    const description = oneLine(input?.description, MAX_DESC);
    const instructions = String(input?.instructions ?? '').replace(/\r\n/g, '\n').trim();
    if (!name) throw new ToolError(L('Falta el nombre de la habilidad.', 'The skill name is missing.'));
    if (!description) throw new ToolError(L('Falta la descripción: el modelo la usa para decidir cuándo cargar la habilidad.', 'The description is missing: the model uses it to decide when to load the skill.'));
    if (!instructions) throw new ToolError(L('Faltan las instrucciones.', 'The instructions are missing.'));
    if (instructions.length > MAX_INSTRUCTIONS) throw new ToolError(L(`Las instrucciones no pueden pasar de ${MAX_INSTRUCTIONS} caracteres.`, `The instructions cannot exceed ${MAX_INSTRUCTIONS} characters.`));
    return { name, description, instructions };
  }

  async function createSkill(input) {
    const data = cleanSkill(input);
    const taken = new Set((await allSkills()).map((s) => s.id));
    const base = slugify(data.name);
    let id = base;
    for (let i = 2; taken.has(id); i++) id = base.slice(0, 44) + '-' + i;
    const file = skillFile(customDir, id);
    await fs.mkdir(path.dirname(file), { recursive: true });
    writeAtomic(file, serializeSkill(data));
    return getSkill(id);
  }

  async function updateSkill(id, input) {
    const s = await getSkill(id);
    if (s.builtin) throw new ToolError(L('Las habilidades incluidas no se pueden editar. Crea una propia a partir de ella.', 'Built-in skills cannot be edited. Create your own from it.'));
    writeAtomic(skillFile(customDir, id), serializeSkill(cleanSkill(input)));
    return getSkill(id);
  }

  async function deleteSkill(id) {
    const s = await getSkill(id);
    if (s.builtin) throw new ToolError(L('Las habilidades incluidas no se pueden borrar; puedes desactivarlas.', 'Built-in skills cannot be deleted; you can turn them off.'));
    const file = skillFile(customDir, id);
    await fs.rm(path.dirname(file), { recursive: true, force: true });
    setEnabled(id, true); // limpiar el estado
  }

  function setEnabled(id, enabled) {
    if (!validId(id)) throw new ToolError(L('Identificador de habilidad no válido.', 'Invalid skill identifier.'));
    skillState.disabled = skillState.disabled.filter((x) => x !== id);
    if (!enabled) skillState.disabled.push(id);
    writeAtomic(stateFile, JSON.stringify(skillState, null, 2));
  }

  // ---------- Memoria ----------
  const mem = { enabled: true, items: [], ...readJson(memoryFile, {}) };
  if (!Array.isArray(mem.items)) mem.items = [];
  const saveMem = () => writeAtomic(memoryFile, JSON.stringify(mem, null, 2));
  const memView = () => ({ enabled: mem.enabled, memories: mem.items.map((m) => ({ ...m })) });

  function addMemory(text) {
    if (!mem.enabled) throw new ToolError(L('La memoria está desactivada en Ajustes.', 'Memory is turned off in Settings.'));
    const t = oneLine(text, MAX_MEMORY_TEXT + 1);
    if (!t) throw new ToolError(L('Falta el texto del recuerdo.', 'The memory text is missing.'));
    if (t.length > MAX_MEMORY_TEXT) throw new ToolError(L(`Un recuerdo no puede pasar de ${MAX_MEMORY_TEXT} caracteres; resúmelo.`, `A memory cannot exceed ${MAX_MEMORY_TEXT} characters; summarize it.`));
    if (SECRET_RE.test(t)) throw new ToolError(L('Eso parece una contraseña, clave o dato secreto: no se guarda en la memoria.', 'That looks like a password, key or secret: it is not saved to memory.'));
    const dup = mem.items.find((m) => m.text.toLowerCase() === t.toLowerCase());
    if (dup) return { ...dup, duplicate: true };
    if (mem.items.length >= MAX_MEMORY_ITEMS) throw new ToolError(L(`La memoria está llena (${MAX_MEMORY_ITEMS} recuerdos). Borra alguno antes.`, `Memory is full (${MAX_MEMORY_ITEMS} memories). Delete some first.`));
    const item = { id: 'm' + randomBytes(3).toString('hex'), text: t, created: new Date().toISOString() };
    mem.items.push(item);
    saveMem();
    return item;
  }

  function removeMemory(id) {
    const i = mem.items.findIndex((m) => m.id === id);
    if (i === -1) throw new ToolError(L(`No hay ningún recuerdo con id "${id}".`, `There is no memory with id "${id}".`));
    const [gone] = mem.items.splice(i, 1);
    saveMem();
    return gone;
  }

  function clearMemory() { mem.items = []; saveMem(); }
  function setMemoryEnabled(on) { mem.enabled = !!on; saveMem(); }

  // ---------- Herramientas para el modelo (se ejecutan con /bridge/tool) ----------
  const tools = {
    use_skill: {
      mutating: false,
      async run(_store, args) {
        const raw = String(args?.id ?? args?.name ?? '').trim();
        const all = await allSkills();
        const s = all.find((x) => x.id === raw) || all.find((x) => x.name.toLowerCase() === raw.toLowerCase()) || all.find((x) => x.id === slugify(raw));
        if (!s) throw new ToolError(L(`No existe la habilidad "${raw}". Disponibles: ${all.filter((x) => x.enabled).map((x) => x.id).join(', ') || 'ninguna'}.`, `The skill "${raw}" does not exist. Available: ${all.filter((x) => x.enabled).map((x) => x.id).join(', ') || 'none'}.`));
        if (!s.enabled) throw new ToolError(L(`La habilidad "${s.id}" está desactivada.`, `The skill "${s.id}" is turned off.`));
        return { id: s.id, name: s.name, instructions: s.instructions };
      },
    },
    memory: {
      mutating: false,
      async run(_store, args) {
        const action = String(args?.action || 'view');
        if (!mem.enabled) throw new ToolError(L('La memoria está desactivada en Ajustes.', 'Memory is turned off in Settings.'));
        if (action === 'view') return { memories: mem.items.map(({ id, text }) => ({ id, text })) };
        if (action === 'add') {
          const item = addMemory(args?.content ?? args?.text);
          return { ok: true, action, ...(item.duplicate ? { note: L('Ya estaba guardado.', 'It was already saved.') } : {}), memory: { id: item.id, text: item.text } };
        }
        if (action === 'remove') {
          const gone = removeMemory(String(args?.id || '').trim());
          return { ok: true, action, removed: { id: gone.id, text: gone.text } };
        }
        throw new ToolError(L('Acción no válida: usa view, add o remove.', 'Invalid action: use view, add or remove.'));
      },
    },
  };

  return {
    tools,
    listSkills, getSkill, createSkill, updateSkill, deleteSkill, setEnabled,
    memView, addMemory, removeMemory, clearMemory, setMemoryEnabled,
  };
}

// Rutas /bridge/skills* y /bridge/memory*. Devuelve undefined si no es suya.
export async function handleFeatures(features, req, readBody, send) {
  const url = new URL(req.url, 'http://x').pathname;
  const m = req.method;
  if (url === '/bridge/skills') {
    if (m === 'GET') return send(200, { skills: await features.listSkills() });
    if (m === 'POST') return send(200, { skill: await features.createSkill(await readBody(req)) });
  }
  const sk = url.match(/^\/bridge\/skills\/([^/]+)(\/enabled)?$/);
  if (sk) {
    let id;
    try { id = decodeURIComponent(sk[1]); } catch { throw new ToolError(L('Identificador de habilidad no válido.', 'Invalid skill identifier.')); }
    if (!validId(id)) throw new ToolError(L('Identificador de habilidad no válido.', 'Invalid skill identifier.'));
    if (sk[2]) {
      if (m !== 'PUT') return undefined;
      const body = await readBody(req);
      await features.getSkill(id);
      features.setEnabled(id, body.enabled !== false);
      return send(200, { skills: await features.listSkills() });
    }
    if (m === 'GET') return send(200, { skill: await features.getSkill(id) });
    if (m === 'PUT') return send(200, { skill: await features.updateSkill(id, await readBody(req)) });
    if (m === 'DELETE') { await features.deleteSkill(id); return send(200, { ok: true }); }
  }
  if (url === '/bridge/memory') {
    if (m === 'GET') return send(200, features.memView());
    if (m === 'POST') { const b = await readBody(req); features.addMemory(b.text); return send(200, features.memView()); }
    if (m === 'PUT') { const b = await readBody(req); features.setMemoryEnabled(b.enabled !== false); return send(200, features.memView()); }
    if (m === 'DELETE') { features.clearMemory(); return send(200, features.memView()); }
  }
  const mm = url.match(/^\/bridge\/memory\/([A-Za-z0-9]{1,20})$/);
  if (mm && m === 'DELETE') { features.removeMemory(mm[1]); return send(200, features.memView()); }
  return undefined;
}
