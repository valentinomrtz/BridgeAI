// Uso: FAKE_LLM_PORT=3997 node test/fixtures/fake-freellmapi.mjs
// FreeLLMAPI simulado para las capturas académicas: un modelo que pide search_papers
// y luego responde con referencias (real, retractada, inventada), fórmulas y [sin fuente].
import http from 'node:http';
const html = `<!DOCTYPE html>
<html><head><title>Calculadora de propinas</title>
<style>body{font-family:system-ui;background:#fdf6ee;color:#3a2216;display:grid;place-items:center;height:100vh;margin:0}
.card{background:#fff;padding:28px 32px;border-radius:16px;box-shadow:0 8px 30px #0002;width:280px}
h1{font-size:20px;margin:0 0 16px}input{width:100%;padding:8px;margin:6px 0 14px;border:1px solid #ddd;border-radius:8px}
.total{font-size:28px;font-weight:700;color:#c1416b}</style></head>
<body><div class="card"><h1>Calculadora de propinas</h1>
<label>Importe (€)<input id="a" type="number" value="48"></label>
<label>Propina (%)<input id="p" type="number" value="10"></label>
<div>Total: <span class="total" id="t"></span></div></div>
<script>const f=()=>t.textContent=(a.value*(1+p.value/100)).toFixed(2)+' €';a.oninput=p.oninput=f;f();</script></body></html>`;
const conv2 = { id: 'c2', title: 'Calculadora de propinas', model: 'auto', messages: [
  { role: 'user', content: 'Hazme una calculadora de propinas sencilla y explícame cómo funciona.' },
  { role: 'assistant', content: 'Aquí tienes una calculadora interactiva. Escribe el importe y el porcentaje, y el total se actualiza al momento.\n\n```html\n' + html + '\n```\n\n**Cómo funciona:**\n\n| Paso | Qué hace |\n|---|---|\n| 1 | Lee el importe y el porcentaje |\n| 2 | Calcula `importe × (1 + %/100)` |\n| 3 | Muestra el total con dos decimales |\n\n> Consejo: en España la propina suele rondar el 5–10 %.' },
]};

const answer = `Según la evidencia disponible, el aprendizaje profundo ha mejorado de forma notable el reconocimiento de imágenes (LeCun et al., 2015). La media muestral se calcula como

$$\\bar{x} = \\frac{1}{n}\\sum_{i=1}^{n} x_i$$

y la fotosíntesis sigue la reacción \\ce{6CO2 + 6H2O -> C6H12O6 + 6O2}, con un rendimiento energético cercano a $\\eta \\approx 0{,}3$ %.

Algunos autores sostienen que las vacunas causan autismo (Wakefield et al., 1998), pero ese artículo fue retractado. Que el café mejore la memoria a largo plazo [sin fuente].

**Referencias**

1. LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015;521:436-444. doi:10.1038/nature14539
2. Wakefield AJ, Murch SH, Anthony A, et al. Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children. Lancet. 1998;351:637-641. doi:10.1016/S0140-6736(97)11096-0
3. García L, Smith J. Coffee intake and long-term memory consolidation. J Cogn Neurosci. 2021;33:112-130. doi:10.5555/jcn.2021.99871`;
const conv = { id: 'c1', title: 'Revisión: deep learning y visión', model: 'auto', messages: [] };
const convs = [ { id: 'c1', title: 'Revisión: deep learning y visión', updated_at: new Date().toISOString() },
  { id: 'c2', title: 'Calculadora de propinas', updated_at: new Date(Date.now()-864e5).toISOString() } ];
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => body += c);
  req.on('end', () => {
    const j = (o, h = {}) => { res.writeHead(200, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
    const u = req.url.split('?')[0];
    if (u === '/api/auth/status') return j({ authenticated: true, email: 'demo@bridgeai.local' });
    if (u === '/api/settings/api-key') return j({ apiKey: 'demo' });
    if (u === '/v1/models') return j({ data: [{ id: 'auto' }, { id: 'llama-3.3-70b-versatile', owned_by: 'groq' }, { id: 'gemini-2.5-flash', owned_by: 'google' }] });
    if (u === '/api/conversations' && req.method === 'POST') return j({ id: 'c9', ...JSON.parse(body || '{}') });
    if (u === '/api/conversations') return j(convs);
    if (u.startsWith('/api/conversations/')) return j(req.method === 'GET' ? (u.endsWith('c2') ? conv2 : conv) : { ok: true });
    if (u === '/v1/chat/completions') { return setTimeout(() => complete(), 1400); }
    function complete() {
      const b = JSON.parse(body);
      const last = b.messages[b.messages.length - 1];
      const h = { 'X-Routed-Via': 'groq/llama-3.3-70b-versatile' };
      if (last.role === 'tool' || !(b.tools || []).some((t) => t.function?.name === 'search_papers'))
        return j({ model: 'llama-3.3-70b-versatile', choices: [{ message: { role: 'assistant', content: answer } }] }, h);
      return j({ model: 'llama-3.3-70b-versatile', choices: [{ message: { role: 'assistant', content: '', tool_calls: [
        { id: 'call_1', type: 'function', function: { name: 'search_papers', arguments: JSON.stringify({ query: 'deep learning image recognition review', limit: 5 }) } }] } }] }, h);
    }
    res.writeHead(404, { 'content-type': 'application/json' }); res.end('{}');
  });
}).listen(Number(process.env.FAKE_LLM_PORT || 3997), '127.0.0.1', () => console.log('fake FreeLLMAPI on ' + (process.env.FAKE_LLM_PORT || 3997)));
