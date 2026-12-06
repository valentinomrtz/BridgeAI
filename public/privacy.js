// Datos sensibles y confidencialidad (fase 3).
//   - Tabla informativa de lo que cada proveedor hace con los datos (Ajustes).
//   - Modo confidencial por chat: solo modelos de confianza, sin internet ni
//     memoria y con confirmación antes de enviar archivos adjuntos.
//   - Aviso de revisión por pares (ICMJE) si el texto parece un manuscrito en revisión.
//   - Detector de datos personales (DNI/NIE, email, teléfono, IBAN, NHC, nombres
//     con tratamiento) con opción de seudonimizar antes de enviar.
// app.js llama a beforeSend(), isConfidential(), modelError(), blockTool(),
// checkRoute(), modelBlocked(), onChat() y onSettingsOpen(). El detector (scan,
// pseudonymize, looksLikeManuscript) no usa el DOM y se puede probar con node.
(function () {
  'use strict';

  // =====================================================================
  // Detector (sin DOM)
  // =====================================================================
  const DNI_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE';
  function dniOk(num, letter) { return DNI_LETTERS[Number(num) % 23] === letter.toUpperCase(); }
  function nieOk(prefix, num, letter) { return dniOk('XYZ'.indexOf(prefix.toUpperCase()) + num, letter); }

  // Longitud del IBAN por país (los más habituales; el resto: 15-34 y mod 97).
  const IBAN_LEN = { ES: 24, PT: 25, FR: 27, DE: 22, IT: 27, GB: 22, IE: 22, NL: 18, BE: 16, LU: 20, AT: 20, CH: 21, AD: 24, MC: 27, SE: 24, DK: 18, FI: 18, NO: 15, PL: 28, CZ: 24, GR: 27, RO: 24, HU: 28, MX: 0 };
  function ibanOk(compact) {
    if (compact.length < 15 || compact.length > 34) return false;
    const re = compact.slice(4) + compact.slice(0, 4);
    let rem = 0;
    for (const ch of re) {
      const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
      for (const d of v) rem = (rem * 10 + Number(d)) % 97;
    }
    return rem === 1;
  }

  const RX = {
    email: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}\b/g,
    dni: /(?<![\w.-])(\d{2}\.?\d{3}\.?\d{3})[ -]?([A-Za-z])(?![\w])/g,
    nie: /(?<![\w-])([XYZxyz])[ -]?(\d{7})[ -]?([A-Za-z])(?![\w])/g,
    iban: /(?<![A-Za-z0-9])([A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){2,7}(?:[ -]?[A-Z0-9]{1,4})?)(?![A-Za-z0-9])/g,
    // España: +34 / 0034 opcional y 9 cifras que empiezan por 6, 7, 8 o 9.
    phoneEs: /(?<![\w+.,/-])(?:(?:\+|00)34[ .-]?)?([6789]\d{2}(?:[ .-]?\d{3}[ .-]?\d{3}|[ .-]?\d{2}[ .-]?\d{2}[ .-]?\d{2})|[89]\d[ -]\d{3}[ -]\d{2}[ -]\d{2})(?![\w.,/-]?\d)/g,
    // Internacional: + o 00, prefijo de país y 7-14 cifras más (con espacios, guiones o paréntesis).
    phoneIntl: /(?<![\w+])(?:\+|00)[1-9]\d{0,2}(?:[ .-]?\(?\d{1,5}\)?){2,6}(?![\w.,]?\d)/g,
    // Número de historia clínica: solo junto a su etiqueta (no hay formato universal).
    nhc: /\b(?:NHC|N\.?\s?H\.?\s?C\.?|MRN|n(?:[ºo°.]|úm\.?|umero|úmero)?\s*(?:de\s+)?(?:historia(?:\s+cl[ií]nica)?|HC)|historia\s+cl[ií]nica(?:\s+n(?:[ºo°.]|úm\.?|úmero)?)?|medical\s+record(?:\s+(?:number|no\.?|#))?|patient\s+ID|ID\s+(?:del\s+)?paciente|CIP|SIP)\s*[:#º°.-]?\s*([A-Z]{0,4}[-/]?\d{4,12})\b/gi,
    // Nombres con tratamiento o rótulo: «paciente Juan Pérez», «Sra. García», «Nombre: Ana López».
    person: /\b(?:paciente|patient|Paciente\s*:|Patient\s*:|Sr\.|Sra\.|Srta\.|Don|Doña|Dña\.|Mr\.|Mrs\.|Ms\.|Miss|[Nn]ombre(?:\s+y\s+apellidos)?\s*:|[Nn]ame\s*:|[Aa]pellidos\s*:)\s*((?:[A-ZÁÉÍÓÚÑÜ][a-záéíóúñü'’-]+)(?:[ \t]+(?:de[ \t]+(?:la[ \t]+|los[ \t]+)?|del[ \t]+|y[ \t]+)?[A-ZÁÉÍÓÚÑÜ][a-záéíóúñü'’-]+){0,3})/g,
  };
  // Palabras con mayúscula que siguen a «paciente»/«patient» y no son nombres.
  const NOT_NAMES = new Set(['Con', 'Que', 'With', 'The', 'And', 'Who', 'Was', 'Is', 'De', 'En', 'El', 'La', 'Los', 'Las', 'Un', 'Una', 'Data', 'Datos', 'Safety', 'Care', 'Outcomes', 'Reported', 'Zero', 'Cero', 'Information', 'Informacion', 'Información', 'Consent', 'Consentimiento']);

  // Una cifra seguida de una unidad no es un teléfono («612 345 678 euros»).
  const UNIT_AFTER = /^\s*(?:€|\$|%|euros?\b|EUR\b|USD\b|d[oó]lares\b|dollars\b|habitantes\b|personas\b|people\b|inhabitants\b|km|kg|toneladas\b|tons?\b|a[nñ]os\b|years\b|m²|m2\b)/i;

  const TYPES = ['person', 'email', 'phone', 'dni', 'nie', 'iban', 'nhc'];
  const PRIORITY = { iban: 1, email: 2, nhc: 3, dni: 4, nie: 4, phone: 5, person: 6 };

  // Devuelve [{ type, value, start, end }] sin solapamientos, en orden de aparición.
  function scan(text) {
    text = String(text || '');
    if (text.length > 400000) text = text.slice(0, 400000);
    const out = [];
    const add = (type, value, start) => { if (value) out.push({ type, value, start, end: start + value.length }); };
    let m;
    for (const re of Object.values(RX)) re.lastIndex = 0;

    while ((m = RX.email.exec(text))) add('email', m[0], m.index);
    while ((m = RX.dni.exec(text))) {
      const num = m[1].replace(/\./g, '');
      if (dniOk(num, m[2])) add('dni', m[0], m.index);
    }
    while ((m = RX.nie.exec(text))) if (nieOk(m[1], m[2], m[3])) add('nie', m[0], m.index);
    while ((m = RX.iban.exec(text))) {
      const compact = m[1].replace(/[ -]/g, '');
      const need = IBAN_LEN[compact.slice(0, 2)];
      // Se recorta al largo del país (por si el patrón se comió un bloque de más).
      const cand = need ? compact.slice(0, need) : compact;
      if ((!need || cand.length === need) && ibanOk(cand)) {
        // Volver a la forma original con separadores hasta cubrir `cand`.
        let n = 0, j = 0;
        const raw = m[1];
        while (j < raw.length && n < cand.length) { if (!/[ -]/.test(raw[j])) n++; j++; }
        add('iban', raw.slice(0, j), m.index + m[0].indexOf(raw));
      }
    }
    while ((m = RX.phoneEs.exec(text))) {
      const digits = m[0].replace(/\D/g, '');
      const local = digits.slice(-9);
      const prefixed = /^(?:\+|00)34/.test(m[0]);
      const grouped = /[ -]/.test(m[1]);
      // «612.345.678» suele ser una cifra con separador de miles: sin prefijo no cuenta.
      if (!prefixed && m[1].includes('.')) continue;
      // Un número suelto de 9 cifras solo cuenta si es móvil (6/7); los fijos piden prefijo o separadores.
      if (!(prefixed || grouped || /^[67]/.test(local))) continue;
      if (/^(\d)\1+$/.test(local) || /0{5,}$/.test(local)) continue; // 666666666, 700 000 000…
      if (!prefixed && UNIT_AFTER.test(text.slice(m.index + m[0].length, m.index + m[0].length + 14))) continue;
      add('phone', m[0], m.index);
    }
    while ((m = RX.phoneIntl.exec(text))) {
      const digits = m[0].replace(/\D/g, '');
      if (digits.length >= 9 && digits.length <= 15) add('phone', m[0].trim(), m.index);
    }
    while ((m = RX.nhc.exec(text))) {
      const id = m[1];
      add('nhc', id, m.index + m[0].lastIndexOf(id));
    }
    while ((m = RX.person.exec(text))) {
      let name = m[1];
      const words = name.split(/\s+/);
      if (NOT_NAMES.has(words[0])) continue;
      // «paciente X» con una sola palabra en mayúscula al inicio de frase es poco fiable: se exige
      // tratamiento (Sr., Mrs.…), rótulo (Nombre:) o al menos dos palabras.
      const strong = /^(?:Sr|Sra|Srta|Don|Doña|Dña|Mr|Mrs|Ms|Miss|[Nn]ombre|[Nn]ame|[Aa]pellidos|Paciente\s*:|Patient\s*:)/.test(m[0]);
      if (!strong && words.filter((w) => /^[A-ZÁÉÍÓÚÑÜ]/.test(w)).length < 2) continue;
      add('person', name, m.index + m[0].lastIndexOf(name));
    }

    // Quitar solapamientos: gana el de mayor prioridad y, a igualdad, el más largo.
    out.sort((a, b) => PRIORITY[a.type] - PRIORITY[b.type] || (b.end - b.start) - (a.end - a.start) || a.start - b.start);
    const kept = [];
    for (const f of out) if (!kept.some((k) => f.start < k.end && k.start < f.end)) kept.push(f);
    return kept.sort((a, b) => a.start - b.start);
  }

  // Normaliza para que el mismo dato escrito distinto reciba el mismo seudónimo.
  function norm(type, v) {
    if (type === 'email') return v.toLowerCase();
    if (type === 'person') return v.toLowerCase().replace(/\s+/g, ' ');
    return v.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^(?:00|\+)?34(?=[6789]\d{8}$)/, '');
  }

  const TOKEN = {
    es: { person: 'PERSONA', email: 'EMAIL', phone: 'TELEFONO', dni: 'DNI', nie: 'NIE', iban: 'IBAN', nhc: 'NHC' },
    en: { person: 'PERSON', email: 'EMAIL', phone: 'PHONE', dni: 'DNI', nie: 'NIE', iban: 'IBAN', nhc: 'MRN' },
  };

  // map: { byKey: { 'email:x@y.z': '[EMAIL_1]' }, count: { email: 1 } } (se reutiliza en todo el chat).
  function pseudonymize(text, findings, map, lang) {
    map = map || { byKey: {}, count: {} };
    const names = TOKEN[lang] || TOKEN.es;
    let res = '';
    let pos = 0;
    for (const f of [...findings].sort((a, b) => a.start - b.start)) {
      const key = f.type + ':' + norm(f.type, f.value);
      if (!map.byKey[key]) {
        map.count[f.type] = (map.count[f.type] || 0) + 1;
        map.byKey[key] = '[' + names[f.type] + '_' + map.count[f.type] + ']';
      }
      res += text.slice(pos, f.start) + map.byKey[key];
      pos = f.end;
    }
    return { text: res + text.slice(pos), map };
  }

  // ---------- Manuscrito en revisión ----------
  const MS_STRONG = [
    /\bmanuscript\s+(?:id|number|no\.?|#)\s*[:#]?/i,
    /\bmanuscrito\s+(?:id|n[º°o.]|núm\.?|número)\s*[:#]?/i,
    /\bsubmission\s+(?:id|number)\b/i,
    /\bScholarOne\b/i,
    /\bManuscript\s+Central\b/i,
    /\bEditorial\s+Manager\b/i,
    /\beJournalPress\b/i,
    /\bEditorial\s+Express\b/i,
    /\bOpen\s+Journal\s+Systems\b/i,
    /\bfor\s+(?:peer[- ])?review\s+only\b/i,
    /\bconfidential[^.\n]{0,40}\b(?:review|manuscript|referee)/i,
    /\bconfidencial[^.\n]{0,40}\b(?:revisi[oó]n|manuscrito|evaluaci[oó]n)/i,
    /\b(?:reviewer|referee)\s+(?:#?\d|invitation|report|comments\s+to\s+(?:the\s+)?author)/i,
    /\binvitaci[oó]n\s+(?:para|a)\s+revisar\b/i,
  ];
  const MS_WEAK = [
    /\bconfidential\b/i, /\bconfidencial\b/i,
    /\bunder\s+(?:peer[- ])?review\b/i, /\ben\s+revisi[oó]n\b/i,
    /\bdo\s+not\s+(?:distribute|circulate|cite|copy|share)\b/i, /\bno\s+(?:distribuir|difundir|citar|circular)\b/i,
    /\breviewers?\b/i, /\brevisor(?:es|a)?\b/i, /\breferee\b/i,
    /\bmanuscript\b/i, /\bmanuscrito\b/i,
    /\babstract\b[\s\S]{0,4000}\b(?:introduction|methods)\b/i, /\bresumen\b[\s\S]{0,4000}\b(?:introducci[oó]n|m[eé]todos)\b/i,
    /\blines?\s+\d{2,4}\b/i, /\bl[ií]neas?\s+\d{2,4}\b/i,
  ];
  // Devuelve { hit, signals[] }. Un mensaje corto que solo menciona «reviewer» o «manuscript»
  // (p. ej. «cómo respondo a los revisores») no salta: hace falta texto largo o una señal fuerte.
  function looksLikeManuscript(text) {
    text = String(text || '');
    if (text.length < 200) return { hit: false, signals: [] };
    const sample = text.length > 200000 ? text.slice(0, 100000) + text.slice(-100000) : text;
    const signals = [];
    let strong = 0, weak = 0;
    for (const re of MS_STRONG) { const m = sample.match(re); if (m) { strong++; signals.push(m[0].trim().slice(0, 60)); } }
    for (const re of MS_WEAK) { const m = sample.match(re); if (m) { weak++; if (signals.length < 6) signals.push(m[0].trim().slice(0, 40)); } }
    const long = text.length >= 1500;
    const hit = (strong >= 1 && (weak >= 1 || long)) || strong >= 2 || (long && weak >= 4);
    return { hit, signals: [...new Set(signals)].slice(0, 6) };
  }

  const core = { scan, pseudonymize, looksLikeManuscript, dniOk, ibanOk, TYPES };
  if (typeof module === 'object' && module.exports) module.exports = core;
  if (typeof document === 'undefined' || typeof BridgeI18n === 'undefined') return;

  // =====================================================================
  // Interfaz
  // =====================================================================
  const $ = (id) => document.getElementById(id);
  const TRUST_KEY = 'bridgeai.privacy.trusted';
  const CHAT_KEY = 'bridgeai.privacy.chats';
  const PII_KEY = 'bridgeai.privacy.pii';
  const CHECKED = '2026-12-05';

  // ---------- Textos ----------
  Object.assign(BridgeI18n.DICT.es, {
    'priv.title': 'Privacidad y confidencialidad',
    'priv.providersTitle': 'Qué hacen los proveedores con tus datos',
    'priv.providersHint': 'Resumen informativo de las condiciones de la capa gratuita de cada proveedor. Las condiciones cambian a menudo y pueden ser distintas para tu cuenta: no es una garantía. Consulta siempre el enlace.',
    'priv.col.provider': 'Proveedor',
    'priv.col.training': '¿Entrena o revisa con tus datos?',
    'priv.col.checked': 'Comprobado',
    'priv.col.trusted': 'De confianza',
    'priv.tr.yes': 'Sí',
    'priv.tr.optout': 'Sí, salvo que te excluyas',
    'priv.tr.no': 'No, según sus condiciones',
    'priv.tr.depends': 'Depende del modelo',
    'priv.tr.unclear': 'No está claro: revisa sus condiciones',
    'priv.tr.local': 'No sale de tu equipo (si es local)',
    'priv.terms': 'Condiciones',
    'priv.notChecked': '—',
    'priv.otherProviders': 'Otros proveedores conectados',
    'priv.trustedTitle': 'Modelos de confianza para el modo confidencial',
    'priv.trustedHint': 'En un chat confidencial solo se puede usar un modelo de esta lista o de un proveedor marcado como de confianza en la tabla. «auto» no vale, porque puede enviar el mensaje a cualquier proveedor. Si FreeLLMAPI responde con otro proveedor, BridgeAI corta la respuesta y te avisa.',
    'priv.trustedNone': 'No hay modelos conectados.',
    'priv.trustedFilter': 'Filtrar modelos',
    'priv.piiToggle': 'Buscar datos personales (DNI/NIE, emails, teléfonos, IBAN, historias clínicas…) antes de enviar',
    'priv.piiHint': 'Se comprueba en tu equipo, sin enviar nada. Te deja seudonimizarlos antes de mandarlos al modelo.',

    'priv.chip': 'Confidencial',
    'priv.chipOff': 'Privacidad de este chat',
    'priv.menu.confidential': 'Modo confidencial en este chat',
    'priv.menu.confidentialHint': 'Solo modelos de confianza, sin internet ni memoria, y confirmación antes de enviar archivos.',
    'priv.menu.reviewing': 'Este chat trata un manuscrito que estoy revisando',
    'priv.menu.reviewingHint': 'Te recuerda la norma ICMJE antes de enviar.',
    'priv.menu.settings': 'Proveedores y modelos de confianza…',

    'priv.on': 'Modo confidencial activado en este chat.',
    'priv.off': 'Modo confidencial desactivado.',
    'priv.err.model': 'Modo confidencial: elige un modelo de confianza. «{model}» no está en tu lista (Ajustes → Privacidad).',
    'priv.err.auto': 'Modo confidencial: el modo automático puede enviar tu mensaje a cualquier proveedor. Elige un modelo marcado como de confianza (Ajustes → Privacidad).',
    'priv.err.route': 'Modo confidencial: respondió {route}, que no está en tu lista de confianza, y se ha cortado la respuesta. Ese proveedor ya ha recibido este último mensaje.',
    'priv.err.tool': 'Desactivado en el modo confidencial.',
    'priv.dlg.modelTitle': 'Modelo no permitido',
    'priv.dlg.openSettings': 'Abrir ajustes',
    'priv.dlg.ok': 'Entendido',
    'priv.dlg.filesTitle': '¿Enviar los archivos adjuntos?',
    'priv.dlg.files': 'Este chat es confidencial. Vas a enviar {n} archivo(s) adjunto(s) a {model}. Asegúrate de que puedes compartirlos con ese proveedor.',
    'priv.dlg.sendFiles': 'Enviar archivos',
    'priv.dlg.cancel': 'Cancelar',

    'priv.pr.title': 'Parece un manuscrito en revisión por pares',
    'priv.pr.marked': 'Has marcado este chat como revisión de un manuscrito.',
    'priv.pr.detected': 'El texto contiene señales de un manuscrito confidencial en revisión: {signals}.',
    'priv.pr.rule': 'Según las recomendaciones del ICMJE, los revisores deben mantener la confidencialidad del manuscrito, lo que puede impedir subirlo a programas o herramientas de IA que no la garanticen, y deben pedir permiso a la revista antes de usar IA en su revisión. Los proveedores gratuitos pueden guardar o revisar lo que envías.',
    'priv.pr.source': 'Recomendaciones del ICMJE, «Peer Reviewers» (consultado el {date})',
    'priv.pr.confirm': 'Tengo permiso de la revista: enviar',
    'priv.pr.notManuscript': 'No es un manuscrito en revisión: enviar',

    'priv.pii.title': 'Datos personales en el mensaje',
    'priv.doc.title': 'Datos personales en los documentos adjuntos',
    'priv.doc.intro': 'Se han encontrado estos datos en {names}. El proveedor del modelo podrá leerlos si envías los documentos. Para seudonimizarlos, edita el archivo y vuelve a adjuntarlo.',
    'priv.pii.intro': 'Se han encontrado estos datos. El proveedor del modelo los recibirá si los envías tal cual.',
    'priv.pii.send': 'Enviar igualmente',
    'priv.pii.pseudo': 'Seudonimizar y enviar',
    'priv.pii.pseudoHint': 'Cada dato se sustituye por una etiqueta como [PERSONA_1] o [EMAIL_1]; el mismo dato recibe siempre la misma etiqueta en este chat. Las etiquetas no se deshacen en la respuesta.',
    'priv.pii.more': '… y {n} más',
    'priv.type.person': 'Nombre',
    'priv.type.email': 'Email',
    'priv.type.phone': 'Teléfono',
    'priv.type.dni': 'DNI',
    'priv.type.nie': 'NIE',
    'priv.type.iban': 'IBAN',
    'priv.type.nhc': 'Historia clínica',
  });
  Object.assign(BridgeI18n.DICT.en, {
    'priv.title': 'Privacy and confidentiality',
    'priv.providersTitle': 'What providers do with your data',
    'priv.providersHint': 'Informational summary of each provider\'s free-tier terms. Terms change often and may differ for your account: this is not a guarantee. Always check the link.',
    'priv.col.provider': 'Provider',
    'priv.col.training': 'Trains on or reviews your data?',
    'priv.col.checked': 'Checked',
    'priv.col.trusted': 'Trusted',
    'priv.tr.yes': 'Yes',
    'priv.tr.optout': 'Yes, unless you opt out',
    'priv.tr.no': 'No, according to its terms',
    'priv.tr.depends': 'Depends on the model',
    'priv.tr.unclear': 'Unclear: check its terms',
    'priv.tr.local': 'Stays on your computer (if local)',
    'priv.terms': 'Terms',
    'priv.notChecked': '—',
    'priv.otherProviders': 'Other connected providers',
    'priv.trustedTitle': 'Trusted models for confidential mode',
    'priv.trustedHint': 'In a confidential chat you can only use a model from this list or from a provider marked as trusted in the table. "auto" is not allowed, because it may send the message to any provider. If FreeLLMAPI answers through another provider, BridgeAI stops the answer and warns you.',
    'priv.trustedNone': 'No models connected.',
    'priv.trustedFilter': 'Filter models',
    'priv.piiToggle': 'Look for personal data (ID numbers, emails, phones, IBAN, medical record numbers…) before sending',
    'priv.piiHint': 'Checked on your computer, nothing is sent. Lets you pseudonymize it before it goes to the model.',

    'priv.chip': 'Confidential',
    'priv.chipOff': 'Privacy of this chat',
    'priv.menu.confidential': 'Confidential mode in this chat',
    'priv.menu.confidentialHint': 'Trusted models only, no internet or memory, and confirmation before sending files.',
    'priv.menu.reviewing': 'This chat is about a manuscript I am reviewing',
    'priv.menu.reviewingHint': 'Reminds you of the ICMJE rule before sending.',
    'priv.menu.settings': 'Providers and trusted models…',

    'priv.on': 'Confidential mode on for this chat.',
    'priv.off': 'Confidential mode off.',
    'priv.err.model': 'Confidential mode: choose a trusted model. "{model}" is not on your list (Settings → Privacy).',
    'priv.err.auto': 'Confidential mode: automatic mode may send your message to any provider. Choose a model marked as trusted (Settings → Privacy).',
    'priv.err.route': 'Confidential mode: the answer came from {route}, which is not on your trusted list, so it was stopped. That provider has already received this last message.',
    'priv.err.tool': 'Disabled in confidential mode.',
    'priv.dlg.modelTitle': 'Model not allowed',
    'priv.dlg.openSettings': 'Open settings',
    'priv.dlg.ok': 'OK',
    'priv.dlg.filesTitle': 'Send the attached files?',
    'priv.dlg.files': 'This chat is confidential. You are about to send {n} attached file(s) to {model}. Make sure you may share them with that provider.',
    'priv.dlg.sendFiles': 'Send files',
    'priv.dlg.cancel': 'Cancel',

    'priv.pr.title': 'This looks like a manuscript under peer review',
    'priv.pr.marked': 'You marked this chat as reviewing a manuscript.',
    'priv.pr.detected': 'The text has signs of a confidential manuscript under review: {signals}.',
    'priv.pr.rule': 'Under the ICMJE Recommendations, reviewers must keep the manuscript confidential, which may prohibit uploading it to software or AI tools where confidentiality cannot be assured, and must ask the journal for permission before using AI in their review. Free providers may store or review what you send.',
    'priv.pr.source': 'ICMJE Recommendations, "Peer Reviewers" (checked on {date})',
    'priv.pr.confirm': 'I have the journal\'s permission: send',
    'priv.pr.notManuscript': 'Not a manuscript under review: send',

    'priv.pii.title': 'Personal data in the message',
    'priv.doc.title': 'Personal data in the attached documents',
    'priv.doc.intro': 'This data was found in {names}. The model provider will be able to read it if you send the documents. To pseudonymize it, edit the file and attach it again.',
    'priv.pii.intro': 'This data was found. The model provider will receive it if you send it as is.',
    'priv.pii.send': 'Send anyway',
    'priv.pii.pseudo': 'Pseudonymize and send',
    'priv.pii.pseudoHint': 'Each item is replaced by a tag such as [PERSON_1] or [EMAIL_1]; the same item always gets the same tag in this chat. Tags are not reversed in the answer.',
    'priv.pii.more': '… and {n} more',
    'priv.type.person': 'Name',
    'priv.type.email': 'Email',
    'priv.type.phone': 'Phone',
    'priv.type.dni': 'DNI',
    'priv.type.nie': 'NIE',
    'priv.type.iban': 'IBAN',
    'priv.type.nhc': 'Medical record',
  });

  // ---------- Proveedores (claves de plataforma de FreeLLMAPI) ----------
  // Solo se afirma lo que dicen sus condiciones; lo demás queda como «no está claro».
  const PROVIDERS = [
    { id: 'google', name: 'Google Gemini (capa gratuita)', training: 'yes', checked: CHECKED, url: 'https://ai.google.dev/gemini-api/terms',
      note: { es: 'En los servicios gratuitos, Google usa lo que envías y las respuestas para mejorar sus productos, y revisores humanos pueden leerlo. Pide no enviar información sensible ni confidencial.', en: 'For unpaid services Google uses what you send and the answers to improve its products, and human reviewers may read them. It asks you not to send sensitive or confidential information.' } },
    { id: 'groq', name: 'Groq', training: 'no', checked: CHECKED, url: 'https://console.groq.com/docs/your-data',
      note: { es: 'Su contrato le prohíbe entrenar con entradas o salidas sin tu permiso. Por defecto no guarda las peticiones, pero puede registrarlas hasta 30 días para fallos o abusos.', en: 'Its services agreement forbids training on inputs or outputs without your permission. By default it does not keep requests, but may log them for up to 30 days for reliability or abuse.' } },
    { id: 'openrouter', name: 'OpenRouter (modelos gratuitos)', training: 'depends', checked: CHECKED, url: 'https://openrouter.ai/docs/guides/privacy/logging',
      note: { es: 'Cada modelo lo sirve un proveedor con su propia política. Los modelos gratuitos tienen un ajuste aparte: si permites proveedores que entrenan, tus mensajes pueden llegarles. Revísalo en openrouter.ai/settings/privacy.', en: 'Each model is served by a provider with its own policy. Free models have a separate setting: if you allow providers that train, your prompts may reach them. Check openrouter.ai/settings/privacy.' } },
    { id: 'mistral', name: 'Mistral (plan gratuito)', training: 'optout', checked: CHECKED, url: 'https://help.mistral.ai/en/articles/347617-do-you-use-my-user-data-to-train-your-artificial-intelligence-models',
      note: { es: 'En el plan gratuito puede usar entradas y salidas para entrenar; puedes excluirte (no aplica a los modelos Labs o en vista previa).', en: 'On the free plan it may use inputs and outputs for training; you can opt out (not for Labs or preview models).' } },
    { id: 'cloudflare', name: 'Cloudflare Workers AI', training: 'no', checked: CHECKED, url: 'https://developers.cloudflare.com/workers-ai/platform/privacy/',
      note: { es: 'Dice que no usa el contenido procesado por Workers AI para entrenar modelos.', en: 'States it does not use content processed by Workers AI to train models.' } },
    { id: 'cerebras', name: 'Cerebras', training: 'unclear', checked: CHECKED, url: 'https://www.cerebras.ai/privacy-policy',
      note: { es: 'Su política dice que no conserva entradas ni salidas de inferencia, pero no habla expresamente de entrenamiento.', en: 'Its policy says it does not retain inference inputs and outputs, but does not explicitly address training.' } },
    { id: 'github', name: 'GitHub Models', training: 'unclear', checked: CHECKED, url: 'https://docs.github.com/en/github-models',
      note: { es: 'Según la documentación de GitHub, el servicio se retiró el 30 de julio de 2026.', en: 'According to GitHub docs, the service was retired on 30 July 2026.' } },
    { id: 'cohere', name: 'Cohere', training: 'unclear', url: 'https://cohere.com/privacy' },
    { id: 'nvidia', name: 'NVIDIA NIM (build.nvidia.com)', training: 'unclear', url: 'https://www.nvidia.com/en-us/about-nvidia/privacy-policy/' },
    { id: 'sambanova', name: 'SambaNova', training: 'unclear', url: 'https://sambanova.ai' },
    { id: 'together', name: 'Together AI', training: 'unclear', url: 'https://www.together.ai/privacy' },
    { id: 'huggingface', name: 'Hugging Face', training: 'unclear', url: 'https://huggingface.co/privacy',
      note: { es: 'Las peticiones pueden ir a proveedores de inferencia externos, cada uno con sus condiciones.', en: 'Requests may go to third-party inference providers, each with its own terms.' } },
    { id: 'aihorde', name: 'AI Horde', training: 'yes', url: 'https://aihorde.net/faq',
      note: { es: 'Red de voluntarios: tu mensaje lo procesa el equipo de un desconocido. Trátalo como público.', en: 'Volunteer network: your prompt is processed on a stranger\'s machine. Treat it as public.' } },
    { id: 'ollama', name: 'Ollama', training: 'local', url: 'https://ollama.com',
      note: { es: 'Si Ollama funciona en tu equipo, nada sale de él. Sus modelos en la nube tienen otras condiciones.', en: 'If Ollama runs on your computer nothing leaves it. Its cloud models have other terms.' } },
  ];
  const providerName = (id) => PROVIDERS.find((p) => p.id === id)?.name || (id === 'custom' ? 'Custom' : id ? id.charAt(0).toUpperCase() + id.slice(1) : '');

  // ---------- Estado ----------
  const ctx = { toast: (m) => window.BridgeHost?.toast?.(m) };
  const readJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || '') ?? d; } catch { return d; } };
  let trusted = new Set(readJson(TRUST_KEY, []));
  let piiOn = localStorage.getItem(PII_KEY) !== '0';
  // Ajustes por chat: { [convId]: { confidential: true, reviewing: true } }
  let chats = readJson(CHAT_KEY, {});
  let chatId = null;
  let draft = {};                // chat nuevo, todavía sin id
  const pseudoMaps = {};         // mapa de seudónimos por chat (solo en memoria)
  let reviewAck = new Set();     // chats en los que ya se confirmó el aviso de revisión
  let dialogOpen = false;

  const cur = () => (chatId ? chats[chatId] || {} : draft);
  function setCur(patch) {
    const next = { ...cur(), ...patch };
    for (const k of Object.keys(next)) if (!next[k]) delete next[k];
    if (chatId) {
      if (Object.keys(next).length) chats[chatId] = next; else delete chats[chatId];
      try { localStorage.setItem(CHAT_KEY, JSON.stringify(chats)); } catch { /* lleno */ }
    } else draft = next;
    paintChip();
  }
  function isConfidential() { return !!cur().confidential; }

  // Cambio de chat (openConv/newChat) o chat recién creado (created = true).
  function onChat(id, created) {
    if (created && !chatId && id) {
      const d = draft;
      chatId = id;
      draft = {};
      if (Object.keys(d).length) setCur(d);
      if (pseudoMaps._draft) { pseudoMaps[id] = pseudoMaps._draft; delete pseudoMaps._draft; }
      if (reviewAck.has('_draft')) { reviewAck.add(id); reviewAck.delete('_draft'); }
    } else if (!created) {
      chatId = id || null;
      draft = {};
      delete pseudoMaps._draft;
      reviewAck.delete('_draft');
    }
    paintChip();
  }

  // ---------- Modelos de confianza ----------
  const hostModels = () => window.BridgeHost?.state?.models || [];
  function modelTrusted(id) {
    if (!id || /^(auto|fusion)/.test(id)) return false;
    if (trusted.has(id)) return true;
    const m = hostModels().find((x) => x.id === id);
    const owner = m?.owned_by;
    return !!owner && owner !== 'freellmapi' && trusted.has('p:' + owner);
  }
  function modelError(model) {
    if (!isConfidential()) return '';
    if (!model || /^(auto|fusion)/.test(model)) return t('priv.err.auto');
    return modelTrusted(model) ? '' : t('priv.err.model', { model });
  }
  function modelBlocked(id) { return isConfidential() && !modelTrusted(id); }

  // Comprobación con la cabecera X-Routed-Via: quién respondió de verdad.
  function checkRoute(meta) {
    if (!isConfidential() || !meta?.platform) return '';
    const p = meta.platform, model = meta.model || '';
    if (trusted.has('p:' + p)) return '';
    if (model && trusted.has(model)) {
      const owner = hostModels().find((x) => x.id === model)?.owned_by;
      if (!owner || owner === 'freellmapi' || owner === p) return '';
    }
    return t('priv.err.route', { route: providerName(p) + (model ? ' / ' + model : '') });
  }

  function blockTool(name) {
    if (!isConfidential()) return '';
    if (name === 'memory' || window.BridgeTools?.WEB_NAMES?.has(name)) return t('priv.err.tool');
    return '';
  }

  // ---------- Diálogo ----------
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  // buttons: [{ id, label, kind: 'primary'|'ghost'|'danger' }]; resuelve con el id pulsado (o 'cancel').
  function dialog({ title, body, buttons, tone }) {
    return new Promise((resolve) => {
      dialogOpen = true;
      const overlay = el('div', 'modal priv-modal');
      const card = el('div', 'modal-card priv-card' + (tone ? ' priv-' + tone : ''));
      card.setAttribute('role', 'alertdialog');
      card.setAttribute('aria-modal', 'true');
      const h = el('h2', '', title);
      h.id = 'priv-dlg-title';
      card.setAttribute('aria-labelledby', h.id);
      card.appendChild(h);
      for (const b of [].concat(body)) card.appendChild(typeof b === 'string' ? el('p', 'priv-p', b) : b);
      const row = el('div', 'modal-actions');
      row.appendChild(el('div', 'spacer'));
      const close = (id) => { dialogOpen = false; document.removeEventListener('keydown', onKey, true); overlay.remove(); resolve(id); };
      const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close('cancel'); } };
      document.addEventListener('keydown', onKey, true);
      let first;
      for (const b of buttons) {
        const btn = el('button', 'btn ' + (b.kind === 'primary' ? 'primary' : b.kind === 'danger' ? 'ghost priv-danger' : 'ghost'), b.label);
        btn.type = 'button';
        btn.addEventListener('click', () => close(b.id));
        row.appendChild(btn);
        if (b.focus || (!first && b.id === 'cancel')) first = btn;
      }
      card.appendChild(row);
      overlay.appendChild(card);
      overlay.addEventListener('click', (e) => { if (e.target === overlay) close('cancel'); });
      document.body.appendChild(overlay);
      (first || row.querySelector('button'))?.focus();
    });
  }

  function mask(f) {
    const v = f.value;
    if (f.type === 'email') { const [u, d] = v.split('@'); return u.slice(0, 2) + '•••@' + d; }
    if (f.type === 'person') return v;
    return v.length <= 4 ? v : v.slice(0, 2) + '•'.repeat(Math.max(1, v.length - 5)) + v.slice(-3);
  }

  function piiList(findings) {
    const ul = el('ul', 'priv-list');
    const seen = new Set();
    const uniq = findings.filter((f) => { const k = f.type + f.value; if (seen.has(k)) return false; seen.add(k); return true; });
    for (const f of uniq.slice(0, 12)) {
      const li = el('li');
      li.append(el('span', 'priv-type', t('priv.type.' + f.type)), el('code', '', mask(f)));
      ul.appendChild(li);
    }
    if (uniq.length > 12) ul.appendChild(el('li', 'priv-dim', t('priv.pii.more', { n: uniq.length - 12 })));
    return ul;
  }

  function openSettingsAndScroll() {
    $('open-settings')?.click();
    setTimeout(() => $('privacy-settings')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80);
  }

  // ---------- Antes de enviar ----------
  // Devuelve false (no enviar) o { text } con el texto que se debe enviar.
  async function beforeSend({ text, attachments = [], model } = {}) {
    if (dialogOpen) return false;
    text = String(text || '');
    const key = chatId || '_draft';

    // 1. Modelo de confianza.
    const mErr = modelError(model);
    if (mErr) {
      const r = await dialog({ title: t('priv.dlg.modelTitle'), body: mErr, tone: 'warn', buttons: [
        { id: 'settings', label: t('priv.dlg.openSettings'), kind: 'ghost' },
        { id: 'cancel', label: t('priv.dlg.ok'), kind: 'primary', focus: true },
      ] });
      if (r === 'settings') openSettingsAndScroll();
      return false;
    }

    // 2. Revisión por pares.
    // Documentos adjuntos (documents.js): su texto extraído también se revisa.
    const docs = window.BridgeDocs?.pendingList?.() || [];
    const msText = [text, ...docs.map((d) => d.text)].filter(Boolean).join('\n\n');
    const ms = msText ? looksLikeManuscript(msText) : { hit: false, signals: [] };
    const reviewing = cur().reviewing && !reviewAck.has(key);
    if (ms.hit || reviewing) {
      const body = [];
      if (cur().reviewing) body.push(t('priv.pr.marked'));
      if (ms.hit) body.push(t('priv.pr.detected', { signals: ms.signals.map((s) => '«' + s + '»').join(', ') }));
      body.push(t('priv.pr.rule'));
      const src = el('p', 'priv-src');
      const a = el('a', '', t('priv.pr.source', { date: CHECKED }));
      a.href = 'https://www.icmje.org/recommendations/browse/roles-and-responsibilities/responsibilities-in-the-submission-and-peer-peview-process.html';
      a.target = '_blank'; a.rel = 'noopener noreferrer';
      src.appendChild(a);
      body.push(src);
      const buttons = [{ id: 'cancel', label: t('priv.dlg.cancel'), kind: 'primary', focus: true }];
      if (!cur().reviewing) buttons.unshift({ id: 'not', label: t('priv.pr.notManuscript'), kind: 'ghost' });
      buttons.unshift({ id: 'ok', label: t('priv.pr.confirm'), kind: 'danger' });
      const r = await dialog({ title: t('priv.pr.title'), body, tone: 'danger', buttons });
      if (r === 'cancel') return false;
      if (cur().reviewing) reviewAck.add(key);
    }

    // 3. Archivos adjuntos en modo confidencial.
    const nFiles = attachments.length + (window.BridgeDocs?.count?.() || 0);
    if (isConfidential() && nFiles) {
      const r = await dialog({ title: t('priv.dlg.filesTitle'), body: t('priv.dlg.files', { n: nFiles, model }), tone: 'warn', buttons: [
        { id: 'cancel', label: t('priv.dlg.cancel'), kind: 'primary', focus: true },
        { id: 'ok', label: t('priv.dlg.sendFiles'), kind: 'ghost' },
      ] });
      if (r !== 'ok') return false;
    }

    // 4. Datos personales.
    if (piiOn && text) {
      const found = scan(text);
      if (found.length) {
        const r = await dialog({ title: t('priv.pii.title'), body: [t('priv.pii.intro'), piiList(found), el('p', 'priv-dim', t('priv.pii.pseudoHint'))], tone: 'warn', buttons: [
          { id: 'send', label: t('priv.pii.send'), kind: 'ghost' },
          { id: 'cancel', label: t('priv.dlg.cancel'), kind: 'ghost' },
          { id: 'pseudo', label: t('priv.pii.pseudo'), kind: 'primary', focus: true },
        ] });
        if (r === 'cancel') return false;
        if (r === 'pseudo') {
          const res = pseudonymize(text, found, pseudoMaps[key], BridgeI18n.lang);
          pseudoMaps[key] = res.map;
          text = res.text;
        }
      }
    }
    if (piiOn && docs.length) {
      const hits = docs.map((d) => ({ name: d.name, found: scan(d.text) })).filter((d) => d.found.length);
      if (hits.length) {
        const names = hits.map((d) => '«' + d.name + '»').join(', ');
        const r = await dialog({ title: t('priv.doc.title'), body: [t('priv.doc.intro', { names }), piiList(hits.flatMap((d) => d.found))], tone: 'warn', buttons: [
          { id: 'send', label: t('priv.pii.send'), kind: 'ghost' },
          { id: 'cancel', label: t('priv.dlg.cancel'), kind: 'primary', focus: true },
        ] });
        if (r !== 'send') return false;
      }
    }
    return { text };
  }

  // ---------- Botón del compositor ----------
  const ICON_LOCK = '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  let chip = null, chipLabel = null, menu = null;

  function buildChip() {
    const anchor = $('folders-chip');
    if (!anchor || $('priv-chip')) return;
    const wrap = el('div', 'priv-wrap');
    chip = el('button', 'folders-chip priv-chip');
    chip.type = 'button';
    chip.id = 'priv-chip';
    chip.innerHTML = ICON_LOCK;
    chipLabel = chip.appendChild(el('span'));
    chip.setAttribute('aria-haspopup', 'true');
    menu = el('div', 'priv-menu hidden');
    menu.setAttribute('role', 'menu');
    wrap.append(chip, menu);
    anchor.after(wrap);
    chip.addEventListener('click', (e) => { e.stopPropagation(); menu.classList.contains('hidden') ? openMenu() : closeMenu(); });
    menu.addEventListener('click', (e) => e.stopPropagation());
    document.addEventListener('click', closeMenu);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
    paintChip();
  }
  function closeMenu() { menu?.classList.add('hidden'); chip?.setAttribute('aria-expanded', 'false'); }
  function menuRow(checked, label, hint, onChange) {
    const row = el('label', 'switch-row priv-mrow');
    const input = el('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    const txt = el('span', 'priv-mtext');
    txt.append(el('span', '', label), el('small', '', hint));
    row.append(input, el('span', 'switch'), txt);
    return row;
  }
  function openMenu() {
    menu.innerHTML = '';
    menu.appendChild(menuRow(isConfidential(), t('priv.menu.confidential'), t('priv.menu.confidentialHint'), (on) => {
      setCur({ confidential: on });
      ctx.toast(t(on ? 'priv.on' : 'priv.off'));
    }));
    menu.appendChild(menuRow(!!cur().reviewing, t('priv.menu.reviewing'), t('priv.menu.reviewingHint'), (on) => {
      setCur({ reviewing: on });
      if (!on) reviewAck.delete(chatId || '_draft');
    }));
    const link = el('button', 'priv-mlink', t('priv.menu.settings'));
    link.type = 'button';
    link.addEventListener('click', () => { closeMenu(); openSettingsAndScroll(); });
    menu.appendChild(link);
    menu.classList.remove('hidden');
    chip.setAttribute('aria-expanded', 'true');
  }
  function paintChip() {
    if (!chip) return;
    const on = isConfidential();
    const rev = !!cur().reviewing;
    chip.classList.toggle('on', on || rev);
    chipLabel.textContent = on ? t('priv.chip') : '';
    chip.title = on ? t('priv.menu.confidentialHint') : t('priv.chipOff');
    chip.setAttribute('aria-label', on ? t('priv.chip') : t('priv.chipOff'));
    document.getElementById('app')?.classList.toggle('priv-confidential', on);
  }

  // ---------- Ajustes ----------
  let trustDraft = new Set(trusted);
  let piiDraft = piiOn;
  let filter = '';

  function trLabel(v) { return t('priv.tr.' + v); }

  function switchRow(checked, label, onChange) {
    const row = el('label', 'switch-row');
    const input = el('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    row.append(input, el('span', 'switch'), el('span', '', label));
    return row;
  }
  function trustBox(key, label) {
    const c = el('input');
    c.type = 'checkbox';
    c.checked = trustDraft.has(key);
    c.setAttribute('aria-label', label);
    c.addEventListener('change', () => { c.checked ? trustDraft.add(key) : trustDraft.delete(key); renderModels(); });
    return c;
  }

  function buildSettings() {
    const root = $('privacy-settings');
    if (!root) return;
    root.innerHTML = '';
    const lang = BridgeI18n.lang;
    root.appendChild(el('h2', 'sec', t('priv.title')));
    root.appendChild(switchRow(piiDraft, t('priv.piiToggle'), (on) => { piiDraft = on; }));
    root.appendChild(el('p', 'muted', t('priv.piiHint')));

    root.appendChild(el('h3', 'priv-h3', t('priv.providersTitle')));
    root.appendChild(el('p', 'muted', t('priv.providersHint')));
    const wrap = el('div', 'priv-table-wrap');
    const table = el('table', 'priv-table');
    const head = el('tr');
    for (const k of ['provider', 'training', 'checked', 'trusted']) head.appendChild(el('th', '', t('priv.col.' + k)));
    table.appendChild(el('thead')).appendChild(head);
    const tb = el('tbody');
    const connected = new Set(hostModels().map((m) => m.owned_by).filter((o) => o && o !== 'freellmapi'));
    const rows = [...PROVIDERS];
    for (const id of connected) if (!rows.some((p) => p.id === id)) rows.push({ id, name: providerName(id), training: 'unclear', other: true });
    for (const p of rows) {
      const tr = el('tr', 'priv-tr-' + p.training + (connected.has(p.id) ? ' priv-connected' : ''));
      const name = el('td', 'priv-pname');
      name.appendChild(el('b', '', p.name));
      if (p.url) {
        const a = el('a', 'priv-terms', t('priv.terms'));
        a.href = p.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
        name.append(' ', a);
      }
      const tr2 = el('td');
      tr2.appendChild(el('span', 'priv-badge priv-b-' + p.training, trLabel(p.training)));
      if (p.note) tr2.appendChild(el('div', 'priv-note', p.note[lang] || p.note.es));
      const chk = el('td', 'priv-date', p.checked || t('priv.notChecked'));
      const tru = el('td', 'priv-center');
      tru.appendChild(trustBox('p:' + p.id, t('priv.col.trusted') + ': ' + p.name));
      tr.append(name, tr2, chk, tru);
      tb.appendChild(tr);
    }
    table.appendChild(tb);
    wrap.appendChild(table);
    root.appendChild(wrap);

    root.appendChild(el('h3', 'priv-h3', t('priv.trustedTitle')));
    root.appendChild(el('p', 'muted', t('priv.trustedHint')));
    const f = el('input', 'priv-filter');
    f.type = 'search';
    f.placeholder = t('priv.trustedFilter');
    f.value = filter;
    f.addEventListener('input', () => { filter = f.value.trim().toLowerCase(); renderModels(); });
    const list = el('div', 'priv-models');
    list.id = 'priv-models';
    root.append(f, list);
    renderModels();
  }

  function renderModels() {
    const list = $('priv-models');
    if (!list) return;
    list.innerHTML = '';
    const models = hostModels().filter((m) => !/^(auto|fusion)/.test(m.id) && (!filter || (m.id + ' ' + (m.name || '') + ' ' + (m.owned_by || '')).toLowerCase().includes(filter)))
      .sort((a, b) => (a.owned_by || '').localeCompare(b.owned_by || '') || (a.name || a.id).localeCompare(b.name || b.id));
    if (!models.length) { list.appendChild(el('div', 'folder-empty', t('priv.trustedNone'))); return; }
    for (const m of models.slice(0, 300)) {
      const row = el('label', 'priv-mrow2');
      const viaProvider = m.owned_by && m.owned_by !== 'freellmapi' && trustDraft.has('p:' + m.owned_by);
      const box = trustBox(m.id, m.name || m.id);
      if (viaProvider) { box.checked = true; box.disabled = true; }
      const txt = el('span');
      txt.append(el('span', '', m.name || m.id));
      const pol = PROVIDERS.find((p) => p.id === m.owned_by);
      const sub = [m.owned_by && m.owned_by !== 'freellmapi' ? providerName(m.owned_by) : '', m.id !== m.name ? m.id : '', pol ? trLabel(pol.training) : ''].filter(Boolean).join(' · ');
      if (sub) txt.append(el('small', '', sub));
      row.append(box, txt);
      list.appendChild(row);
    }
  }

  function onSettingsOpen() {
    trustDraft = new Set(trusted);
    piiDraft = piiOn;
    filter = '';
    buildSettings();
  }

  $('settings-save')?.addEventListener('click', () => {
    if (!$('privacy-settings')?.childElementCount) return;
    trusted = new Set(trustDraft);
    piiOn = piiDraft;
    try {
      localStorage.setItem(TRUST_KEY, JSON.stringify([...trusted]));
      localStorage.setItem(PII_KEY, piiOn ? '1' : '0');
    } catch { /* lleno */ }
  });

  document.addEventListener('bridgeai:lang', () => {
    if ($('privacy-settings')?.childElementCount && !$('settings')?.classList.contains('hidden')) buildSettings();
    paintChip();
    if (menu && !menu.classList.contains('hidden')) openMenu();
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildChip);
  else buildChip();

  window.BridgePrivacy = {
    ...core,
    beforeSend, isConfidential, modelError, modelBlocked, modelTrusted, checkRoute, blockTool,
    onChat, onSettingsOpen, PROVIDERS,
  };
})();
