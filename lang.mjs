// Idioma de la petición en curso (cabecera X-BridgeAI-Lang: es | en).
// L(es, en) devuelve el texto del idioma pedido; fuera de una petición, español.
import { AsyncLocalStorage } from 'node:async_hooks';

const store = new AsyncLocalStorage();

export const normalizeLang = (v) => (String(v || '').toLowerCase().startsWith('en') ? 'en' : 'es');
export const withLang = (lang, fn) => store.run(normalizeLang(lang), fn);
export const getLang = () => store.getStore() || 'es';
export const L = (es, en) => (getLang() === 'en' ? en : es);
