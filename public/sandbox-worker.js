// Sandbox de la herramienta run_javascript (análisis). Se ejecuta en un Web
// Worker nuevo para cada llamada: sin DOM, sin red (además de estos bloqueos,
// el servidor lo sirve con una CSP que prohíbe cualquier conexión) y con un
// límite de tiempo que aplica la ventana principal (terminate()).
'use strict';
(function () {
  const post = self.postMessage.bind(self);
  const MAX_OUT = 20000;

  // ---------- Cortar la red y la carga de código externo ----------
  const blocked = (what) => function () { throw new Error(what + ' no está disponible en el entorno de ejecución (sin red).'); };
  const NET = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'importScripts', 'Worker', 'SharedWorker', 'BroadcastChannel', 'RTCPeerConnection'];
  const STORAGE = ['indexedDB', 'caches'];
  // Los métodos como fetch viven en el prototipo del ámbito global: hay que
  // taparlos en toda la cadena, no solo en self.
  for (let o = self; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    for (const k of NET) {
      if (Object.prototype.hasOwnProperty.call(o, k)) {
        try { Object.defineProperty(o, k, { value: blocked(k), writable: false, configurable: false }); } catch { /* ignorar */ }
      }
    }
    for (const k of STORAGE) {
      if (Object.prototype.hasOwnProperty.call(o, k)) {
        try { Object.defineProperty(o, k, { get: blocked(k), configurable: false }); } catch { /* ignorar */ }
      }
    }
  }
  for (const k of NET) {
    try { Object.defineProperty(self, k, { value: blocked(k), writable: false, configurable: false }); } catch { /* ignorar */ }
  }
  try { if (self.navigator && 'sendBeacon' in self.navigator) Object.defineProperty(self.navigator, 'sendBeacon', { value: blocked('sendBeacon') }); } catch { /* ignorar */ }

  // ---------- Formato de valores (parecido a la consola) ----------
  function fmt(v, depth = 0, seen = new WeakSet()) {
    if (typeof v === 'string') return depth ? JSON.stringify(v) : v;
    if (v === undefined) return 'undefined';
    if (v === null || typeof v === 'number' || typeof v === 'boolean') return Object.is(v, -0) ? '-0' : String(v);
    if (typeof v === 'bigint') return v + 'n';
    if (typeof v === 'symbol') return v.toString();
    if (typeof v === 'function') return '[Function ' + (v.name || 'anónima') + ']';
    if (v instanceof Error) return (v.name || 'Error') + ': ' + v.message;
    if (v instanceof Date) return isNaN(v) ? 'Invalid Date' : v.toISOString();
    if (v instanceof RegExp) return String(v);
    if (seen.has(v)) return '[Circular]';
    if (depth > 4) return Array.isArray(v) ? '[Array]' : '[Object]';
    seen.add(v);
    try {
      const inner = (x) => fmt(x, depth + 1, seen);
      if (Array.isArray(v) || ArrayBuffer.isView(v)) {
        const arr = Array.from(v);
        const items = arr.slice(0, 200).map(inner);
        if (arr.length > 200) items.push(`… ${arr.length - 200} más`);
        return '[' + items.join(', ') + ']';
      }
      if (v instanceof Map) return 'Map(' + v.size + ') {' + [...v].slice(0, 100).map(([k, x]) => inner(k) + ' => ' + inner(x)).join(', ') + '}';
      if (v instanceof Set) return 'Set(' + v.size + ') {' + [...v].slice(0, 100).map(inner).join(', ') + '}';
      const keys = Object.keys(v);
      const body = keys.slice(0, 100).map((k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)) + ': ' + inner(v[k]));
      if (keys.length > 100) body.push(`… ${keys.length - 100} más`);
      const name = v.constructor && v.constructor !== Object && v.constructor.name ? v.constructor.name + ' ' : '';
      return name + '{' + body.join(', ') + '}';
    } finally {
      seen.delete(v);
    }
  }

  let out = '';
  let cut = false;
  function write(prefix, args) {
    if (cut) return;
    const line = (prefix ? prefix + ' ' : '') + args.map((a) => fmt(a)).join(' ') + '\n';
    if (out.length + line.length > MAX_OUT) { out += line.slice(0, MAX_OUT - out.length); cut = true; return; }
    out += line;
  }
  const timers = new Map();
  const counts = new Map();
  const fakeConsole = {
    log: (...a) => write('', a),
    info: (...a) => write('', a),
    debug: (...a) => write('', a),
    warn: (...a) => write('[aviso]', a),
    error: (...a) => write('[error]', a),
    table: (data) => {
      try {
        const rows = Array.isArray(data) ? data : Object.entries(data || {}).map(([k, v]) => ({ '(índice)': k, ...(v && typeof v === 'object' ? v : { valor: v }) }));
        const cols = [...new Set(rows.flatMap((r) => (r && typeof r === 'object' ? Object.keys(r) : ['valor'])))];
        write('', [cols.join('\t')]);
        for (const r of rows) write('', [cols.map((c) => fmt(r && typeof r === 'object' ? r[c] : r, 1)).join('\t')]);
      } catch { write('', [data]); }
    },
    dir: (...a) => write('', a),
    assert: (cond, ...a) => { if (!cond) write('[error] Assertion failed:', a); },
    count: (l = 'default') => { counts.set(l, (counts.get(l) || 0) + 1); write('', [l + ': ' + counts.get(l)]); },
    time: (l = 'default') => timers.set(l, performance.now()),
    timeEnd: (l = 'default') => { if (timers.has(l)) { write('', [l + ': ' + (performance.now() - timers.get(l)).toFixed(1) + ' ms']); timers.delete(l); } },
  };
  self.console = fakeConsole;

  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

  self.onmessage = async (e) => {
    const code = String(e.data && e.data.code || '');
    const started = performance.now();
    let fn;
    // Si el código es una sola expresión, se devuelve su valor.
    try { fn = new AsyncFunction('console', '"use strict";\nreturn (\n' + code + '\n);'); }
    catch {
      try { fn = new AsyncFunction('console', code); }
      catch (err) {
        post({ ok: false, error: 'Error de sintaxis: ' + err.message, output: '', ms: 0 });
        return;
      }
    }
    try {
      const value = await fn(fakeConsole);
      post({ ok: true, output: out + (cut ? '\n…(salida recortada)' : ''), result: value === undefined ? undefined : fmt(value, 0).slice(0, MAX_OUT), ms: Math.round(performance.now() - started) });
    } catch (err) {
      const msg = err instanceof Error ? (err.name || 'Error') + ': ' + err.message : 'Excepción: ' + fmt(err);
      post({ ok: false, error: msg, output: out + (cut ? '\n…(salida recortada)' : ''), ms: Math.round(performance.now() - started) });
    }
  };
})();
