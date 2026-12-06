// Precarga (node --import) para las pruebas de interfaz: las consultas a las fuentes
// académicas se contestan con las respuestas grabadas; el resto de fetch va a la red.
import { fakeFetch } from './academic-fixtures.mjs';

const HOSTS = new Set(['api.crossref.org', 'api.openalex.org', 'api.datacite.org', 'doi.org', 'www.ebi.ac.uk', 'eutils.ncbi.nlm.nih.gov', 'doaj.org', 'export.arxiv.org', 'api.unpaywall.org', 'api.semanticscholar.org', 'api.core.ac.uk']);
const real = globalThis.fetch;
globalThis.fetch = (input, init) => {
  let host = '';
  try { host = new URL(String(input?.url || input)).hostname; } catch { /* no es una URL */ }
  return HOSTS.has(host) ? fakeFetch(input, init) : real(input, init);
};
